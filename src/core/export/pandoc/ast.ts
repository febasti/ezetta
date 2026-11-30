/**
 * Pandoc's document as its JSON format writes it (the types of pandoc-types 1.23, which Pandoc 3
 * reads): only the nodes the export makes. A node is `{ t: name, c: contents }`; the builders below
 * keep the order of the contents in one place.
 */

/** Identifier, classes, and key-value pairs. */
export type Attr = [id: string, classes: string[], attributes: [string, string][]]

export const attr = (
  id = '',
  classes: string[] = [],
  attributes: [string, string][] = [],
): Attr => [id, classes, attributes]

export type MathType = { t: 'InlineMath' } | { t: 'DisplayMath' }

export type CitationMode = 'NormalCitation' | 'AuthorInText' | 'SuppressAuthor'

export interface Citation {
  citationId: string
  citationPrefix: Inline[]
  citationSuffix: Inline[]
  citationMode: { t: CitationMode }
  citationNoteNum: number
  citationHash: number
}

export type Inline =
  | { t: 'Str'; c: string }
  | { t: 'Space' }
  | { t: 'SoftBreak' }
  | { t: 'LineBreak' }
  | {
      t: 'Emph' | 'Strong' | 'Underline' | 'Strikeout' | 'Superscript' | 'Subscript' | 'SmallCaps'
      c: Inline[]
    }
  | { t: 'Code'; c: [Attr, string] }
  | { t: 'Math'; c: [MathType, string] }
  | { t: 'Link' | 'Image'; c: [Attr, Inline[], [target: string, title: string]] }
  | { t: 'Note'; c: Block[] }
  | { t: 'Span'; c: [Attr, Inline[]] }
  | { t: 'Cite'; c: [Citation[], Inline[]] }
  | { t: 'RawInline'; c: [format: string, text: string] }

export type Alignment = 'AlignLeft' | 'AlignRight' | 'AlignCenter' | 'AlignDefault'

export type Caption = [short: null, long: Block[]]
export type ColSpec = [{ t: Alignment }, { t: 'ColWidthDefault' }]
export type Cell = [Attr, { t: Alignment }, rowspan: number, colspan: number, Block[]]
export type Row = [Attr, Cell[]]
export type TableHead = [Attr, Row[]]
export type TableBody = [Attr, rowHeadColumns: number, head: Row[], body: Row[]]
export type TableFoot = [Attr, Row[]]

export type Block =
  | { t: 'Para' | 'Plain'; c: Inline[] }
  | { t: 'Header'; c: [level: number, Attr, Inline[]] }
  | { t: 'BlockQuote'; c: Block[] }
  | { t: 'BulletList'; c: Block[][] }
  | { t: 'OrderedList'; c: [[start: number, { t: 'Decimal' }, { t: 'Period' }], Block[][]] }
  | { t: 'DefinitionList'; c: [term: Inline[], definitions: Block[][]][] }
  | { t: 'CodeBlock'; c: [Attr, string] }
  | { t: 'HorizontalRule' }
  | { t: 'RawBlock'; c: [format: string, text: string] }
  | { t: 'Div'; c: [Attr, Block[]] }
  | { t: 'Figure'; c: [Attr, Caption, Block[]] }
  | { t: 'Table'; c: [Attr, Caption, ColSpec[], TableHead, TableBody[], TableFoot] }

export type MetaValue =
  | { t: 'MetaString'; c: string }
  | { t: 'MetaBool'; c: boolean }
  | { t: 'MetaInlines'; c: Inline[] }
  | { t: 'MetaBlocks'; c: Block[] }
  | { t: 'MetaList'; c: MetaValue[] }

export interface PandocDocument {
  'pandoc-api-version': number[]
  meta: Record<string, MetaValue>
  blocks: Block[]
}

/** The version of the format written here: Pandoc 3.0 and later read it. */
export const PANDOC_API_VERSION = [1, 23, 1]

