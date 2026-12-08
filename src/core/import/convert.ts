import { skipGroup, typstString } from '../typst/args'
import { citationSource, isCitableKey } from '../typst/citations'
import { codeBlockSource } from '../typst/code'
import { DEFAULT_FIGURE_WIDTH, DEFAULT_INLINE_HEIGHT } from '../typst/edit'
import { PLACEHOLDER } from '../typst/figures'
import { formulaSource } from '../typst/math'
import { escapeMarkup } from '../typst/paste'
import { MAX_COLUMNS, tableSource } from '../typst/tables'
import type { Align, Span, TableModel } from '../typst/tables'
import { crossRefSource, newLabel } from '../typst/targets'
import type { TargetKind } from '../typst/targets'
import { documentMeta } from './meta'
import type { DocumentMeta } from './meta'
import { cut } from './problems'
import type { ImportProblem, ImportProblemKind } from './problems'
import { plainOf, plainOfBlocks } from './tree'
import type { Attr, Block, Caption, Cell, Citation, Inline, Row, Tree } from './tree'

/**
 * A document read by Pandoc, as sheets of the app's Typst. Pandoc's own Typst writer is not used:
 * it drops the words before a citation and writes forms the editor does not draw. What the app
 * cannot hold is written as near as it goes and said in the problems.
 *
 * Formulas and pictures need a program and the disk, which the core has not: they are written as
 * placeholders, listed in `formulas` and `images`, and put in by `finishDocument` once the main
 * process has turned the TeX into Typst and copied the pictures into the project.
 */

export type ImportFormat = 'markdown' | 'latex' | 'docx'

export interface ImportOptions {
  from: ImportFormat
  /** A new sheet begins at every heading of this level or higher; 0 makes one sheet. */
  depth: number
  /** The project's citation style sets its citations as footnotes. */
  noteStyle: boolean
  /** The labels the project has, so the new ones are free. */
  takenLabels: ReadonlySet<string>
}

export interface FormulaNeed {
  tex: string
  display: boolean
  label: string | null
  sheet: number
  line: number
}

export interface ImageNeed {
  /** The picture's path or address as the document writes it. */
  source: string
  width: string | null
  height: string | null
  alt: string | null
  inline: boolean
  /** The picture is a paragraph by itself, without a caption: a block image, not a figure. */
  alone?: true
  sheet: number
  line: number
}

export interface ConvertedDocument {
  meta: DocumentMeta
  /** The sheets' texts, with placeholders. */
  sheets: string[]
  /** The abstract as a sheet's text, or null. */
  abstract: string | null
  formulas: FormulaNeed[]
  images: ImageNeed[]
  /** The keys of every work cited. */
  keys: string[]
  problems: ImportProblem[]
}

/** Placeholders: characters of Unicode's private area that a document's text never keeps. */
const OPEN = '\uE000'
const CLOSE = '\uE001'
const PLACE = /\uE000([MI])(\d+)\uE001/g
const PRIVATE = /[\uE000\uE001]/g

const MAX_LEVEL = 4
const WORD = /[\p{L}\p{N}_]/u
/** What Typst reads as a part of the expression of code before it: arguments, or a field. */
const CONTINUES_CODE = /^(?:[([]|\.[\p{L}_])/u

/**
 * True if `text` ends with an expression of code as the import writes them: `#name(…)`,
 * `#name[…]`, `#name(…)[…]` or `#[…]`.
 */
function endsInCode(text: string): boolean {
  for (let at = text.lastIndexOf('#'); at >= 0; at = at > 0 ? text.lastIndexOf('#', at - 1) : -1) {
    // An escaped hash is a character.
    let escapes = 0
    while (text[at - 1 - escapes] === '\\') escapes += 1
    if (escapes % 2 === 1) continue
    let i = at + /^#(?:[\p{L}_][\p{L}\p{N}_.-]*)?/u.exec(text.slice(at))![0].length
    let groups = 0
    while (text[i] === '(' || text[i] === '[') {
      const next = skipGroup(text, i, text.length)
      if (next < 0) break
      i = next
      groups += 1
    }
    if (groups > 0 && i === text.length) return true
  }
  return false
}
/** The sheet of the abstract: it has no place in the group. */
export const ABSTRACT_SHEET = -1

/** Words before a reference that the app's chip prints itself ("Abschnitt~\ref{…}"). */
const SUPPLEMENT_WORDS = [
  'Abschnitte?n?',
  'Abschn\\.',
  'Kapiteln?',
  'Kap\\.',
  'Unterabschnitte?n?',
  'Abbildung(?:en)?',
  'Abb\\.',
  'Figur(?:en)?',
  'Tabellen?',
  'Tab\\.',
  'Gleichung(?:en)?',
  'Gl\\.',
  'Formeln?',
  'Listings?',
  'Sections?',
  'Sects?\\.',
  'Chapters?',
  'Ch(?:ap)?\\.',
  'Figures?',
  'Figs?\\.',
  'Tables?',
  'Equations?',
  'Eqs?\\.',
  'Eqn\\.',
]
const SUPPLEMENT_BEFORE = new RegExp(
  `(^|[\\s(\\[~])(?:${SUPPLEMENT_WORDS.join('|')})(?:~| )$`,
  'iu',
)

/** LaTeX that only lays out: the template does that, so it goes without a word. */
const LAYOUT_ONLY =
  /^\\(?:newpage|clearpage|cleardoublepage|pagebreak|nopagebreak|linebreak|noindent|indent|centering|raggedright|raggedleft|bigskip|medskip|smallskip|vspace\*?\{[^}]*\}|hspace\*?\{[^}]*\}|vfill|hfill|par|maketitle|tableofcontents|listoffigures|listoftables|printbibliography(?:\[[^\]]*\])?|bibliography\{[^}]*\}|bibliographystyle\{[^}]*\}|appendix|frontmatter|mainmatter|backmatter|FloatBarrier|phantomsection|addcontentsline\{[^}]*\}\{[^}]*\}\{[^}]*\}|label\{[^}]*\}|thispagestyle\{[^}]*\}|pagestyle\{[^}]*\})\s*$/

