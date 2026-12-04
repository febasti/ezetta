import { parseArgs, skipGroup, stringValue } from '../typst/args'
import { citationBlocks, wordsBefore } from '../typst/citations'
import { parseTypst } from '../typst/parser'

/**
 * Every citation of a sheet as a citation style needs it: in the order of the text, those that
 * print together as one, each with the footnote of the writer's it stands in.
 *
 * Citations print together when only white space is between them (`@a @b`), as Typst has it, and
 * when they stand in one content block, which is how words before a citation are written:
 *
 *   `#[vgl. @kant[S. 7]]`                           "vgl." belongs to the citation
 *   `#[vgl. @weber[S. 590]; anders @arendt[S. 2]]`  one citation of two works, each with its words
 */

export interface CitedWork {
  key: string
  /** What the brackets after the key hold, or null. */
  supplement: string | null
  /** The words before this work (in a content block), with their space; else empty. */
  prefix: string
}

export interface Cluster {
  /** What the citation takes of the text: with the content block around it, if there is one. */
  from: number
  to: number
  works: CitedWork[]
  /** The form as written (`prose`, `author`, `year`, `full`, `none`), or null for the normal one. */
  form: string | null
  /** The footnote it stands in, as its place in `notes`; null in the text. */
  note: number | null
  /** In a footnote: the writer's own words run on into it ("Vgl. @kant"), so it begins no sentence. */
  led: boolean
  /**
   * The citation is a bare label where a value stands, the source of a quote written by hand as
   * `attribution: <kant>`: what takes its place must be content in brackets.
   */
  label?: true
}

export interface SheetCitations {
  clusters: Cluster[]
  /** Every footnote the writer wrote, in the order of the text. */
  notes: { from: number; to: number }[]
}

interface Found {
  from: number
  to: number
  key: string
  supplement: string | null
  form: string | null
  /** Written as a bare label where a value stands (`attribution: <kant>`), not as a citation. */
  label?: true
}

