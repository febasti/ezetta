import { Worker } from 'node:worker_threads'
import { likeness, DIMENSIONS } from '@core/passages/store'
import { nearestSentences } from '@core/passages/rank'
import type { Depth, Query } from '@core/passages/rank'
import { piecesOf, sentencesOf, wordCount } from '@core/passages/sentences'
import type { Span } from '@core/passages/sentences'
import { isMarked, sameWorks } from '@core/passages/works'
import type { BibEntry } from '@core/bib/bibtex'
import type { Embedder } from '@core/ports'
import { authorsIn } from '@core/questions/check'
import { inReadingOrder } from '@core/questions/portions'
import { askedFor, nearerBy } from '@core/questions/rules'
import { SLOW, SUPERSEDED } from '@core/search/job'
import { limitedRunner } from '@core/search/limited'
import type { ZoteroCopy } from '@core/zotero/copy'
import { matchWorks } from '@core/zotero/match'
import type { ZoteroFile, ZoteroWork } from '@core/zotero/model'
import { readRange } from '@core/zotero/pages'
import type { MarkPage, PageCorrection, PageRange } from '@core/zotero/pages'
import type { FoundWorks } from '@shared/passages'

export interface SearchedFiles {
  dir: string
  files: {
    key: string
    sign: string
    work: string
    /** What the printed pages of the file are known by. */
    range: PageRange | null
    corrections: readonly PageCorrection[]
  }[]
}

/** What the thread is asked: the works that fit a text. */
export interface SearchPassages extends SearchedFiles {
  query: Query
  /** The works that are cited in what is asked for: they do not count among the `most`. */
  cited: string[]
  most: number
}

export interface FoundPlace {
  file: string
  text: string
  sentences: Span[]
  /** The words of it that stand in what is asked for just so. */
  same: Span | null
  /** The pages it stands on: from which letter on, which page of the PDF, and what is printed there. */
  pages: { at: number; count: number; page: MarkPage }[]
}

export interface SearchPassagesAnswer {
  /** How many works were looked through. */
  count: number
  works: { work: string; places: FoundPlace[] }[]
}

/** Or the passages that may answer a question, by its wordings. */
export interface AskPassages extends SearchedFiles {
  queries: { vector: Float32Array; words: string }[]
  /** Wordings whose words alone are looked for too, `each` passages for each. */
  byWords: { wordings: string[]; each: number }
  depth: Depth
}

export interface AskPassagesAnswer {
  count: number
  /** The nearest first; `passage` is its number in its file. */
  places: AskedPlace[]
  /** What shares the most words with the question and is not among them. */
  worded: AskedPlace[]
}

export interface AskedPlace extends FoundPlace {
  work: string
  passage: number
  score: number
  /** The ends of the passages before and behind it, to know who "he" is. */
  before: string
  after: string
}

export type ThreadJob = { kind: 'run'; job: SearchPassages } | { kind: 'ask'; job: AskPassages }

/** A passage that may answer a question, with the work it is from. */
export interface AskedPassage {
  item: string
  key: string | null
  title: string
  names: string[]
  year: string | null
  file: string
  text: string
  /** What stands before and behind it in the book. */
  before: string
  after: string
  /** How near it is to the question. */
  score: number
  /** Its page: from which letter on, which page of the PDF, and what is printed there. */
  pages: { at: number; count: number; page: string | null }[]
}

export interface AskedPassages {
  searched: number
  /** The authors the question names, as the library writes them. */
  named: string[]
  /** All that is to be read, what belongs together one behind the other. */
  passages: AskedPassage[]
  /** To be read beside them: what only shares words with the question. */
  worded: AskedPassage[]
}

/** What is nearest to a question, the nearest first, each with the sentences to show of it. */
export interface NearestPassages {
  searched: number
  passages: (AskedPassage & { from: number; to: number })[]
}

