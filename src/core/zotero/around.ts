import { cleanText } from './clean'
import type { Place } from './model'
import { onPage } from './picture'
import type { PageFrame } from './picture'
import { sentencesOf } from './sentences'
import type { Span } from './sentences'

/**
 * What stands around a mark on its page: the sentence it is in, and the paragraph where the page
 * lets it be told. A PDF knows neither. It has pieces of text at places, among them the head of the
 * page, its number and the notes at its foot, which are taken out here so that a sentence can be
 * read over the end of a page.
 */

/** A piece of text as the PDF has it. `y` counts from the top of the page; `ends`: a line ends with it. */
export interface PageRun {
  text: string
  x: number
  y: number
  width: number
  height: number
  ends: boolean
}

export interface ReadPage {
  /** Counted from 0. */
  index: number
  frame: PageFrame
  runs: readonly PageRun[]
}

/** A mark that is to be found: its words as Zotero has them, and where they begin. */
export interface MarkPlace {
  key: string
  page: number
  text: string
  runsOn: boolean
  start: Place | null
}

/** Words of a source with the marks in them. All places are in `text`. */
export interface Passage {
  text: string
  sentences: Span[]
  marks: { key: string; from: number; to: number }[]
  /** Both ends are ends of the paragraph; otherwise the text is some sentences on each side. */
  whole: boolean
}

/** So many sentences on each side, where the paragraph cannot be told. */
const REACH = 3
/** A paragraph of more words than these was not one: its ends were missed. */
const LONGEST = 500
/** So many words more than the mark in one sentence: a table, or a list without a stop. */
const NO_SENTENCE = 100

/** The pages that have to be read for a mark: a sentence can begin before its page and end behind it. */
export const pagesFor = (mark: Pick<MarkPlace, 'page' | 'runsOn'>): number[] =>
  [mark.page - 1, mark.page, mark.page + 1, ...(mark.runsOn ? [mark.page + 2] : [])].filter(
    (page) => page >= 0,
  )

interface Line {
  text: string
  page: number
  x: number
  end: number
  y: number
  height: number
}

/** Letters and numbers alone, as they are compared: how they are set does not count. */
const bare = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

const middleOf = (values: number[]): number =>
  values.length === 0 ? 0 : values.sort((a, b) => a - b)[values.length >> 1]!

/** The lines of a page in the order the file has them: one column behind the other. */
function linesOf({ index, runs }: ReadPage): Line[] {
  const lines: Line[] = []
  let ended = true
  for (const run of runs) {
    const last = lines.at(-1)
    if (run.text.trim() !== '') {
      const height = run.height || last?.height || 9
      const goesOn =
        last !== undefined &&
        !ended &&
        Math.abs(run.y - last.y) <= Math.max(2, Math.max(height, last.height) * 0.6) &&
        run.x >= last.end - 2 * height
      // The next word, a raised number of a note, or a line that was cut in two by the file.
      const sameLine =
        last !== undefined &&
        Math.abs(run.y - last.y) <= 1.5 &&
        run.x >= last.end - 1 &&
        run.x - last.end < 1.5 * height
      if (last && (goesOn || sameLine)) {
        const gap = run.x - last.end > 0.2 * Math.min(height, last.height)
        last.text += (gap && !/\s$/.test(last.text) ? ' ' : '') + run.text
        last.end = Math.max(last.end, run.x + run.width)
        last.height = Math.max(last.height, height)
      } else
        lines.push({
          text: run.text,
          page: index,
          x: run.x,
          end: run.x + run.width,
          y: run.y,
          height,
        })
      ended = false
    } else if (last && !/\s$/.test(last.text)) last.text += ' '
    if (run.ends) ended = true
  }
  return lines
}

