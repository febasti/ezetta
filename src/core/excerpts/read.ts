import type { Tree } from '@lezer/common'
import { scanCitations } from '../typst/citations'
import { commentWords } from '../typst/comments'
import { scanQuotes } from '../typst/quotes'

/**
 * An excerpt: passages of one work with the writer's notes between them. It is a sheet of its own
 * kind (`excerpts/<name>.typ`), plain Typst that can be read and compiled without the app:
 *
 *   /*#excerpt simmel1903*\/
 *   /*#without IJ90KL12*\/
 *
 *   #quote(block: true, attribution: [@simmel1903[S. 188]])[/*#around*\/Der Satz davor./*#end*\/
 *   /*#marked blue EF56GH78*\/Die Großstädte sind/*#end*\/, weil …]
 *
 *   A note, ordinary text.
 *
 * A picture among the marks is an image between the same signs. What was typed off it stands in a
 * paragraph behind it, marked with the same key.
 *
 * A passage is a block quote with at least one `#marked` in it. `#marked` holds the colour of the
 * mark and its key in Zotero (`hand` for one that was typed in); `#around` is what stands around
 * the marked sentences. `#corrected` right behind a passage says that its wording was put right by
 * hand, and `#out` that the writer took it out: it stays where it was, unseen, until it is brought
 * back. `#without` names the marks that stand in no passage and are not offered as new ones: those
 * the writer left out, and notes on a page, whose words are the writer's own text here. The words of a passage are the source's:
 * nothing but the passage's own tools changes them (`lock.ts`).
 */

/** A stretch of a passage: marked words, words of their sentence, or what stands around that. */
export interface PassagePart {
  /** As it is read, without the backslashes; paragraphs are parted by an empty line. */
  text: string
  /** Where it is in the sheet, without its signs. */
  from: number
  to: number
  around: boolean
  mark: PassageMark | null
  /** The file of a picture, relative to the project; its text is empty then. */
  picture: string | null
}

export interface PassageMark {
  /** One of Zotero's colours by its name, or a hex value. */
  color: string
  /** The marks in Zotero these words are; none for words typed in by hand. */
  keys: string[]
}

export interface ExcerptPassage {
  /** The whole of it, with the sign behind it. */
  from: number
  to: number
  /** The citation key of its source, and the place as it is written ("S. 188"). */
  work: string | null
  place: string | null
  /** Its citation, or null without one. */
  cite: { from: number; to: number } | null
  /** Between the brackets that hold its words. */
  inner: { from: number; to: number }
  parts: PassagePart[]
  corrected: boolean
  /** The sign that it was taken out, with the space before it; null for one that is in the excerpt. */
  out: { from: number; to: number } | null
}

export interface Excerpt {
  /** The citation key in the first line. */
  work: string | null
  /** Marks that were left out, by their keys in Zotero. */
  without: string[]
  /** The extent of the signs at the start of the file, or null without them. */
  head: { from: number; to: number } | null
  passages: ExcerptPassage[]
  /** The passages that were taken out: they are in the file, and nowhere to be seen. */
  out: ExcerptPassage[]
}

interface Sign {
  from: number
  to: number
  words: string[]
}

/** The text of a source as it is read: without the backslash of an escape, its lines as spaces. */
export const read = (source: string): string =>
  source
    .replace(/\\([^\p{L}\p{N}\s])/gu, '$1')
    .replace(/\n[ \t]*\n\s*/g, '\n\n')
    .replace(/(?<!\n)\n(?!\n)/g, ' ')

const KEY = /^[A-Z0-9]{8}$/
const PICTURE = /^#image\("\/?((?:assets|excerpts\/pictures)\/[^"\\]+)"\)$/

/** The parts of a passage's text, or null when its signs are not as the app writes them. */
function partsBetween(
  doc: string,
  from: number,
  to: number,
  signs: readonly Sign[],
): PassagePart[] | null {
  const parts: PassagePart[] = []
  let at = from
  let open: Pick<PassagePart, 'around' | 'mark'> | null = null
  let marked = false
  const add = (end: number, kind: Pick<PassagePart, 'around' | 'mark'>): void => {
    if (end <= at) return
    const source = doc.slice(at, end)
    const picture = (kind.mark && PICTURE.exec(source)?.[1]) ?? null
    parts.push({ text: picture ? '' : read(source), from: at, to: end, picture, ...kind })
  }
  for (const sign of signs) {
    const [name, color, ...keys] = sign.words
    if (name === 'end') {
      if (!open) return null
      add(sign.from, open)
      open = null
    } else {
      if (open) return null
      add(sign.from, { around: false, mark: null })
      if (name === 'around') open = { around: true, mark: null }
      else if (name === 'marked' && color !== undefined) {
        open = { around: false, mark: { color, keys: keys.filter((key) => KEY.test(key)) } }
        marked = true
      } else return null
    }
    at = sign.to
  }
  if (open || !marked) return null
  add(to, { around: false, mark: null })
  return parts
}