export interface PassageSearchDeps {
  dir: string
  embedder: Embedder
  /** What can be searched now. */
  indexed: () => { file: ZoteroFile; sign: string }[]
  copy: () => ZoteroCopy
  corrections: (file: string) => readonly PageCorrection[]
  /** Runs one question in a thread; `stop` ends it. */
  thread: {
    run(job: SearchPassages): Promise<SearchPassagesAnswer>
    ask(job: AskPassages): Promise<AskPassagesAnswer>
    stop(): void
  }
}

export interface PassageSearch {
  /**
   * The works that fit the words, whose paragraphs are apart by an empty line. What stands around
   * them (`around`, or nothing) counts for half. One that has the same words comes first. Those
   * cited there (`cited`: their keys) are listed too, but take no place from the others.
   */
  find(
    asked: { words: string; around: string; cited: readonly string[] },
    entries: readonly BibEntry[],
  ): Promise<FoundWorks>
  /** The passages that may answer a question. `wordings`: as it was asked first, then others. */
  ask(wordings: readonly string[], entries: readonly BibEntry[]): Promise<AskedPassages>
  /** The nearest passages to a question as it was asked, for the writer to read. */
  nearest(question: string, entries: readonly BibEntry[]): Promise<NearestPassages>
  stop(): void
}

/** So many works are listed: more are not looked through while writing. */
const WORKS = 8
/** A sentence of fewer words is searched for only as a part of its paragraph. */
const SENTENCE = 6
/** More sentences than these are not searched for one by one. */
const SENTENCES = 60

/**
 * How deep a question is looked for. Of 43 whose answer is in a real library, 42 have it among what
 * is found so, and 38 among the three nearest passages of eight works.
 */
const DEPTH: Depth = { works: 6, each: 10, anywhere: 12 }
/**
 * So many passages with the most words of a wording are read too. The vectors pass over a side
 * remark in a text about something else.
 */
const WORDED = 5
/**
 * So many passages are shown to the writer. Of 52 questions whose answer is in a real library, 41
 * have it in the sentences that are shown of these (44 in the passages), and 29 in the first three.
 */
const NEAR = 8

function put<T>(lists: Map<string, T[]>, name: string, one: T): void {
  const list = lists.get(name)
  if (list) list.push(one)
  else lists.set(name, [one])
}

/** The page a letter of a passage stands on. */
export const pageAt = <T extends { at: number }>(pages: readonly T[], letter: number): T =>
  pages.findLast(({ at }) => at <= letter) ?? pages[0]!

const printed = (page: MarkPage): string | null => (page.state === 'unknown' ? null : page.page)

