import type { FormattedCite, FormattedWorks, Run, ShortFormEntry } from '../../cite/format'
import { SPACE, attr, div, link, para, span, str, tidy } from './ast'
import type { Block, Citation, Inline } from './ast'

/**
 * The citations and the list of works as the app formatted them (`core/cite/`), in Pandoc's
 * elements: the same text the PDF has, in the structure Pandoc's own citation processor would
 * write, so every format sets it as it always did (Word's style for the list, the classes a
 * stylesheet knows, the links from a citation to its work).
 */

/**
 * The footnotes a citation can name ("wie Anm. 3"). The number is the output's, which is known
 * only when the whole document stands: until then a footnote is kept by its number in the app's
 * own count, and so is every place that names one.
 */
export interface NoteNumbers {
  /** A footnote, by its element. */
  units: Map<Inline, number>
  /** A place that names a footnote's number, by its element. */
  refs: Map<Inline, number>
}

export const noteNumbers = (): NoteNumbers => ({ units: new Map(), refs: new Map() })

type Wrapper = Extract<Inline, { c: Inline[] }>['t']
const LOOKS: readonly [look: 'i' | 'b' | 'sc' | 'u' | 'sup' | 'sub', element: Wrapper][] = [
  ['i', 'Emph'],
  ['b', 'Strong'],
  ['sc', 'SmallCaps'],
  ['u', 'Underline'],
  ['sup', 'Superscript'],
  ['sub', 'Subscript'],
]

/** A text as inlines, with the spaces at its edges: the pieces of a citation join without a gap. */
function spaced(text: string): Inline[] {
  const out: Inline[] = []
  // A space that does not break is a part of its word.
  for (const part of text.split(/([ \t\r\n]+)/)) {
    if (part === '') continue
    out.push(/^[ \t\r\n]+$/.test(part) ? SPACE : str(part))
  }
  return out
}

/** Pieces of text with their look, as inlines. */
export function runInlines(runs: readonly Run[], notes: NoteNumbers): Inline[] {
  const out: Inline[] = []
  for (const run of runs) {
    let piece: Inline[]
    if (run.ref !== undefined) {
      // The number of another footnote: written when the document stands (`numberNotes`).
      const number = str(run.t)
      notes.refs.set(number, run.ref)
      piece = [number]
    } else piece = spaced(run.t)
    if (piece.length === 0) continue
    for (const [look, element] of LOOKS) if (run[look]) piece = [{ t: element, c: piece }]
    if (run.url !== undefined) piece = [link(piece, run.url)]
    out.push(...piece)
  }
  return out
}

/** The name of a work's entry in the list, which a citation leads to. */
export const workId = (key: string): string => `ref-${key}`

const citationOf = (key: string): Citation => ({
  citationId: key,
  citationPrefix: [],
  citationSuffix: [],
  citationMode: { t: 'NormalCitation' },
  citationNoteNum: 0,
  citationHash: 0,
})

/**
 * One citation: its text, in a footnote of its own where the style sets one, and as a link to its
 * work in the list. `keys` are the works it cites, which the output keeps beside the text.
 */
export function citeInlines(
  one: FormattedCite,
  keys: readonly string[],
  notes: NoteNumbers,
): Inline[] {
  const text = runInlines(one.runs, notes)
  // A link holds no other: a citation with an address in it (a work in full) is left as it is.
  const leads = one.work !== null && text.length > 0 && !one.runs.some((run) => run.url)
  const body = leads ? [link(text, `#${workId(one.work!)}`)] : text
  const lead = runInlines(one.lead, notes)
  let shown: Inline[]
  if (one.note) {
    const note: Inline = { t: 'Note', c: [para(tidy(body))] }
    notes.units.set(note, one.unit)
    shown = [...lead, note]
  } else shown = [...lead, ...body]
  return shown.length === 0 ? [] : [{ t: 'Cite', c: [keys.map(citationOf), shown] }]
}

/** What Pandoc's processor calls the parts of an entry that stand apart. */
const PARTS: Readonly<Record<NonNullable<Run['part']>, string>> = {
  left: 'csl-left-margin',
  block: 'csl-block',
  indent: 'csl-indent',
}

/** One entry of the list: its text, with the parts a style sets apart each in a span. */
function entryInlines(runs: readonly Run[], numbered: boolean, notes: NoteNumbers): Inline[] {
  if (!runs.some((run) => run.part !== undefined)) return runInlines(runs, notes)
  const out: Inline[] = []
  let at = 0
  while (at < runs.length) {
    const part = runs[at]!.part
    let end = at + 1
    while (end < runs.length && runs[end]!.part === part) end += 1
    const inlines = tidy(runInlines(runs.slice(at, end), notes))
    at = end
    if (inlines.length === 0) continue
    // The number of a work stands in a column of its own, the entry beside it.
    if (part === 'left') out.push(span(attr('', [PARTS.left]), [...inlines, SPACE]))
    else if (part !== undefined) out.push(span(attr('', [PARTS[part]]), inlines))
    else if (numbered) out.push(span(attr('', ['csl-right-inline']), inlines))
    else out.push(...inlines)
  }
  return out
}

/**
 * The list of works: each entry a paragraph with its name, in the block Pandoc keeps for the list.
 * A part of a list in parts (the sources apart from the literature) has a name of its own, and
 * asks for the style Pandoc gives the list in Word ("Bibliography"), which it gives `refs` alone.
 */
export function worksBlock(
  works: FormattedWorks,
  notes: NoteNumbers,
  part?: { list: string; entries: FormattedWorks['entries'] },
): Block {
  const classes = ['references', 'csl-bib-body', ...(works.hanging ? ['hanging-indent'] : [])]
  const entries = part ? part.entries : works.entries
  return div(
    part
      ? attr(`refs-${part.list}`, classes, [['custom-style', 'Bibliography']])
      : attr('refs', classes),
    entries.map((entry) =>
      div(attr(workId(entry.key), ['csl-entry']), [
        para(entryInlines(entry.runs, works.numbered, notes)),
      ]),
    ),
  )
}

/**
 * The list of short forms: each short form with the work it stands for, which has the name a
 * citation of it leads to.
 */
export function shortFormsBlock(entries: readonly ShortFormEntry[], notes: NoteNumbers): Block {
  return {
    t: 'DefinitionList',
    c: entries.map((entry) => [
      spaced(entry.short),
      [[div(attr(workId(entry.key)), [para(tidy(runInlines(entry.runs, notes)))])]],
    ]),
  }
}

/**
 * Writes the number of each footnote a citation names. The footnotes are counted as the output
 * numbers them: through the document, or anew in each chapter (an e-book, whose chapters are
 * files of their own). A footnote that is not in the document keeps the app's number.
 */
export function numberNotes(
  blocks: readonly Block[],
  notes: NoteNumbers,
  restart: 'never' | 'chapter',
): void {
  if (notes.refs.size === 0) return
  const numberOf = new Map<number, number>()
  let count = 0
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node as unknown[]) visit(item)
      return
    }
    if (node === null || typeof node !== 'object') return
    const element = node as { t?: unknown; c?: unknown }
    if (element.t === 'Header' && restart === 'chapter' && (element.c as unknown[])[0] === 1)
      count = 0
    if (element.t === 'Note') {
      count += 1
      const unit = notes.units.get(node as Inline)
      if (unit !== undefined) numberOf.set(unit, count)
      // A footnote holds no other.
      return
    }
    visit(element.c)
  }
  visit(blocks)
  for (const [ref, unit] of notes.refs) {
    const number = numberOf.get(unit)
    if (number !== undefined && ref.t === 'Str') ref.c = String(number)
  }
}