export function readExcerpt(tree: Tree, doc: string): Excerpt {
  const signs: Sign[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'BlockComment') return undefined
      const words = commentWords(doc.slice(ref.from, ref.to))
      if (words.startsWith('#'))
        signs.push({ from: ref.from, to: ref.to, words: words.slice(1).trim().split(' ') })
      return false
    },
  })

  let work: string | null = null
  const without: string[] = []
  let head = null as Excerpt['head']
  for (const sign of signs) {
    const [name, ...rest] = sign.words
    // Only what stands before everything else says something about the whole.
    if (doc.slice(head?.to ?? 0, sign.from).trim() !== '') break
    if (name === 'excerpt' && work === null) work = rest[0] ?? null
    else if (name === 'without') without.push(...rest.filter((key) => KEY.test(key)))
    else break
    head = { from: head?.from ?? sign.from, to: sign.to }
  }

  const citations = scanCitations(tree, doc)
  const all = scanQuotes(tree, doc).flatMap((quote): ExcerptPassage[] => {
    if (!quote.block) return []
    const inside = signs.filter((sign) => sign.from >= quote.openTo && sign.to <= quote.closeFrom)
    const parts = partsBetween(doc, quote.openTo, quote.closeFrom, inside)
    if (!parts) return []
    const { attribution } = quote
    const cited = attribution
      ? citations.find((one) => one.from >= attribution.innerFrom && one.to <= attribution.innerTo)
      : undefined
    let end = quote.end
    let corrected = false
    let out: ExcerptPassage['out'] = null
    for (const sign of signs) {
      if (sign.from < end) continue
      if (!/^[ \t]*$/.test(doc.slice(end, sign.from))) break
      if (sign.words[0] === 'corrected') corrected = true
      else if (sign.words[0] === 'out') out = { from: end, to: sign.to }
      else break
      end = sign.to
    }
    return [
      {
        from: quote.from,
        to: end,
        work: cited?.key ?? null,
        place: cited?.supplement ?? null,
        cite: cited ? { from: cited.from, to: cited.to } : null,
        inner: { from: quote.openTo, to: quote.closeFrom },
        parts,
        corrected,
        out,
      },
    ]
  })
  const passages = all.filter((passage) => !passage.out)
  const out = all.filter((passage) => passage.out)
  return { work: work ?? all[0]?.work ?? null, without, head, passages, out }
}

/** What of an excerpt is not the writer's text, in the order of the file: its signs and all passages. */
export const lockedParts = ({ head, passages, out }: Excerpt): { from: number; to: number }[] => [
  ...(head ? [head] : []),
  ...[...passages, ...out].sort((a, b) => a.from - b.from),
]

/** All marks of Zotero an excerpt knows: those in it, and those that were taken or left out. */
export const knownMarks = ({ passages, out, without }: Excerpt): Set<string> =>
  new Set([...without, ...[...passages, ...out].flatMap(marksOf)])

export const marksOf = ({ parts }: ExcerptPassage): string[] =>
  parts.flatMap((part) => part.mark?.keys ?? [])

/** How much of a passage is shown: the marked words, their sentences, or all the file has. */
export type ExcerptContext = 'marks' | 'sentence' | 'paragraph'

/** A run of a passage as it is shown. */
export interface ShownRun {
  text: string
  around: boolean
  color: string | null
  /** The part it is, and how many of that part's first characters are not shown. */
  part: PassagePart
  skip: number
}

/** `gap` stands for words that are left out between two others. */
export type PassageRun = ShownRun | { gap: true }

export function shownRuns({ parts }: ExcerptPassage, context: ExcerptContext): PassageRun[] {
  const isShown = (part: PassagePart): boolean =>
    context === 'paragraph' || (context === 'sentence' ? !part.around : part.mark !== null)
  const runs: ShownRun[] = []
  const out: PassageRun[] = []
  let left = false
  for (const part of parts) {
    if (!isShown(part)) {
      if (part.text.trim() !== '') left = true
      continue
    }
    // A space between two parts says nothing by itself.
    if (!part.picture && part.text.trim() === '' && (runs.length === 0 || left)) continue
    if (left && runs.length > 0) out.push({ gap: true })
    left = false
    const { text, around } = part
    const run = { text, around, color: part.mark?.color ?? null, part, skip: 0 }
    runs.push(run)
    out.push(run)
  }
  const [first, last] = [runs[0], runs.at(-1)]
  if (first) {
    first.skip = first.text.length - first.text.trimStart().length
    first.text = first.text.trimStart()
  }
  if (last) last.text = last.text.trimEnd()
  return out
}

/** Where a place of the sheet is in the text of a part. */
export const placeInPart = (doc: string, part: PassagePart, at: number): number =>
  read(doc.slice(part.from, Math.min(Math.max(at, part.from), part.to))).length

/** What stands in an excerpt between the passages and the signs: the writer's own. */
function ownStretches(doc: string, excerpt: Excerpt): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  let at = excerpt.head?.to ?? 0
  for (const { from, to } of lockedParts(excerpt)) {
    // The signs of the file themselves, with which it begins.
    if (to <= at) continue
    out.push({ from: at, to: from })
    at = to
  }
  return [...out, { from: at, to: doc.length }]
}

/**
 * The words the writer wrote in an excerpt: line breaks stand in the place of the passages and the
 * signs, so everything else is where it is in the sheet.
 */
export function ownText(doc: string, excerpt: Excerpt): string {
  let out = ''
  for (const { from, to } of ownStretches(doc, excerpt))
    out = out.padEnd(from, '\n') + doc.slice(from, to)
  return out
}

/** How many notes the writer has written: what stands between two passages is one. */
export const noteCount = (doc: string, excerpt: Excerpt): number =>
  ownStretches(doc, excerpt).filter(({ from, to }) => doc.slice(from, to).trim() !== '').length

/**
 * A passage as a block quote like any other, for the clipboard: the words that are shown, without
 * the signs, and the citation.
 */
export function plainPassage(
  doc: string,
  passage: ExcerptPassage,
  context: ExcerptContext,
): string {
  let words = ''
  for (const run of shownRuns(passage, context))
    words += 'gap' in run ? ' […] ' : doc.slice(run.part.from, run.part.to)
  const open = doc.slice(passage.from, passage.parts[0]?.from ?? passage.from)
  const start = open.replace(/\/\*#[^/]*\*\//g, '')
  return `${start}${words.trim()}]`
}