export function createPassageSearch(deps: PassageSearchDeps): PassageSearch {
  /** The files that can be searched, each with its work, and the works by their names there. */
  function library(files: { file: ZoteroFile; sign: string }[], entries: readonly BibEntry[]) {
    const copy = deps.copy()
    const same = sameWorks(copy.works.values())
    const { keys } = matchWorks([...copy.works.values()], entries)
    const byName = new Map<string, ZoteroWork[]>()
    for (const work of copy.works.values()) put(byName, same.get(work.key)!, work)
    return {
      same,
      keys,
      copiesOf: (name: string): ZoteroWork[] => byName.get(name) ?? [],
      /** Of two of the same, the one the project's literature has. */
      workOf(name: string) {
        const copies = byName.get(name) ?? []
        const work = copies.find(({ key }) => keys.has(key)) ?? copies[0]
        if (!work) return null
        const { key: item, title, names, year } = work
        return { item, key: keys.get(item) ?? null, title, names, year }
      },
      files: files.map(({ file, sign }) => ({
        key: file.key,
        sign,
        work: same.get(file.work!) ?? file.key,
        range: readRange(copy.works.get(file.work!)?.pages ?? null),
        corrections: deps.corrections(file.key),
      })),
    }
  }

  /**
   * The sentences of each passage that are nearest to one of the vectors, all in one go. What is
   * the same as the text that was asked for is what is shown of it. `more`: how much nearer a
   * sentence is for what stands in it.
   */
  async function nearestIn(
    places: readonly FoundPlace[],
    vectors: readonly Float32Array[],
    more: (sentence: string) => number = () => 0,
  ): Promise<Map<FoundPlace, Span>> {
    const parts = places.flatMap(({ text, sentences }) =>
      sentences.map(({ from, to }) => text.slice(from, to)),
    )
    const near = await deps.embedder.embed(parts, { ahead: true })
    const shown = new Map<FoundPlace, Span>()
    let start = 0
    for (const place of places) {
      const own = place.sentences.map((_, i) => {
        const sentence = near.subarray((start + i) * DIMENSIONS, (start + i + 1) * DIMENSIONS)
        const nearest = Math.max(...vectors.map((vector) => likeness(vector, sentence)))
        return nearest + more(parts[start + i]!)
      })
      const [first, last] = nearestSentences(parts.slice(start, start + own.length), own)
      shown.set(place, {
        from: place.same?.from ?? place.sentences[first]!.from,
        to: place.same?.to ?? place.sentences[last]!.to,
      })
      start += own.length
    }
    return shown
  }

  /** The passages for a question by its wordings, or null when there is nothing to search. */
  async function asked(
    wordings: readonly string[],
    byWords: readonly string[],
    entries: readonly BibEntry[],
  ) {
    const files = deps.indexed()
    if (files.length === 0 || wordings.length === 0) return null
    const lib = library(files, entries)
    const authors = lib.files.flatMap(({ work }) => lib.workOf(work)?.names ?? [])
    const named = authorsIn(wordings[0]!, authors)
    const embedded = await deps.embedder.embed(wordings, { ahead: true })
    const vectors = wordings.map((_, i) => embedded.slice(i * DIMENSIONS, (i + 1) * DIMENSIONS))
    const answer = await deps.thread.ask({
      dir: deps.dir,
      files: lib.files,
      queries: wordings.map((words, i) => ({
        vector: vectors[i]!,
        words: [words, ...named].join(' '),
      })),
      byWords: { wordings: [...byWords], each: WORDED },
      depth: DEPTH,
    })
    const passageOf = (place: AskedPlace): AskedPassage[] => {
      const work = lib.workOf(place.work)
      if (!work) return []
      const { file, text, score, before, after } = place
      const pages = place.pages.map(({ page, ...at }) => ({ ...at, page: printed(page) }))
      return [{ ...work, file, text, before, after, score, pages }]
    }
    return { ...answer, named, vectors, passageOf }
  }

  return {
    async ask(wordings, entries) {
      const all = [...new Set(wordings.map((one) => one.trim()).filter(Boolean))]
      // As books would have it, in each language; one that was typed can have slips.
      const found = await asked(all, all.length > 1 ? all.slice(1) : all, entries)
      if (!found) return { searched: 0, named: [], passages: [], worded: [] }
      return {
        searched: found.count,
        named: found.named,
        passages: inReadingOrder(found.places).flatMap(found.passageOf),
        worded: found.worded.flatMap(found.passageOf),
      }
    },
    async nearest(question, entries) {
      const words = question.trim()
      const found = await asked(words ? [words] : [], [], entries)
      if (!found) return { searched: 0, passages: [] }
      const places = found.places.slice(0, NEAR)
      const kind = askedFor(words)
      const shown = await nearestIn(places, found.vectors, (one) => nearerBy(kind, one))
      return {
        searched: found.count,
        passages: places.flatMap((place) =>
          found.passageOf(place).map((passage) => ({ ...passage, ...shown.get(place)! })),
        ),
      }
    },
    async find({ words, around, cited }, entries) {
      const copy = deps.copy()
      const files = deps.indexed()
      if (files.length === 0 || words.trim() === '') return { searched: 0, works: [] }
      const lib = library(files, entries)

      const pieces = piecesOf(words)
      const context = piecesOf(around)
      const all = words
        .split('\n\n')
        .flatMap((part) => sentencesOf(part).map(({ from, to }) => part.slice(from, to)))
        .filter((sentence) => wordCount(sentence) >= SENTENCE)
      // Of pages of text the nearest paragraph says as much as the nearest sentence.
      // A few words with what stands around them are weighed as one.
      const single = around === '' && all.length <= SENTENCES ? all : []
      const vectors = await deps.embedder.embed([...pieces, ...context, ...single], {
        ahead: true,
      })
      // Near to a longer text is what is near to its paragraphs on average.
      const paragraph = new Float32Array(DIMENSIONS)
      const add = (first: number, count: number, weight: number): void => {
        for (let i = 0; i < count * DIMENSIONS; i += 1)
          paragraph[i % DIMENSIONS]! += (vectors[first * DIMENSIONS + i]! * weight) / count
      }
      add(0, pieces.length, context.length > 0 ? 0.5 : 1)
      add(pieces.length, context.length, 0.5)
      const { count, works } = await deps.thread.run({
        dir: deps.dir,
        files: lib.files,
        query: {
          paragraph,
          sentences:
            single.length > 0
              ? vectors.slice((pieces.length + context.length) * DIMENSIONS)
              : around === ''
                ? vectors.slice(0, pieces.length * DIMENSIONS)
                : new Float32Array(0),
          words,
        },
        cited: [...lib.same].flatMap(([key, name]) =>
          cited.includes(lib.keys.get(key) ?? '') ? [name] : [],
        ),
        most: WORKS,
      })

      const shown = await nearestIn(
        works.flatMap((work) => work.places),
        [paragraph],
      )
      const marks = new Map<string, string[]>()
      for (const mark of copy.marks.values())
        if (mark.text !== '') put(marks, copy.files.get(mark.file)?.work ?? '', mark.text)
      return {
        searched: count,
        works: works.flatMap(({ work: name, places }) => {
          const work = lib.workOf(name)
          if (!work) return []
          const marked = lib.copiesOf(name).flatMap(({ key }) => marks.get(key) ?? [])
          return [
            {
              ...work,
              marks: marked.length,
              places: places.map((place) => {
                const { from, to } = shown.get(place)!
                const { count: sheet, page } = pageAt(place.pages, from)
                return {
                  file: place.file,
                  count: sheet,
                  page: printed(page),
                  text: place.text,
                  from,
                  to,
                  same: place.same !== null,
                  marked: isMarked(place.text.slice(from, to), marked)
                    ? ('here' as const)
                    : isMarked(place.text, marked)
                      ? ('beside' as const)
                      : null,
                }
              }),
            },
          ]
        }),
      }
    },
    stop: () => deps.thread.stop(),
  }
}