export const str = (text: string): Inline => ({ t: 'Str', c: text })
export const SPACE: Inline = { t: 'Space' }
export const SOFT_BREAK: Inline = { t: 'SoftBreak' }
export const LINE_BREAK: Inline = { t: 'LineBreak' }

export const span = (a: Attr, inlines: Inline[]): Inline => ({ t: 'Span', c: [a, inlines] })
export const link = (inlines: Inline[], target: string): Inline => ({
  t: 'Link',
  c: [attr(), inlines, [target, '']],
})
export const image = (a: Attr, alt: Inline[], source: string): Inline => ({
  t: 'Image',
  c: [a, alt, [source, '']],
})
export const math = (display: boolean, tex: string): Inline => ({
  t: 'Math',
  c: [{ t: display ? 'DisplayMath' : 'InlineMath' }, tex],
})
export const code = (text: string): Inline => ({ t: 'Code', c: [attr(), text] })
/** Text in the notation of LaTeX, which only the LaTeX output keeps. */
export const latex = (text: string): Inline => ({ t: 'RawInline', c: ['latex', text] })
export const latexBlock = (text: string): Block => ({ t: 'RawBlock', c: ['latex', text] })
/** Text in the notation of Markdown, which only the Markdown output keeps. */
export const markdown = (text: string): Inline => ({ t: 'RawInline', c: ['markdown', text] })

export const para = (inlines: Inline[]): Block => ({ t: 'Para', c: inlines })
export const plain = (inlines: Inline[]): Block => ({ t: 'Plain', c: inlines })
export const div = (a: Attr, blocks: Block[]): Block => ({ t: 'Div', c: [a, blocks] })

/** A block in a named paragraph style of the output (Word's styles). */
export const styled = (style: string, blocks: Block[]): Block =>
  div(attr('', [], [['custom-style', style]]), blocks)

/** What a format has for a named paragraph style: Word's styles, a class for a stylesheet, nothing. */
export type Styles = 'word' | 'class' | 'none'

/** Blocks in a named style, as the format has it: "Epigraph Source" is the class `epigraph-source`. */
export function styledAs(styles: Styles, style: string, blocks: Block[]): Block[] {
  if (styles === 'word') return [styled(style, blocks)]
  if (styles === 'none') return blocks
  return [div(attr('', [style.toLowerCase().replace(/\s+/g, '-')]), blocks)]
}

/** Words as inlines: the words apart, a space between them. */
export function words(text: string): Inline[] {
  const out: Inline[] = []
  for (const word of text.split(/\s+/)) {
    if (word === '') continue
    if (out.length > 0) out.push(SPACE)
    out.push(str(word))
  }
  return out
}

const isBlank = (inline: Inline | undefined): boolean =>
  inline !== undefined && (inline.t === 'Space' || inline.t === 'SoftBreak')

/** Without the spaces and line ends at its edges, and with a run of them as one. */
export function tidy(inlines: readonly Inline[]): Inline[] {
  const out: Inline[] = []
  for (const inline of inlines) {
    if (isBlank(inline)) {
      const last = out[out.length - 1]
      if (last === undefined) continue
      if (isBlank(last)) {
        // A line end next to a space is the line end.
        if (inline.t === 'SoftBreak') out[out.length - 1] = inline
        continue
      }
    }
    out.push(inline)
  }
  while (isBlank(out[out.length - 1])) out.pop()
  return out
}

/** The plain words of inlines, for an image's description and the like. */
export function textOf(inlines: readonly Inline[]): string {
  let out = ''
  for (const inline of inlines) {
    switch (inline.t) {
      case 'Str':
        out += inline.c
        break
      case 'Space':
      case 'SoftBreak':
      case 'LineBreak':
        out += ' '
        break
      case 'Code':
      case 'Math':
        out += inline.c[1]
        break
      case 'Link':
      case 'Image':
      case 'Span':
        out += textOf(inline.c[1])
        break
      case 'Cite':
        out += textOf(inline.c[1])
        break
      case 'Note':
      case 'RawInline':
        break
      default:
        out += textOf(inline.c)
    }
  }
  return out
}