/** Classes of a `Div` or `Span` that hold the text as it is, with nothing to say. */
const PLAIN_CLASSES = new Set(['section', 'level1', 'level2', 'level3', 'level4', 'level5'])

const isBlankInline = (inline: Inline | undefined): boolean =>
  inline !== undefined && (inline.t === 'Space' || inline.t === 'SoftBreak')

const attribute = (attr: Attr, name: string): string | undefined =>
  attr[2].find(([key]) => key === name)?.[1]

/** A label's kind: what Pandoc's element is. */
type Kinds = Map<string, TargetKind>

/** The label in a LaTeX formula, and the formula without it and without its environment. */
function formulaLabel(tex: string): { tex: string; label: string | null } {
  const match = /\\label\{([^}]*)\}/.exec(tex)
  const label = match ? match[1]!.trim() : null
  const plain = tex
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/^\s*\\begin\{(equation|displaymath)\*?\}([^]*)\\end\{\1\*?\}\s*$/, '$2')
    .trim()
  return { tex: plain, label: label || null }
}

/** Quarto's label after a block formula: `$$ … $$ {#eq-name}`. */
function quartoLabel(inlines: readonly Inline[], index: number): { id: string; to: number } | null {
  let at = index + 1
  while (isBlankInline(inlines[at])) at += 1
  const next = inlines[at]
  if (next?.t !== 'Str') return null
  const match = /^\{#([\p{L}\p{N}_:.-]+)\}$/u.exec(next.c)
  return match ? { id: match[1]!, to: at } : null
}

/** The images of a figure, when its content is pictures and nothing else. */
function imagesOf(blocks: readonly Block[]): Extract<Inline, { t: 'Image' }>[] | null {
  const out: Extract<Inline, { t: 'Image' }>[] = []
  for (const block of blocks) {
    if (block.t !== 'Plain' && block.t !== 'Para') return null
    for (const inline of block.c) {
      if (inline.t === 'Image') out.push(inline)
      else if (!isBlankInline(inline) && inline.t !== 'LineBreak' && inline.t !== 'RawInline')
        return null
    }
  }
  return out.length > 0 ? out : null
}

/** What kind of target a figure is, by what it holds. */
function figureKind(blocks: readonly Block[]): TargetKind | null {
  if (imagesOf(blocks)?.length === 1) return 'fig'
  const inner = blocks.filter((block) => block.t !== 'Plain' || block.c.length > 0)
  if (inner.length === 1 && inner[0]!.t === 'Table') return 'tbl'
  if (inner.length === 1 && inner[0]!.t === 'CodeBlock') return 'lst'
  return null
}

/** Every element of the document a reference can point at, by its id, and every id referred to. */
function scanIds(
  blocks: readonly Block[],
  kinds: Kinds,
  referred: Set<string>,
  titles: Map<string, string>,
): void {
  const inlines = (list: readonly Inline[]): void => {
    for (const [index, inline] of list.entries()) {
      switch (inline.t) {
        case 'Math': {
          if (inline.c[0].t !== 'DisplayMath') break
          const label = formulaLabel(inline.c[1]).label ?? quartoLabel(list, index)?.id
          if (label) kinds.set(label, 'eq')
          break
        }
        case 'Link': {
          const [attr, content, [url]] = inline.c
          const reference = attr[2].find(([key]) => key === 'reference')?.[1]
          if (reference) referred.add(reference)
          else if (url.startsWith('#')) referred.add(url.slice(1))
          inlines(content)
          break
        }
        case 'Cite':
          for (const citation of inline.c[0]) referred.add(citation.citationId)
          for (const citation of inline.c[0]) {
            inlines(citation.citationPrefix)
            inlines(citation.citationSuffix)
          }
          break
        case 'Note':
          scanIds(inline.c, kinds, referred, titles)
          break
        case 'Str':
        case 'Space':
        case 'SoftBreak':
        case 'LineBreak':
        case 'Code':
        case 'RawInline':
          break
        case 'Quoted':
        case 'Image':
        case 'Span':
          inlines(inline.c[1])
          break
        default:
          inlines(inline.c)
      }
    }
  }
  for (const block of blocks) {
    switch (block.t) {
      case 'Plain':
      case 'Para':
        inlines(block.c)
        break
      case 'LineBlock':
        block.c.forEach(inlines)
        break
      case 'Header':
        if (block.c[1][0]) {
          kinds.set(block.c[1][0], 'sec')
          titles.set(block.c[1][0], plainOf(block.c[2]))
        }
        inlines(block.c[2])
        break
      case 'CodeBlock':
        if (block.c[0][0]) {
          kinds.set(block.c[0][0], 'lst')
          titles.set(block.c[0][0], attribute(block.c[0], 'lst-cap') ?? '')
        }
        break
      case 'Table':
        if (block.c[0][0]) {
          kinds.set(block.c[0][0], 'tbl')
          titles.set(block.c[0][0], plainOfBlocks(block.c[1][1]))
        }
        scanTable(block.c, kinds, referred, titles)
        break
      case 'Figure': {
        const kind = figureKind(block.c[2])
        if (block.c[0][0] && kind) {
          kinds.set(block.c[0][0], kind)
          titles.set(block.c[0][0], plainOfBlocks(block.c[1][1]))
        }
        scanIds(block.c[1][1], kinds, referred, titles)
        scanIds(block.c[2], kinds, referred, titles)
        break
      }
      case 'BlockQuote':
        scanIds(block.c, kinds, referred, titles)
        break
      case 'Div':
        scanIds(block.c[1], kinds, referred, titles)
        break
      case 'BulletList':
        for (const item of block.c) scanIds(item, kinds, referred, titles)
        break
      case 'OrderedList':
        for (const item of block.c[1]) scanIds(item, kinds, referred, titles)
        break
      case 'DefinitionList':
        for (const [term, definitions] of block.c) {
          inlines(term)
          for (const definition of definitions) scanIds(definition, kinds, referred, titles)
        }
        break
      default:
        break
    }
  }
}

function scanTable(
  table: Extract<Block, { t: 'Table' }>['c'],
  kinds: Kinds,
  referred: Set<string>,
  titles: Map<string, string>,
): void {
  const [, caption, , head, bodies, foot] = table
  scanIds(caption[1], kinds, referred, titles)
  const rows = [...head[1], ...bodies.flatMap((body) => [...body[2], ...body[3]]), ...foot[1]]
  for (const row of rows) for (const cell of row[1]) scanIds(cell[4], kinds, referred, titles)
}

/** A width as the app writes it: a share of the text for what LaTeX and Word measure. */
function widthOf(value: string | undefined): string | null {
  if (!value) return null
  const text = value.trim()
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(text)
  if (percent) return `${Math.min(100, Math.round(Number(percent[1])))}%`
  // LaTeX: `.5\textwidth`, `0.8\linewidth`, `\columnwidth`.
  const share = /^(\d*\.?\d*)\s*\\(?:textwidth|linewidth|columnwidth|hsize)$/.exec(text)
  if (share) {
    const factor = share[1] === '' ? 1 : Number(share[1])
    if (Number.isFinite(factor) && factor > 0) return `${Math.min(100, Math.round(factor * 100))}%`
  }
  // A length: a share of the text of an A4 page (16 cm), in steps of five.
  const length = /^(\d+(?:\.\d+)?)(cm|mm|in|pt)$/.exec(text)
  if (length) {
    const cm = Number(length[1]) * { cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72 }[length[2]!]!
    const share = Math.round((cm / 16) * 20) * 5
    return `${Math.max(5, Math.min(100, share))}%`
  }
  return null
}

/** A height for an image in the text: a length Typst reads, else the app's own. */
function heightOf(value: string | undefined): string | null {
  const text = value?.trim() ?? ''
  return /^\d+(?:\.\d+)?(cm|mm|in|pt|em)$/.test(text) ? text : null
}

/** The markup at the start of a line that Typst would read as a heading, list or term, escaped. */
const escapeLineStarts = (text: string): string =>
  text
    .split('\n')
    .map((line) =>
      line.replace(/^(\s*)(\d+)\.(?=\s)/, '$1$2\\.').replace(/^(\s*)([=+/-])(?=[=\s])/, '$1\\$2'),
    )
    .join('\n')

/** Text for a block comment: what would end it is parted. */
const commentText = (text: string): string =>
  text.replace(/\s+/g, ' ').replace(/\*\//g, '* /').replace(/\/\*/g, '/ *').trim()

/** Indents every line but the first: the rest of a list item or a term's description. */
const indentRest = (text: string): string =>
  text
    .split('\n')
    .map((line, index) => (index === 0 || line === '' ? line : `  ${line}`))
    .join('\n')

class Converter {
  readonly problems: ImportProblem[] = []
  readonly formulas: FormulaNeed[] = []
  readonly images: ImageNeed[] = []
  readonly keys = new Set<string>()
  /** The sheet being written, and the line its current block starts at. */
  sheet = 0
  line = 1
  /** The app's label for each id of the document that is a target. */
  private readonly labels = new Map<string, string>()
  private readonly kinds: Kinds = new Map()
  private readonly referred = new Set<string>()
  /** What each target is called (a heading's words, a caption), for its label. */
  private readonly titles = new Map<string, string>()
  /** The heading levels of the document, each as the level the sheet gets. */
  private readonly levels = new Map<number, number>()
  /** Comments of Word whose end is not in the paragraph they begin in. */
  private readonly openComments = new Set<string>()

  constructor(
    private readonly tree: Tree,
    private readonly options: ImportOptions,
  ) {
    scanIds(tree.blocks, this.kinds, this.referred, this.titles)
    // The levels are counted from 1 without gaps: a book's `\chapter` is level 2 in Pandoc's tree.
    const used = new Set<number>()
    const collect = (blocks: readonly Block[]): void => {
      for (const block of blocks)
        if (block.t === 'Header') used.add(block.c[0])
        else if (block.t === 'Div') collect(block.c[1])
    }
    collect(tree.blocks)
    ;[...used].sort((a, b) => a - b).forEach((level, index) => this.levels.set(level, index + 1))
  }

  // --- labels ---------------------------------------------------------------------------------

  private readonly taken = new Set<string>()

  /** The app's label for an id of the document: made the first time it is asked for. */
  private labelFor(id: string, kind: TargetKind, title: string): string {
    const known = this.labels.get(id)
    if (known) return known
    const taken = new Set([...this.options.takenLabels, ...this.taken])
    const named = title || this.titles.get(id) || id.replace(/^(?:fig|tbl|eq|sec|lst)[-:]/, '')
    const label = newLabel(kind, named, taken)
    this.taken.add(label)
    this.labels.set(id, label)
    return label
  }

  /** The label of a heading that a reference points at; a heading nobody refers to has none. */
  private headingLabel(id: string, title: string): string | null {
    return id !== '' && this.referred.has(id) ? this.labelFor(id, 'sec', title) : null
  }

  private unnamed = 0

  /** The label of a numbered thing (a figure, a table or a listing), which the app always writes. */
  private numberedLabel(id: string, kind: TargetKind, title: string): string {
    return this.labelFor(id || `\u0000${(this.unnamed += 1)}`, kind, title)
  }

  /** The app's label of a target a reference names, or null when the document has no such target. */
  private referenceLabel(id: string): string | null {
    const kind = this.kinds.get(id)
    if (!kind) return null
    return this.labelFor(id, kind, '')
  }

  // --- problems -------------------------------------------------------------------------------

  problem(kind: ImportProblemKind, detail: string): void {
    if (this.problems.length >= 500) return
    this.problems.push({ kind, sheet: this.sheet, line: this.line, detail: cut(detail) })
  }

  // --- inlines --------------------------------------------------------------------------------

  /** Inlines as markup. Comments of Word that start and end among them highlight what they cover. */
  inlines(list: readonly Inline[]): string {
    let out = ''
    for (let index = 0; index < list.length; index += 1) {
      const inline = list[index]!
      if (inline.t === 'Span' && inline.c[0][1].includes('comment-start')) {
        const id = attribute(inline.c[0], 'comment-id') ?? attribute(inline.c[0], 'id') ?? ''
        const words = commentText(plainOf(inline.c[1]))
        const end = list.findIndex(
          (other, at) =>
            at > index &&
            other.t === 'Span' &&
            other.c[0][1].includes('comment-end') &&
            (attribute(other.c[0], 'comment-id') ?? attribute(other.c[0], 'id') ?? '') === id,
        )
        if (end < 0) {
          this.openComments.add(id)
          if (words) out += `/* ${words} */`
          continue
        }
        const covered = this.inlines(list.slice(index + 1, end)).trim()
        if (covered !== '' && !covered.includes('::'))
          out += words ? `::${covered}:: /* ${words} */` : `::${covered}::`
        else out += `${covered}${words ? ` /* ${words} */` : ''}`
        index = end
        continue
      }
      // A word before a reference that the chip prints itself ("Abschnitt~\\ref{…}") goes.
      if (inline.t === 'Link' && this.printsWord(inline.c[0]))
        out = out.replace(SUPPLEMENT_BEFORE, '$1')
      const piece = this.inline(list, index, out)
      // What follows an expression of code must not be read as a part of it: "Ca#super[2+](aq)"
      // would call the superscript. A semicolon ends the expression and prints nothing.
      if (CONTINUES_CODE.test(piece) && (endsInCode(out) || this.endsInPicture(out))) out += ';'
      // Two slashes from two pieces of text would begin a comment.
      else if (piece.startsWith('/') && out.endsWith('/') && !out.endsWith('\\/')) out += '\\'
      out += piece
      // Quarto's label after a block formula belongs to the formula.
      if (inline.t === 'Math' && inline.c[0].t === 'DisplayMath') {
        const quarto = quartoLabel(list, index)
        if (quarto) index = quarto.to
      }
    }
    return out
  }

  /** True if `text` ends with the placeholder of a picture in the text, which is written as code. */
  private endsInPicture(text: string): boolean {
    const index = /\uE000I(\d+)\uE001$/.exec(text)?.[1]
    return index !== undefined && this.images[Number(index)]?.inline === true
  }

  /** The first character the inlines after `index` print, for a reference that must not join it. */
  private following(list: readonly Inline[], index: number): string {
    const next = list[index + 1]
    if (!next) return ''
    if (next.t === 'Str') return next.c
    return isBlankInline(next) ? ' ' : ''
  }

  private wrapped(
    list: readonly Inline[],
    index: number,
    before: string,
    content: Inline[],
    delimiter: string | null,
    fn: string,
  ): string {
    // Spaces at the edges stand outside: Typst's delimiters do not hold them.
    let from = 0
    let to = content.length
    while (from < to && isBlankInline(content[from])) from += 1
    while (to > from && isBlankInline(content[to - 1])) to -= 1
    const inner = this.inlines(content.slice(from, to))
    const lead = from > 0 ? ' ' : ''
    const trail = to < content.length ? ' ' : ''
    if (inner === '') return lead + trail
    const after = this.following(list, index)
    const intraWord =
      (lead === '' && WORD.test(before.slice(-1))) || (trail === '' && WORD.test(after.slice(0, 1)))
    // A star beside a slash opens or closes a comment: "either/*or*" would hide what follows.
    const comment =
      delimiter === '*' &&
      ((lead === '' && before.endsWith('/')) ||
        (trail === '' && after.startsWith('/')) ||
        inner.startsWith('/') ||
        inner.endsWith('/'))
    const body =
      delimiter && !intraWord && !comment && !inner.includes(delimiter)
        ? `${delimiter}${inner}${delimiter}`
        : `#${fn}[${inner}]`
    return lead + body + trail
  }

  private inline(list: readonly Inline[], index: number, before: string): string {
    const inline = list[index]!
    switch (inline.t) {
      case 'Str':
        return escapeMarkup(inline.c.replace(PRIVATE, ''), false).replace(/\u00a0/g, '~')
      case 'Space':
      case 'SoftBreak':
        return ' '
      case 'LineBreak':
        return '\\\n'
      case 'Emph':
        return this.wrapped(list, index, before, inline.c, '_', 'emph')
      case 'Strong':
        return this.wrapped(list, index, before, inline.c, '*', 'strong')
      case 'SmallCaps':
        return this.wrapped(list, index, before, inline.c, null, 'smallcaps')
      case 'Superscript':
        return this.wrapped(list, index, before, inline.c, null, 'super')
      case 'Subscript':
        return this.wrapped(list, index, before, inline.c, null, 'sub')
      case 'Underline':
      case 'Strikeout':
        this.problem('element', inline.t === 'Underline' ? 'underline' : 'strikeout')
        return this.inlines(inline.c)
      case 'Quoted': {
        // In quotation marks as the writer types them: Typst sets them in the project's kind.
        const inner = this.inlines(inline.c[1]).trim()
        const mark = inline.c[0].t === 'SingleQuote' ? "'" : '"'
        return inner === '' ? '' : `${mark}${inner}${mark}`
      }
      case 'Cite':
        return this.cite(inline.c[0], this.following(list, index))
      case 'Code': {
        const text = inline.c[1].replace(PRIVATE, '').replace(/\r?\n/g, ' ')
        return text.includes('`') ? `#raw(${typstString(text)})` : `\`${text}\``
      }
      case 'Math':
        return this.math(inline.c[0].t === 'DisplayMath', inline.c[1], list, index)
      case 'RawInline':
        return this.raw(inline.c[0], inline.c[1], true)
      case 'Link':
        return this.link(inline.c, list, index)
      case 'Image':
        return this.image(inline.c, true)
      case 'Note':
        return this.note(inline.c, before)
      case 'Span':
        return this.span(inline.c[0], inline.c[1], list, index, before)
      default:
        return ''
    }
  }

  private span(
    attr: Attr,
    content: Inline[],
    list: readonly Inline[],
    index: number,
    before: string,
  ): string {
    const classes = attr[1]
    if (classes.includes('comment-end')) {
      this.openComments.delete(attribute(attr, 'comment-id') ?? attribute(attr, 'id') ?? '')
      return ''
    }
    if (classes.includes('deletion') || classes.some((c) => c.startsWith('paragraph-'))) return ''
    if (classes.includes('mark') || classes.includes('highlight')) {
      const inner = this.inlines(content).trim()
      return inner === '' || inner.includes('::') ? inner : `::${inner}::`
    }
    if (classes.includes('smallcaps'))
      return this.wrapped(list, index, before, content, null, 'smallcaps')
    if (classes.includes('underline')) this.problem('element', 'underline')
    return this.inlines(content)
  }

  private raw(format: string, text: string, inline: boolean): string {
    const kind = format.toLowerCase()
    if (kind === 'typst') return text
    const comment = /^<!--([^]*)-->$/.exec(text.trim())
    if (kind === 'html' && comment) {
      const words = commentText(comment[1]!)
      return words ? `/* ${words} */` : ''
    }
    if ((kind === 'latex' || kind === 'tex') && LAYOUT_ONLY.test(text.trim())) return ''
    if (kind === 'html' && /^<\/?(?:br|span|div|p|a)\b[^>]*>$/i.test(text.trim()))
      return inline && /^<br/i.test(text.trim()) ? '\\\n' : ''
    if (text.trim() !== '') this.problem('raw', text)
    return ''
  }

  private link(
    [attr, content, [url]]: Extract<Inline, { t: 'Link' }>['c'],
    list: readonly Inline[],
    index: number,
  ): string {
    const reference = attribute(attr, 'reference')
    const id = reference ?? (url.startsWith('#') ? url.slice(1) : null)
    if (id !== null) {
      const label = this.referenceLabel(id)
      if (label) return crossRefSource(label, this.following(list, index))
      if (reference) {
        this.problem('reference', reference)
        return this.inlines(content)
      }
      // A link to a place that is no numbered thing (Word's bookmarks): its words.
      return this.inlines(content)
    }
    const words = this.inlines(content).trim()
    return `#link(${typstString(url)})[${words || escapeMarkup(url, false)}]`
  }

  /** True for LaTeX's `\\ref` and `\\eqref` to a target: the words before name its kind. */
  private printsWord(attr: Attr): boolean {
    const type = attribute(attr, 'reference-type')
    const reference = attribute(attr, 'reference')
    return (type === 'ref' || type === 'eqref') && !!reference && this.kinds.has(reference)
  }

  private cite(citations: readonly Citation[], following: string): string {
    // Quarto writes a cross-reference as a citation of the target's label.
    if (citations.length > 0 && citations.every((c) => this.kinds.has(c.citationId)))
      return citations
        .map((c, i) =>
          crossRefSource(
            this.referenceLabel(c.citationId)!,
            i === citations.length - 1 ? following : ' ',
          ),
        )
        .join(' ')
    const parts: { prefix: string; source: string }[] = []
    for (const [i, citation] of citations.entries()) {
      const key = citation.citationId
      const prefix = this.inlines(citation.citationPrefix).trim()
      if (!isCitableKey(key)) {
        this.problem('citation_key', key)
        parts.push({ prefix, source: escapeMarkup(key, false) })
        continue
      }
      this.keys.add(key)
      const supplement =
        this.inlines(citation.citationSuffix)
          .replace(/^[\s,;]+/, '')
          .trim() || null
      const mode = citation.citationMode.t
      const form = mode === 'AuthorInText' ? 'prose' : mode === 'SuppressAuthor' ? 'year' : null
      const last = i === citations.length - 1
      parts.push({
        prefix,
        source: citationSource({ key, supplement, form, following: last ? following : ' ' }),
      })
    }
    if (parts.every((part) => part.prefix === '')) return parts.map((p) => p.source).join(' ')
    // Words before a citation: the citations print together, in a block with their words.
    return `#[${parts.map((p) => (p.prefix ? `${p.prefix} ${p.source}` : p.source)).join('; ')}]`
  }

  private math(display: boolean, tex: string, list: readonly Inline[], index: number): string {
    const { tex: clean, label: inner } = display ? formulaLabel(tex) : { tex, label: null }
    const id = display ? (inner ?? quartoLabel(list, index)?.id ?? null) : null
    const label = id ? this.labelFor(id, 'eq', '') : null
    this.formulas.push({
      tex: clean.replace(PRIVATE, ''),
      display,
      label,
      sheet: this.sheet,
      line: this.line,
    })
    const placeholder = `${OPEN}M${this.formulas.length - 1}${CLOSE}`
    if (!display) return placeholder
    // A block formula stands on lines of its own, in the paragraph it is in.
    return `\n${placeholder}\n`
  }

  private image(
    [attr, alt, [url]]: Extract<Inline, { t: 'Image' }>['c'],
    inline: boolean,
    alone = false,
  ): string {
    const width = widthOf(attribute(attr, 'width'))
    const height = heightOf(attribute(attr, 'height'))
    const description = plainOf(alt)
    this.images.push({
      source: url,
      width: inline ? null : width,
      height: inline ? height : null,
      alt: description || null,
      inline,
      ...(alone ? { alone } : {}),
      sheet: this.sheet,
      line: this.line,
    })
    return `${OPEN}I${this.images.length - 1}${CLOSE}`
  }

  private note(blocks: readonly Block[], before: string): string {
    // A footnote that is only a citation, in a style that makes footnotes itself, is the citation.
    if (this.options.noteStyle && blocks.length === 1) {
      const only = blocks[0]!
      if (only.t === 'Para' || only.t === 'Plain') {
        const words = only.c.filter(
          (inline) => !isBlankInline(inline) && !(inline.t === 'Str' && /^[.,;]$/.test(inline.c)),
        )
        if (words.length === 1 && words[0]!.t === 'Cite') {
          // The app writes such a citation after a space; the style puts its mark at the word.
          const gap = before === '' || /\s$/.test(before) ? '' : ' '
          return gap + this.cite(words[0]!.c[0], '')
        }
      }
    }
    const inner = this.blocks(blocks).trim()
    return inner === '' ? '' : `#footnote[${inner}]`
  }

  // --- blocks ---------------------------------------------------------------------------------

  /** Blocks as the text of a sheet, an empty line between them. */
  blocks(list: readonly Block[]): string {
    return list
      .map((block) => this.block(block))
      .filter((text) => text !== '')
      .join('\n\n')
  }

  /** A paragraph: its markup, a block formula on lines of its own, no line ending in a space. */
  private paragraph(inlines: readonly Inline[]): string {
    const text = this.inlines(inlines)
      .replace(/[ \t]*\n[ \t]*/g, '\n')
      .replace(/^\n+|\n+$/g, '')
      .trim()
    return escapeLineStarts(text)
  }

  block(block: Block): string {
    switch (block.t) {
      case 'Plain':
        return this.paragraph(block.c)
      case 'Para': {
        // A picture that is a paragraph by itself (a picture without a caption in Word,
        // `\includegraphics` outside a figure) is a block image, not one a line high in the text.
        const words = block.c.filter((inline) => !isBlankInline(inline))
        return words.length === 1 && words[0]!.t === 'Image'
          ? this.image(words[0]!.c, false, true)
          : this.paragraph(block.c)
      }
      case 'LineBlock':
        return block.c
          .map((line) => this.paragraph(line))
          .join(' \\\n')
          .trim()
      case 'Header':
        return this.heading(block.c)
      case 'CodeBlock':
        return this.code(block.c[0], block.c[1], null)
      case 'RawBlock':
        return this.raw(block.c[0], block.c[1], false)
      case 'BlockQuote':
        return this.blockQuote(block.c)
      case 'BulletList':
        return this.list(
          block.c.map((item) => ({ marker: '- ', item })),
          block.c.every((item) => item.every((b) => b.t !== 'Para')),
        )
      case 'OrderedList': {
        const [[start], items] = block.c
        return this.list(
          items.map((item, i) => ({ marker: i === 0 && start !== 1 ? `${start}. ` : '+ ', item })),
          items.every((item) => item.every((b) => b.t !== 'Para')),
        )
      }
      case 'DefinitionList':
        return block.c.map(([term, definitions]) => this.term(term, definitions)).join('\n')
      case 'HorizontalRule':
        return '#divider()'
      case 'Table':
        return this.table(block.c, null)
      case 'Figure':
        return this.figure(block.c)
      case 'Div':
        return this.div(block.c[0], block.c[1])
      default:
        this.problem('element', String((block as { t: unknown }).t))
        return ''
    }
  }

  /** A block quote; a last line that begins with a dash ("— Kant") is its source. */
  private blockQuote(blocks: Block[]): string {
    const last = blocks[blocks.length - 1]
    let source = ''
    let body = blocks
    if (blocks.length > 1 && (last?.t === 'Para' || last?.t === 'Plain')) {
      const first = last.c[0]
      if (first?.t === 'Str' && /^[—―]/.test(first.c)) {
        const rest: Inline[] = [
          { t: 'Str', c: first.c.replace(/^[—―]\s*/, '') },
          ...last.c.slice(1),
        ]
        source = this.paragraph(rest).replace(/\\\n/g, ' ').replace(/\n/g, ' ').trim()
        if (source !== '') body = blocks.slice(0, -1)
      }
    }
    const inner = this.blocks(body)
    if (inner === '') return ''
    return source === ''
      ? `#quote(block: true)[${inner}]`
      : `#quote(block: true, attribution: [${source}])[${inner}]`
  }

  private heading([level, attr, inlines]: Extract<Block, { t: 'Header' }>['c']): string {
    let text = this.inlines(inlines).replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim()
    // Word's headings often carry their number as text; the template numbers them. A number of
    // more than two digits is a year ("1984 und danach").
    if (this.options.from === 'docx')
      text = text.replace(/^\d{1,2}(?:\.\d{1,2})*\.?\s+(?=\p{L})/u, '')
    const own = this.levels.get(level) ?? 1
    if (own > MAX_LEVEL) this.problem('heading_level', plainOf(inlines))
    const shown = Math.min(own, MAX_LEVEL)
    const label = this.headingLabel(attr[0], plainOf(inlines))
    if (text === '') return ''
    return `${'='.repeat(shown)} ${text}${label ? ` <${label}>` : ''}`
  }

  /** The level a heading of Pandoc's tree has in the sheet: from 1, without gaps. */
  levelOf(level: number): number {
    return Math.min(this.levels.get(level) ?? 1, MAX_LEVEL)
  }

  private code(attr: Attr, text: string, caption: string | null): string {
    const lang = (attr[1][0] ?? '').replace(/[^\w+#-]/g, '')
    const block = codeBlockSource(text.replace(PRIVATE, '').replace(/\n+$/, ''), lang)
    const quarto = attribute(attr, 'lst-cap')
    const words = caption ?? (quarto ? escapeMarkup(quarto, false) : null)
    if (!words) return block
    const label = this.numberedLabel(attr[0], 'lst', words)
    return `#figure(caption: [${words}])[\n${block}\n] <${label}>`
  }

  private list(items: { marker: string; item: Block[] }[], tight: boolean): string {
    return items
      .map(({ marker, item }) => {
        const parts = item.map((block) => this.block(block)).filter((text) => text !== '')
        const text = parts.join(tight ? '\n' : '\n\n')
        return marker + indentRest(text)
      })
      .join(tight ? '\n' : '\n\n')
  }

  private term(term: Inline[], definitions: Block[][]): string {
    const words = this.paragraph(term).replace(/\\\n/g, ' ').replace(/:/g, '\\:')
    const description = definitions
      .map((blocks) => this.blocks(blocks))
      .filter(Boolean)
      .join('\n\n')
    return `/ ${words}: ${indentRest(description)}`
  }

  private div(attr: Attr, blocks: Block[]): string {
    const classes = attr[1].filter((c) => !PLAIN_CLASSES.has(c))
    // Pandoc's place for a list of works, which the import does not make.
    if (attr[0] === 'refs' || classes.includes('references')) return ''
    const named = classes.find(
      (c) => !c.startsWith('custom-style') && c !== 'insertion' && c !== 'paragraph-insertion',
    )
    if (named) this.problem('element', named)
    return this.blocks(blocks)
  }

  // --- figures --------------------------------------------------------------------------------

  private captionOf(caption: Caption): string {
    const blocks = caption[1]
    const inlines = blocks.flatMap((block, i) =>
      block.t === 'Plain' || block.t === 'Para'
        ? i > 0
          ? [{ t: 'Space' } as Inline, ...block.c]
          : block.c
        : [],
    )
    return this.paragraph(inlines).replace(/\\\n/g, ' ').replace(/\n/g, ' ')
  }

  private figure([attr, caption, content]: Extract<Block, { t: 'Figure' }>['c']): string {
    const words = this.captionOf(caption)
    const images = imagesOf(content)
    if (images?.length === 1) {
      const label = this.numberedLabel(attr[0], 'fig', plainOfBlocks(caption[1]))
      const body = this.image(images[0]!.c, false)
      return `#figure(\n  ${body},\n  caption: [${words}],\n) <${label}>`
    }
    const inner = content.filter((block) => block.t !== 'Plain' || block.c.length > 0)
    if (inner.length === 1 && inner[0]!.t === 'Table')
      return this.table(inner[0]!.c, { attr, words })
    if (inner.length === 1 && inner[0]!.t === 'CodeBlock') {
      const code = inner[0]!.c
      return this.code([attr[0] || code[0][0], code[0][1], code[0][2]], code[1], words || null)
    }
    // Pictures side by side, or anything else in a figure: each part as it is, the caption after.
    this.problem('element', images ? 'subfigures' : 'figure')
    const parts = images
      ? images.map((image) => `#figure(\n  ${this.image(image.c, false)},\n  caption: [],\n)`)
      : [this.blocks(content)]
    if (words !== '') parts.push(words)
    return parts.filter(Boolean).join('\n\n')
  }

  // --- tables ---------------------------------------------------------------------------------

  private cellText(cell: Cell): string {
    const blocks = cell[4]
    if (blocks.length === 0) return ''
    if (blocks.every((block) => block.t === 'Plain' || block.t === 'Para')) {
      if (blocks.length > 1) this.problem('cell', '')
      return blocks
        .map((block) => this.paragraph((block as { c: Inline[] }).c))
        .join(' ')
        .replace(/\\\n|\n/g, ' ')
    }
    this.problem('cell', '')
    return escapeMarkup(plainOfBlocks(blocks), false)
  }

  private table(
    [attr, caption, colspecs, head, bodies, foot]: Extract<Block, { t: 'Table' }>['c'],
    figure: { attr: Attr; words: string } | null,
  ): string {
    const columns = Math.max(1, colspecs.length)
    const words = figure?.words ?? this.captionOf(caption)
    const id = figure?.attr[0] || attr[0]
    if (columns > MAX_COLUMNS) {
      this.problem('element', 'table')
      const rows = [...head[1], ...bodies.flatMap((b) => [...b[2], ...b[3]]), ...foot[1]]
      return rows.map((row) => row[1].map((cell) => this.cellText(cell)).join(' | ')).join('\n\n')
    }
    const align: Align[] = colspecs.map(([a]) =>
      a.t === 'AlignLeft'
        ? 'left'
        : a.t === 'AlignRight'
          ? 'right'
          : a.t === 'AlignCenter'
            ? 'center'
            : 'auto',
    )
    const groups: { rows: Row[]; part: 'head' | 'subhead' | 'body' | 'foot' }[] = [
      { rows: head[1], part: 'head' },
      ...bodies.flatMap((body) => [
        { rows: body[2], part: 'subhead' as const },
        { rows: body[3], part: 'body' as const },
      ]),
      { rows: foot[1], part: 'foot' },
    ]
    const grid: string[][] = []
    const covered: boolean[][] = []
    const spans: Span[] = []
    const subheads: number[] = []
    let headerRows = 0
    let footerRows = 0
    const rowAt = (r: number): void => {
      while (grid.length <= r) {
        grid.push(Array<string>(columns).fill(''))
        covered.push(Array<boolean>(columns).fill(false))
      }
    }
    let r = 0
    for (const { rows, part } of groups) {
      for (const row of rows) {
        rowAt(r)
        let c = 0
        for (const cell of row[1]) {
          while (c < columns && covered[r]![c]) c += 1
          if (c >= columns) break
          const rowspan = Math.max(1, Math.min(cell[2], 200))
          const colspan = Math.max(1, Math.min(cell[3], columns - c))
          grid[r]![c] = this.cellText(cell)
          for (let dr = 0; dr < rowspan; dr += 1) {
            rowAt(r + dr)
            for (let dc = 0; dc < colspan; dc += 1) covered[r + dr]![c + dc] = true
          }
          if (rowspan > 1 || colspan > 1)
            spans.push({ row: r, column: c, rowspan, colspan, extra: [] })
          c += colspan
        }
        if (part === 'head') headerRows += 1
        if (part === 'foot') footerRows += 1
        if (part === 'subhead') subheads.push(r)
        r += 1
      }
    }
    if (grid.length === 0) return ''
    const kind = words !== '' ? 'figure' : 'bare'
    const model: TableModel = {
      kind,
      widths: null,
      align: align.some((a) => a !== 'auto') ? align : null,
      alignRaw: null,
      headerRows: Math.min(headerRows, grid.length),
      footerRows: grid.length - headerRows > footerRows ? footerRows : 0,
      subheads,
      rows: grid,
      spans,
      rules: [],
      tableExtra: [],
      figureExtra: [],
      caption: kind === 'figure' ? words : null,
      label: null,
    }
    const label =
      kind === 'figure' ? this.numberedLabel(id ?? '', 'tbl', plainOfBlocks(caption[1])) : null
    return `${tableSource(model)}${label ? ` <${label}>` : ''}`
  }

  convertSheets(): string[] {
    const depth = this.options.depth
    const sheets: string[][] = [[]]
    for (const block of this.tree.blocks) {
      const current = sheets[sheets.length - 1]!
      if (
        depth > 0 &&
        block.t === 'Header' &&
        this.levelOf(block.c[0]) <= depth &&
        current.length > 0
      )
        sheets.push([])
      const parts = sheets[sheets.length - 1]!
      this.sheet = sheets.length - 1
      const written = parts.join('\n\n')
      this.line = parts.length === 0 ? 1 : written.split('\n').length + 2
      const text = this.block(block)
      if (text !== '') parts.push(text)
    }
    return sheets
      .map((parts) => parts.join('\n\n'))
      .filter((text) => text.trim() !== '')
      .map((text) => `${text}\n`)
  }
}

/** The document as sheets, with placeholders for its formulas and pictures. */
export function convertDocument(tree: Tree, options: ImportOptions): ConvertedDocument {
  const meta = documentMeta(tree)
  const converter = new Converter(tree, options)
  const sheets = converter.convertSheets()
  converter.sheet = ABSTRACT_SHEET
  converter.line = 1
  const abstract = meta.abstract.length > 0 ? converter.blocks(meta.abstract) : ''
  return {
    meta,
    sheets,
    abstract: abstract.trim() === '' ? null : `${abstract}\n`,
    formulas: converter.formulas,
    images: converter.images,
    keys: [...converter.keys],
    problems: converter.problems,
  }
}

/** A formula in place of its placeholder: Typst's, or the TeX in a comment where Pandoc failed. */
export function formulaText(need: FormulaNeed, typst: string | null): string {
  if (typst === null) return `/* TeX: ${commentText(need.tex)} */`
  return formulaSource(typst, need.display) + (need.label ? ` <${need.label}>` : '')
}

/** A picture in place of its placeholder: the file in the project, or an empty frame. */
export function imageText(need: ImageNeed, path: string | null): string {
  // A picture by itself that could not be had leaves its frame, to be filled in the app.
  if (path === null && need.alone) return `#figure(\n  ${PLACEHOLDER},\n  caption: [],\n)`
  if (path === null) return need.inline ? '' : PLACEHOLDER
  const args = [typstString(path)]
  if (need.inline) args.push(`height: ${need.height ?? DEFAULT_INLINE_HEIGHT}`)
  else args.push(`width: ${need.width ?? DEFAULT_FIGURE_WIDTH}`)
  const image = `image(${args.join(', ')})`
  return need.inline ? `#box(${image})` : need.alone ? `#${image}` : image
}

/** A text with every placeholder replaced. */
export function fillPlaceholders(
  text: string,
  formula: (index: number) => string,
  image: (index: number) => string,
): string {
  return text.replace(PLACE, (_, kind: string, index: string) =>
    kind === 'M' ? formula(Number(index)) : image(Number(index)),
  )
}