/** How high the letters of the text are: as those of most words of the page. */
function sizeOf(lines: readonly Line[]): number {
  const count = new Map<number, number>()
  for (const { height, text } of lines) {
    const size = Math.round(height * 2) / 2
    count.set(size, (count.get(size) ?? 0) + text.length)
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
}

/** A head or a foot without what changes in it from page to page. */
const headSign = (text: string): string => bare(text.replace(/\d+|\b[ivxl]+\b/gi, ''))

const isNumberAlone = (text: string): boolean =>
  /^[\s\-–—[\](|]*(?:\d{1,4}|[ivxl]{1,7})[\s\-–—[\])|]*$/i.test(text)
const hasNumberAtEdge = (text: string): boolean => /^\s*\d{1,4}\s|\s\d{1,4}\s*$/.test(text)

/** The lines at the edge of a page that are not its text: running heads, page numbers, what a library sets there. */
function furnitureOf(page: ReadPage, lines: readonly Line[], others: readonly Line[][]): Set<Line> {
  const out = new Set<Line>()
  const byHeight = [...lines].sort((a, b) => a.y - b.y)
  const signs = new Set(
    others.flatMap((other) => {
      const sorted = [...other].sort((a, b) => a.y - b.y)
      return [...sorted.slice(0, 4), ...sorted.slice(-4)].map((line) => headSign(line.text))
    }),
  )
  const { height } = page.frame
  // From the edges inwards.
  for (const [i, line] of [...byHeight.slice(0, 4), ...byHeight.slice(-4).reverse()].entries()) {
    const top = i < 4
    const at = byHeight.indexOf(line)
    const further = top ? byHeight.slice(0, at) : byHeight.slice(at + 1)
    const atEdge = top ? line.y < height * 0.16 : line.y > height * 0.84
    if (!atEdge) continue
    const sign = headSign(line.text)
    const next = byHeight[at + (top ? 1 : -1)]
    const apart = next === undefined || Math.abs(next.y - line.y) > 1.6 * line.height
    if (
      isNumberAlone(line.text) ||
      (sign.length > 3 && signs.has(sign)) ||
      // The first line of a note has a number too, but there are others below it.
      (line.text.length < 90 &&
        hasNumberAtEdge(line.text) &&
        apart &&
        further.every((other) => out.has(other)))
    )
      out.add(line)
  }
  return out
}

/**
 * The notes at the foot of a page: the last lines of a column, in smaller letters, from the first
 * one on that begins with a note's sign. Without a sign it may be a quotation in small letters,
 * unless it stands within a sentence of the text, which then goes on over the page.
 */
function notesOf(lines: readonly Line[], size: number): Set<Line> {
  const columns: Line[][] = []
  for (const line of lines) {
    const column = columns.at(-1)
    if (column && line.y >= column.at(-1)!.y - 2 * line.height) column.push(line)
    else columns.push([line])
  }
  return new Set(
    columns.flatMap((column) => {
      const lastOfText = column.findLastIndex((line) => line.height > size * 0.93)
      const small = column.slice(lastOfText + 1)
      const first = small.findIndex((line) => /^\s*(?:\d{1,3}(?!\d)|[*†‡])/.test(line.text))
      if (first >= 0) return small.slice(first)
      const text = column[lastOfText]
      return text && !ENDS_SENTENCE.test(text.text) ? small : []
    }),
  )
}

/** A stretch of lines that are read one behind the other, and which of them begin a paragraph. */
interface Stream {
  lines: Line[]
  /** Sure: a paragraph begins here. Null: at the top of a page or a column it cannot be told. */
  begins: (boolean | null)[]
}

const ENDS_SENTENCE = /[.!?:…]["”“»«’'›‹)\]]*\s*(?:\d{1,3}\s*)?["”“»«’')\]]*\s*$/
const MAY_BEGIN = /^\s*["“„«»‚‘›‹'([¿¡•–—-]*\s*[\p{Lu}\d]/u

function streamOf(lines: Line[], size: number): Stream {
  const begins: (boolean | null)[] = []
  const beginsAt = (line: Line, i: number): boolean | null => {
    const last = lines[i - 1]
    if (!last) return null
    // Of the lines near by those in its own column say where that begins and ends.
    const near = lines
      .slice(Math.max(0, i - 20), i + 21)
      .filter(
        (other) =>
          other.page === line.page &&
          Math.min(other.end, line.end) - Math.max(other.x, line.x) > 0 &&
          Math.abs(other.x - line.x) < 8 * size &&
          other.text.length > 20,
      )
    const lefts = near.map((other) => other.x).sort((a, b) => a - b)
    const left = lefts.length > 0 ? middleOf(lefts) : line.x
    const indented = line.x - left > 0.7 * size && line.x - left < 8 * size
    // A heading, a caption, a quotation in smaller letters.
    if (Math.abs(line.height - last.height) > 0.15 * size && last.page === line.page) {
      const other =
        Math.abs(line.height - size) > 0.15 * size || Math.abs(last.height - size) > 0.15 * size
      if (
        other &&
        (ENDS_SENTENCE.test(last.text) || last.text.length < 60) &&
        MAY_BEGIN.test(line.text)
      )
        return true
    }
    const rights = near.map((other) => other.end).sort((a, b) => a - b)
    const right = rights[Math.floor(rights.length * 0.7)] ?? line.end
    const isShort = last.end < right - 4 * size
    const step = middleOf(stepsOf(lines, line.page))
    const apart = last.page === line.page && step > 0 && line.y - last.y > 1.35 * step
    if (MAY_BEGIN.test(line.text)) {
      // Behind a heading in letters like those of the text.
      if (apart && begins[i - 1] === true && last.end - last.x < 0.7 * (right - left)) return true
      // A line that is not full, and the next one indented: also behind a semicolon.
      if (
        indented &&
        isShort &&
        last.x - left < 0.7 * size &&
        !apart &&
        /[;,–—-]\s*$/.test(last.text)
      )
        return true
    }
    // No paragraph begins within a sentence, however the page is set.
    if (!ENDS_SENTENCE.test(last.text) || !MAY_BEGIN.test(line.text)) {
      const far = near.length > 0 && apart && line.y - last.y > 1.9 * step
      return far && MAY_BEGIN.test(line.text)
    }
    if (last.page !== line.page || line.y < last.y - size) return indented ? true : null
    if (apart) return true
    if (indented && last.x - left < 0.7 * size) return true
    return isShort
  }
  for (const [i, line] of lines.entries()) begins.push(beginsAt(line, i))
  return { lines, begins }
}

const steps = new WeakMap<Line[], Map<number, number[]>>()
/** How far the lines of a page are from one another. */
function stepsOf(lines: Line[], page: number): number[] {
  let known = steps.get(lines)
  if (!known) steps.set(lines, (known = new Map()))
  const held = known.get(page)
  if (held) return held
  const own = lines.filter((line) => line.page === page)
  const found = own.flatMap((line, i) => {
    const step = i === 0 ? 0 : line.y - own[i - 1]!.y
    return step > 0.6 * line.height && step < 5 * line.height ? [step] : []
  })
  known.set(page, found)
  return found
}

/** The streams of pages that follow one another: their text, and the notes of each page. */
function streamsOf(pages: readonly ReadPage[]): Stream[] {
  const read = pages.map((page) => ({ page, lines: linesOf(page) }))
  // Notes can fill the larger part of a page: its neighbours say how large the text is.
  const usual = sizeOf(read.flatMap(({ lines }) => lines))
  const body: Line[] = []
  const everything: Line[] = []
  const streams: Stream[] = []
  const sizes: number[] = []
  for (const { page, lines } of read) {
    const others = read.filter((other) => other.page !== page).map((other) => other.lines)
    const furniture = furnitureOf(page, lines, others)
    const rest = lines.filter((line) => !furniture.has(line))
    const hasUsual = rest.some((line) => line.height > usual * 0.93 && line.text.length > 40)
    const size = hasUsual ? Math.max(usual, sizeOf(rest)) : sizeOf(rest)
    const notes = notesOf(rest, size)
    sizes.push(size)
    everything.push(...lines)
    body.push(...rest.filter((line) => !notes.has(line)))
    if (notes.size > 0) {
      const own = rest.filter((line) => notes.has(line))
      streams.push(streamOf(own, sizeOf(own)))
    }
  }
  // Last the pages as they are, for a mark that goes from the text into a note or a head.
  const size = middleOf(sizes)
  return [streamOf(body, size), ...streams, streamOf(everything, size)]
}

interface Letters {
  text: string
  /** The line each letter is in. */
  lines: number[]
}

function lettersOf({ lines }: Stream): Letters {
  let text = ''
  const at: number[] = []
  for (const [i, line] of lines.entries()) {
    const letters = bare(line.text)
    text += letters
    for (let n = 0; n < letters.length; n += 1) at.push(i)
  }
  return { text, lines: at }
}

/** So many letters at an end of a mark are looked for by themselves, when all of it is not found. */
const HEAD = 25

/** Where the letters of a mark are in a stream; of several places the one nearest to where it was drawn. */
function find(
  mark: MarkPlace,
  stream: Stream,
  letters: Letters,
  frame: PageFrame | undefined,
): { from: number; to: number } | null {
  const want = bare(mark.text)
  if (want === '') return null
  const isOn = (at: number): boolean => stream.lines[letters.lines[at]!]?.page === mark.page
  const drawnAt = mark.start && frame ? onPage(frame, mark.start[0], mark.start[1]) : null
  const all = (part: string): number[] => {
    const found: number[] = []
    for (let at = letters.text.indexOf(part); at >= 0; at = letters.text.indexOf(part, at + 1))
      if (isOn(at)) found.push(at)
    return found
  }
  const nearest = (places: number[]): number | undefined => {
    const far = (at: number): number => {
      const line = stream.lines[letters.lines[at]!]!
      return drawnAt === null
        ? 0
        : Math.abs(line.y - line.height * 0.3 - drawnAt[1]) +
            Math.max(0, line.x - drawnAt[0], drawnAt[0] - line.end)
    }
    return places.sort((a, b) => far(a) - far(b))[0]
  }
  const whole = nearest(all(want))
  if (whole !== undefined) return { from: whole, to: whole + want.length }
  // A head or a note may stand in the middle of what Zotero took, or a letter be read otherwise.
  if (want.length < 2 * HEAD) return null
  const from = nearest(all(want.slice(0, HEAD)))
  if (from === undefined) return null
  const tail = letters.text.indexOf(want.slice(-HEAD), from)
  const to = tail + HEAD
  return tail < 0 || Math.abs(to - from - want.length) > 0.4 * want.length + 40
    ? null
    : { from, to }
}

/** Where in a text the letters from `from` to `to` are, the signs that belong to the mark with them. */
function spanOf(text: string, from: number, to: number, mark: string): Span | null {
  let count = 0
  let begin = -1
  let end = -1
  let at = 0
  for (const sign of text) {
    const letters = bare(sign).length
    if (letters > 0 && begin < 0 && count + letters > from) begin = at
    count += letters
    at += sign.length
    if (letters > 0 && count >= to) {
      end = at
      break
    }
  }
  if (begin < 0 || end < 0) return null
  const before = /^[^\p{L}\p{N}\s]*/u.exec(mark.trimStart())![0].length
  const after = /[^\p{L}\p{N}\s]*$/u.exec(mark.trimEnd())![0].length
  for (let n = 0; n < before && /[^\p{L}\p{N}\s]/u.test(text[begin - 1] ?? ' '); n += 1) begin -= 1
  for (let n = 0; n < after && /[^\p{L}\p{N}\s]/u.test(text[end] ?? ' '); n += 1) end += 1
  return { from: begin, to: end }
}

const wordsIn = (text: string): number => text.match(/\S+/g)?.length ?? 0

/** A sentence, or what is left of a table around a mark. */
type Part = Span & { rest?: true }

/** Where a mark stands in something that is no sentence, its own words are one. */
function withoutTables(text: string, spans: Part[], mark: Span): Part[] {
  return spans.flatMap((span) => {
    if (span.from > mark.from || span.to < mark.to) return [span]
    const more = wordsIn(text.slice(span.from, mark.from)) + wordsIn(text.slice(mark.to, span.to))
    if (more <= NO_SENTENCE) return [span]
    const parts: Part[] = [
      { from: span.from, to: text.slice(0, mark.from).trimEnd().length, rest: true },
      { from: mark.from, to: mark.to },
      { from: mark.to + /^\s*/.exec(text.slice(mark.to))![0].length, to: span.to, rest: true },
    ]
    return parts.filter(({ from, to }) => to > from)
  })
}

/** The passages of a stream: each paragraph with marks in it once, with all of them. */
function passagesOf(
  stream: Stream,
  letters: Letters,
  found: readonly { mark: MarkPlace; from: number; to: number }[],
): Passage[] {
  const { lines, begins } = stream
  const parts = found.map(({ from, to }) => {
    let first = letters.lines[from]!
    let last = letters.lines[to - 1]!
    while (first > 0 && begins[first] !== true) first -= 1
    while (last + 1 < lines.length && begins[last + 1] !== true) last += 1
    // An end of what was read is no end of a paragraph, nor is a break nobody can tell.
    const open = lines.slice(first, last + 1).some((_, i) => i > 0 && begins[first + i] === null)
    return {
      first,
      last,
      whole: !open && begins[first] === true && last + 1 < lines.length,
    }
  })
  const passages: Passage[] = []
  const groups = new Map<number, number[]>()
  for (const [i, part] of [...parts.entries()].sort(([, a], [, b]) => a.first - b.first)) {
    const known = [...groups.entries()].find(([of]) => part.first <= parts[of]!.last)
    if (known) {
      known[1].push(i)
      parts[known[0]]!.last = Math.max(parts[known[0]]!.last, part.last)
    } else groups.set(i, [i])
  }
  for (const [of, members] of groups) {
    const { first, last, whole } = parts[of]!
    const offset = letters.lines.indexOf(first)
    const { text } = cleanText(
      lines
        .slice(first, last + 1)
        .map((line) => line.text)
        .join('\n'),
    )
    const marks = members
      .flatMap((i) => {
        const { mark, from, to } = found[i]!
        const span = spanOf(text, from - offset, to - offset, mark.text)
        return span ? [{ key: mark.key, ...span }] : []
      })
      .sort((a, b) => a.from - b.from)
    const sentences = marks.reduce<Part[]>(
      (spans, mark) => withoutTables(text, spans, mark),
      sentencesOf(text),
    )
    const inTable = sentences.some((one) => one.rest)
    if (whole && !inTable && ENDS_SENTENCE.test(text) && wordsIn(text) <= LONGEST) {
      passages.push({ text, sentences, marks, whole })
      continue
    }
    // Some sentences on each side; marks far from one another are passages of their own then.
    let open: { from: number; to: number; marks: Passage['marks'] } | null = null
    const close = (): void => {
      if (!open) return
      const start = sentences[open.from]!.from
      const end = sentences[open.to]!.to
      const moved = ({ from, to }: Span): Span => ({ from: from - start, to: to - start })
      passages.push({
        text: text.slice(start, end),
        sentences: sentences.slice(open.from, open.to + 1).map(moved),
        marks: open.marks.map((mark) => ({ key: mark.key, ...moved(mark) })),
        whole: false,
      })
    }
    for (const mark of marks) {
      const touched = sentences.flatMap((span, i) =>
        span.from < mark.to && span.to > mark.from ? [i] : [],
      )
      if (touched.length === 0) continue
      const isApart = (i: number): boolean =>
        sentences[i]!.rest === true ||
        wordsIn(text.slice(sentences[i]!.from, sentences[i]!.to)) > NO_SENTENCE
      let from = touched[0]!
      let to = touched.at(-1)!
      while (from > 0 && touched[0]! - from < REACH && !isApart(from - 1)) from -= 1
      while (to + 1 < sentences.length && to - touched.at(-1)! < REACH && !isApart(to + 1)) to += 1
      if (open && from <= open.to) {
        open.to = Math.max(open.to, to)
        open.marks.push(mark)
      } else {
        close()
        open = { from, to, marks: [mark] }
      }
    }
    close()
  }
  return passages
}

/**
 * The passages of a PDF with these marks in them, in the order of its text. A mark that is not
 * found on its page is in none of them. `pages` are those `pagesFor` names, as far as there are.
 */
export function passagesAround(pages: readonly ReadPage[], marks: readonly MarkPlace[]): Passage[] {
  const sorted = [...pages].sort((a, b) => a.index - b.index)
  const stretches: ReadPage[][] = []
  for (const page of sorted) {
    const last = stretches.at(-1)
    if (last?.at(-1)?.index === page.index - 1) last.push(page)
    else stretches.push([page])
  }
  const out: Passage[] = []
  for (const stretch of stretches) {
    const here = new Map(stretch.map((page) => [page.index, page]))
    let open = marks.filter((mark) => here.has(mark.page))
    for (const stream of streamsOf(stretch)) {
      if (open.length === 0) break
      const letters = lettersOf(stream)
      const found = open.flatMap((mark) => {
        const at = find(mark, stream, letters, here.get(mark.page)?.frame)
        return at ? [{ mark, ...at }] : []
      })
      open = open.filter((mark) => !found.some((one) => one.mark === mark))
      out.push(...passagesOf(stream, letters, found))
    }
  }
  return out
}