const SKIP = new Set(['Raw', 'Math', 'CodeBlock', 'CodeLine', 'LineComment', 'BlockComment'])
const LABEL_ARG = /^<([\p{L}\p{N}_:.-]+)>$/u
/** What may stand between two citations that print together: white space, and a mark to check one. */
const GAP = /^(?:[ \t]|\/\*\s*#\s*check[^]*?\*\/)*(?:\r?\n[ \t]*)?$/

function walk(
  text: string,
  base: number,
  depth: number,
  isWork: (key: string) => boolean,
  found: Found[],
  notes: { from: number; to: number }[],
): void {
  parseTypst(text).iterate({
    enter: (ref) => {
      if (SKIP.has(ref.name)) return false
      if (ref.name === 'Ref') {
        const supplement = ref.node.getChild('Supplement')
        const key = text.slice(ref.from + 1, supplement ? supplement.from : ref.to)
        if (isWork(key))
          found.push({
            from: base + ref.from,
            to: base + ref.to,
            key,
            supplement: supplement ? text.slice(supplement.from + 1, supplement.to - 1) : null,
            form: null,
          })
        return false
      }
      if (ref.name !== 'Expression') return undefined
      const name = ref.node.getChild('FuncName')
      const fn = name ? text.slice(name.from, name.to) : ''
      const args = ref.node.getChild('Args')
      if (fn === 'footnote') notes.push({ from: base + ref.from, to: base + ref.to })
      if (fn === 'cite' && args) {
        const list = parseArgs(text, args.from, args.to - 1)
        const first = list.find((arg) => arg.name === null)
        const label = first ? LABEL_ARG.exec(text.slice(first.valueFrom, first.valueTo)) : null
        if (label && isWork(label[1]!)) {
          let supplement: string | null = null
          let form: string | null = null
          for (const arg of list) {
            const value = text.slice(arg.valueFrom, arg.valueTo)
            if (arg.name === 'supplement' && value.startsWith('[') && value.endsWith(']'))
              supplement = value.slice(1, -1)
            else if (arg.name === 'form') {
              const word = stringValue(text, arg.valueFrom, arg.valueTo)
              form = value === 'none' ? 'none' : word === 'normal' ? null : word
            }
          }
          found.push({ from: base + ref.from, to: base + ref.to, key: label[1]!, supplement, form })
        }
        return false
      }
      // The content of arguments (a caption, a table's cell, the source of a quote) is text too.
      if (args && depth < 6)
        for (const arg of parseArgs(text, args.from, args.to - 1)) {
          // The source of a quote may be the work's label alone, which the compiler cites.
          const bare =
            fn === 'quote' && arg.name === 'attribution'
              ? LABEL_ARG.exec(text.slice(arg.valueFrom, arg.valueTo))
              : null
          if (bare && isWork(bare[1]!))
            found.push({
              from: base + arg.valueFrom,
              to: base + arg.valueTo,
              key: bare[1]!,
              supplement: null,
              form: null,
              label: true,
            })
          walkValue(text, base, arg.valueFrom, arg.valueTo, depth, isWork, found, notes)
        }
      return undefined
    },
  })
}

/** A function called where a value stands: `table(…)`, `table.header[…][…]`, `table.cell(…)[…]`. */
const CALL = /^[\p{L}_][\p{L}\p{N}_.-]*(?=[([])/u
const MAY_CITE = /@|cite|footnote/

/**
 * The text in a value: content in brackets, and what a function called there holds (the table of
 * a figure, the cells of a table, a cell with its own settings), in its arguments and in the
 * content blocks behind them.
 */
function walkValue(
  text: string,
  base: number,
  from: number,
  to: number,
  depth: number,
  isWork: (key: string) => boolean,
  found: Found[],
  notes: { from: number; to: number }[],
): void {
  if (depth >= 6 || !MAY_CITE.test(text.slice(from, to))) return
  if (text[from] === '[') {
    if (text[to - 1] === ']' && skipGroup(text, from, to) === to)
      walk(text.slice(from + 1, to - 1), base + from + 1, depth + 1, isWork, found, notes)
    return
  }
  const call = CALL.exec(text.slice(from, to))
  if (!call) return
  let at = from + call[0].length
  if (text[at] === '(') {
    const end = skipGroup(text, at, to)
    if (end < 0) return
    for (const arg of parseArgs(text, at, end - 1))
      walkValue(text, base, arg.valueFrom, arg.valueTo, depth + 1, isWork, found, notes)
    at = end
  }
  while (text[at] === '[') {
    const end = skipGroup(text, at, to)
    if (end < 0) return
    walk(text.slice(at + 1, end - 1), base + at + 1, depth + 1, isWork, found, notes)
    at = end
  }
}

/** Words that end in a full stop without ending a sentence ("Vgl.", "u. a."), without the stop. */
const ABBREVIATIONS = new Set(
  'vgl vergl cf s u a z b d h bzw etc ebd ders dies hrsg hg anm bes insb sog ca zit n o i e g viz esp ed eds trans übers aufl bd nr'.split(
    ' ',
  ),
)

/** True if the words end a sentence, so that what follows begins one. */
function endsSentence(words: string): boolean {
  if (/[!?]$/.test(words)) return true
  if (!words.endsWith('.')) return false
  const last = /(\p{L}+)\.$/u.exec(words)?.[1]?.toLowerCase()
  return last === undefined || !ABBREVIATIONS.has(last)
}

/** The words before a work in a block, with the space that parts them from it. */
const wordsWithSpace = (text: string): string => {
  const words = wordsBefore(text)
  return words === '' ? '' : `${words} `
}

/**
 * The citations of a sheet. `isWork` tells a work of the bibliography from a label of the text and
 * from a key that names nothing; only works are citations here.
 */
export function collectCitations(text: string, isWork: (key: string) => boolean): SheetCitations {
  const found: Found[] = []
  const notes: { from: number; to: number }[] = []
  walk(text, 0, 0, isWork, found, notes)
  found.sort((a, b) => a.from - b.from)
  notes.sort((a, b) => a.from - b.from)
  // The innermost note a place is in (a note holds no other, so the first that holds it).
  const noteAt = (pos: number): number | null => {
    const index = notes.findIndex((note) => note.from < pos && pos < note.to)
    return index < 0 ? null : index
  }
  const blocks = citationBlocks(text, found)

  const clusters: Cluster[] = []
  let block: { from: number; to: number } | undefined
  let last: Found | undefined
  for (const citation of found) {
    const inBlock = blocks.find((b) => b.from < citation.from && citation.to < b.to)
    const current = clusters.at(-1)
    if (current && inBlock && inBlock === block) {
      current.works.push({
        key: citation.key,
        supplement: citation.supplement,
        prefix: wordsWithSpace(text.slice(last!.to, citation.from)),
      })
      current.form ??= citation.form
    } else if (
      current &&
      !inBlock &&
      !block &&
      !citation.label &&
      last &&
      !last.label &&
      noteAt(last.from) === noteAt(citation.from) &&
      GAP.test(text.slice(last.to, citation.from))
    ) {
      current.works.push({ key: citation.key, supplement: citation.supplement, prefix: '' })
      current.to = citation.to
      current.form ??= citation.form
    } else {
      const note = noteAt(citation.from)
      const from = inBlock ? inBlock.from : citation.from
      // The writer's words before it in its note: from the note's opening, or the citation before.
      let led = false
      if (note !== null) {
        const before = clusters.at(-1)
        const start =
          before && before.note === note ? before.to : text.indexOf('[', notes[note]!.from) + 1
        const words = text.slice(start, from).trim()
        led = words !== '' && !endsSentence(words)
      }
      clusters.push({
        from,
        to: inBlock ? inBlock.to : citation.to,
        works: [
          {
            key: citation.key,
            supplement: citation.supplement,
            prefix: inBlock ? wordsWithSpace(text.slice(inBlock.from + 2, citation.from)) : '',
          },
        ],
        form: citation.form,
        note,
        led,
        ...(citation.label ? { label: true as const } : {}),
      })
    }
    block = inBlock
    last = citation
  }
  return { clusters, notes }
}