/**
 * A question takes well under a second; the first one also reads the index. The thread is kept for
 * some minutes, since a writer who asks once asks again, and then gives its memory back.
 */
const LIMITS = { limitMs: 60_000, startMs: 120_000, idleMs: 5 * 60_000 }

/** Runs the questions in a thread. `workerFile` is the built `passageSearchWorker.js`. */
export function passageThread(workerFile: string): PassageSearchDeps['thread'] {
  const runner = limitedRunner<ThreadJob, SearchPassagesAnswer | AskPassagesAnswer>(
    (onAnswer, onFail) => {
      const worker = new Worker(workerFile)
      let stopped = false
      worker.unref()
      worker.on('message', (answer: SearchPassagesAnswer | AskPassagesAnswer) => {
        if (!stopped) onAnswer(answer)
      })
      worker.on('error', (cause) => {
        if (!stopped) onFail(cause)
      })
      return {
        post: (job) => worker.postMessage(job),
        stop: () => {
          stopped = true
          void worker.terminate()
        },
      }
    },
    {
      after(ms, run) {
        const timer = setTimeout(run, ms)
        timer.unref()
        return () => clearTimeout(timer)
      },
    },
    LIMITS,
  )
  async function done(job: ThreadJob): Promise<SearchPassagesAnswer | AskPassagesAnswer> {
    const answer = await runner.run(job)
    if (answer === SLOW || answer === SUPERSEDED) throw new Error('the search took too long')
    return answer
  }
  return {
    run: async (job) => (await done({ kind: 'run', job })) as SearchPassagesAnswer,
    ask: async (job) => (await done({ kind: 'ask', job })) as AskPassagesAnswer,
    stop: () => runner.stop(),
  }
}
