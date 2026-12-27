import { Worker } from 'node:worker_threads'
import { likeness, DIMENSIONS } from '@core/passages/store'
import { nearestSentences } from '@core/passages/rank'
import type { Query } from '@core/passages/rank'
import { piecesOf, sentencesOf, wordCount } from '@core/passages/sentences'
import type { Span } from '@core/passages/sentences'
import { isMarked, sameWorks } from '@core/passages/works'
import type { BibEntry } from '@core/bib/bibtex'
import type { Embedder } from '@core/ports'
import { SLOW, SUPERSEDED } from '@core/search/job'
import { limitedRunner } from '@core/search/limited'
import type { ZoteroCopy } from '@core/zotero/copy'
import { matchWorks } from '@core/zotero/match'
import type { ZoteroFile, ZoteroWork } from '@core/zotero/model'
import { readRange } from '@core/zotero/pages'
import type { MarkPage, PageCorrection, PageRange } from '@core/zotero/pages'
import type { FoundWorks } from '@shared/passages'

/** What the thread is asked. */
export interface SearchPassages {
  dir: string
  files: {
    key: string
    sign: string
    work: string
    /** What the printed pages of the file are known by. */
    range: PageRange | null
    corrections: readonly PageCorrection[]
  }[]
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

export interface PassageSearchDeps {
  dir: string
  embedder: Embedder
  /** What can be searched now. */
  indexed: () => { file: ZoteroFile; sign: string }[]
  copy: () => ZoteroCopy
  corrections: (file: string) => readonly PageCorrection[]
  /** Runs one question in a thread; `stop` ends it. */
  thread: { run(job: SearchPassages): Promise<SearchPassagesAnswer>; stop(): void }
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
  stop(): void
}

/** So many works are listed: more are not looked through while writing. */
const WORKS = 8
/** A sentence of fewer words is searched for only as a part of its paragraph. */
const SENTENCE = 6
/** More sentences than these are not searched for one by one. */
const SENTENCES = 60

function put<T>(lists: Map<string, T[]>, name: string, one: T): void {
  const list = lists.get(name)
  if (list) list.push(one)
  else lists.set(name, [one])
}

export function createPassageSearch(deps: PassageSearchDeps): PassageSearch {
  return {
    async find({ words, around, cited }, entries) {
      const copy = deps.copy()
      const files = deps.indexed()
      if (files.length === 0 || words.trim() === '') return { searched: 0, works: [] }
      const same = sameWorks(copy.works.values())
      const { keys } = matchWorks([...copy.works.values()], entries)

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
        files: files.map(({ file, sign }) => ({
          key: file.key,
          sign,
          work: same.get(file.work!) ?? file.key,
          range: readRange(copy.works.get(file.work!)?.pages ?? null),
          corrections: deps.corrections(file.key),
        })),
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
        cited: [...same].flatMap(([key, name]) =>
          cited.includes(keys.get(key) ?? '') ? [name] : [],
        ),
        most: WORKS,
      })

      // The sentences of what was found that say it, all in one go.
      const places = works.flatMap((work) => work.places)
      const parts = places.flatMap(({ text, sentences }) =>
        sentences.map(({ from, to }) => text.slice(from, to)),
      )
      const near = await deps.embedder.embed(parts, { ahead: true })
      const shown = new Map<FoundPlace, Span>()
      let start = 0
      for (const place of places) {
        const own = place.sentences.map((_, i) =>
          likeness(
            paragraph,
            near.subarray((start + i) * DIMENSIONS, (start + i + 1) * DIMENSIONS),
          ),
        )
        const [first, last] = nearestSentences(parts.slice(start, start + own.length), own)
        shown.set(place, {
          from: place.same?.from ?? place.sentences[first]!.from,
          to: place.same?.to ?? place.sentences[last]!.to,
        })
        start += own.length
      }

      const byName = new Map<string, ZoteroWork[]>()
      for (const work of copy.works.values()) put(byName, same.get(work.key)!, work)
      const marks = new Map<string, string[]>()
      for (const mark of copy.marks.values())
        if (mark.text !== '') put(marks, copy.files.get(mark.file)?.work ?? '', mark.text)
      return {
        searched: count,
        works: works.flatMap(({ work: name, places }) => {
          const copies = byName.get(name) ?? []
          // Of two of the same, the one the project's literature has.
          const work = copies.find(({ key }) => keys.has(key)) ?? copies[0]
          if (!work) return []
          const marked = copies.flatMap(({ key }) => marks.get(key) ?? [])
          return [
            {
              item: work.key,
              key: keys.get(work.key) ?? null,
              title: work.title,
              names: work.names,
              year: work.year,
              marks: marked.length,
              places: places.map((place) => {
                const { from, to } = shown.get(place)!
                const page = place.pages.findLast(({ at }) => at <= from) ?? place.pages[0]!
                return {
                  file: place.file,
                  count: page.count,
                  page: page.page.state === 'unknown' ? null : page.page.page,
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
  const runner = limitedRunner<SearchPassages, SearchPassagesAnswer>(
    (onAnswer, onFail) => {
      const worker = new Worker(workerFile)
      let stopped = false
      worker.unref()
      worker.on('message', (answer: SearchPassagesAnswer) => {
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
  return {
    async run(job) {
      const answer = await runner.run(job)
      if (answer === SLOW || answer === SUPERSEDED) throw new Error('the search took too long')
      return answer
    },
    stop: () => runner.stop(),
  }
}
