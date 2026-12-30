import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chanceOf, fileVectors, rankPassages, rankWorks } from '@core/passages/rank'
import type { FileVectors } from '@core/passages/rank'
import { sentencesOf, wordCount } from '@core/passages/sentences'
import type { Span } from '@core/passages/sentences'
import { DIMENSIONS, readIndexed, splitParts } from '@core/passages/store'
import { rowsIn, sameWords, SHORTEST_ROW } from '@core/passages/verbatim'
import { byWords, readWords } from '@core/passages/words'
import { pagesOfHalves } from '@core/zotero/pages'
import type {
  AskPassages,
  AskPassagesAnswer,
  AskedPlace,
  FoundPlace,
  SearchedFiles,
  SearchPassages,
  SearchPassagesAnswer,
} from './passageSearch'

/** So many passages are looked at for the same words, and so many works with them come first. */
const LIKELY = 40
const FIRST = 4
/** So many works that are cited already are listed beside the others. */
const CITED = 4

/** So many letters of the passages beside one are given with it. */
const BESIDE = 700

interface Same extends Span {
  file: number
  passage: number
  words: number
}

/** A stretch of a passage; a short one with the rest of its sentences. */
const WHOLE = 60
function wholeOf(text: string, { from, to }: Span): Span {
  const sentences = sentencesOf(text).filter((one) => one.from < to && one.to > from)
  const whole = { from: sentences[0]?.from ?? from, to: sentences.at(-1)?.to ?? to }
  return wordCount(text.slice(whole.from, whole.to)) <= WHOLE ? whole : { from, to }
}

async function load(path: string): Promise<FileVectors | null> {
  const bytes = await readFile(path).catch(() => null)
  const parts = bytes && splitParts(bytes)
  const words = parts && readWords(parts.words)
  if (!words || words.lengths.length !== parts.vectors.length / DIMENSIONS) return null
  return fileVectors(parts.vectors, words)
}

/**
 * Searches the passages of an index. It holds the vectors and the words of all its PDFs, about
 * 150 MB for a library of three hundred, and reads only those that are new.
 */
export function createLookup(): {
  run(job: SearchPassages): Promise<SearchPassagesAnswer>
  ask(job: AskPassages): Promise<AskPassagesAnswer>
} {
  const held = new Map<string, { sign: string; file: FileVectors }>()
  let chance: { sign: string; of: Map<string, number> } | null = null

  /** The files as they are now, and the works they belong to. */
  async function open(job: SearchedFiles) {
    const wanted = new Set(job.files.map(({ key }) => key))
    for (const key of held.keys()) if (!wanted.has(key)) held.delete(key)
    for (const { key, sign } of job.files) {
      if (held.get(key)?.sign === sign) continue
      held.delete(key)
      const file = await load(join(job.dir, `${key}.passages`))
      if (file) held.set(key, { sign, file })
    }
    const there = job.files.filter(({ key }) => held.has(key))
    const files = there.map(({ key }) => held.get(key)!.file)
    const works = new Map<string, number[]>()
    for (const [i, { work }] of there.entries()) {
      const own = works.get(work)
      if (own) own.push(i)
      else works.set(work, [i])
    }
    const sign = there.map((one) => `${one.key} ${one.sign} ${one.work}`).join('\n')
    if (chance?.sign !== sign) chance = { sign, of: chanceOf(files, works) }
    const texts = new Map<string, ReturnType<typeof readIndexed>>()
    const textOf = async (key: string): Promise<ReturnType<typeof readIndexed>> => {
      let text = texts.get(key)
      if (text === undefined) {
        const bytes = await readFile(join(job.dir, `${key}.passages`)).catch(() => null)
        const parts = bytes && splitParts(bytes)
        text = parts ? readIndexed(gunzipSync(parts.texts).toString('utf8')) : null
        texts.set(key, text)
      }
      return text
    }
    /** A passage with its sentences and pages; null when its file is gone. */
    const placeOf = async (file: number, passage: number): Promise<FoundPlace | null> => {
      const { key, range, corrections } = there[file]!
      const text = await textOf(key)
      const at = text?.passages[passage]
      if (!text || !at) return null
      const turns: [number, number][] = [[0, at.from], ...at.turns]
      const pages = pagesOfHalves(
        turns.map(([, half]) => half),
        text.labels,
        { survey: text.survey, range, corrections },
      )
      return {
        file: key,
        text: at.text,
        sentences: sentencesOf(at.text),
        same: null,
        pages: turns.map(([start, half]) => ({
          at: start,
          count: (half >> 1) + 1,
          page: pages.get(half)!,
        })),
      }
    }
    return { there, files, works, chance: chance.of, textOf, placeOf }
  }

  async function ask(job: AskPassages): Promise<AskPassagesAnswer> {
    const { there, files, works, chance, textOf, placeOf } = await open(job)
    const askedAt = async (file: number, passage: number, score: number): Promise<AskedPlace[]> => {
      const place = await placeOf(file, passage)
      if (!place) return []
      const all = (await textOf(place.file))?.passages
      const before = all?.[passage - 1]?.text.slice(-BESIDE) ?? ''
      const after = all?.[passage + 1]?.text.slice(0, BESIDE) ?? ''
      return [{ ...place, work: there[file]!.work, passage, score, before, after }]
    }
    const places: AskedPlace[] = []
    const near = rankPassages(files, works, chance, job.queries, job.depth)
    for (const { file, passage, score } of near)
      places.push(...(await askedAt(file, passage, score)))
    const taken = new Set(near.map(({ file, passage }) => `${file} ${passage}`))
    const worded: AskedPlace[] = []
    const words = files.map((file) => file.words)
    for (const wording of job.byWords.wordings)
      for (const { file, passage } of byWords(words, wording, job.byWords.each)) {
        const name = `${file} ${passage}`
        if (taken.has(name)) continue
        taken.add(name)
        // It is not near, or it would be there already.
        worded.push(...(await askedAt(file, passage, 0)))
      }
    return { count: works.size, places, worded }
  }

  async function run(job: SearchPassages): Promise<SearchPassagesAnswer> {
    const { there, files, works, chance, textOf, placeOf } = await open(job)
    // The passages that may have words of the text just so, and those that do.
    const rows = rowsIn(
      files.map((file) => file.words),
      job.query.words,
    )
    const likely = rows
      .flatMap((own, file) =>
        [...own].flatMap((row, passage) => (row >= SHORTEST_ROW ? [{ file, passage, row }] : [])),
      )
      .sort((a, b) => b.row - a.row)
      .slice(0, LIKELY)
    const same = new Map<string, Same>()
    for (const { file, passage } of likely) {
      const { key, work } = there[file]!
      const text = (await textOf(key))?.passages[passage]?.text
      const words = text === undefined ? null : sameWords(job.query.words, text)
      if (words && words.words > (same.get(work)?.words ?? 0))
        same.set(work, { file, passage, ...words })
    }

    const ranked = rankWorks(files, works, chance, job.query, works.size)
    const first = [...same.entries()]
      .sort(([, a], [, b]) => b.words - a.words)
      .slice(0, FIRST)
      .map(([work]) => work)
    let left = job.most
    const chosen = [
      ...first.flatMap((name) => ranked.filter(({ work }) => work === name)),
      ...ranked.filter(({ work }) => !first.includes(work)),
    ]
      // Down to the last that is not cited; so many cited ones are more than enough.
      .filter(({ work }, i) => {
        if (left === 0 || i >= job.most + CITED) return false
        if (!job.cited.includes(work)) left -= 1
        return true
      })

    const found: SearchPassagesAnswer['works'] = []
    for (const { work, places: near } of chosen) {
      const own: FoundPlace[] = []
      const as = first.includes(work) ? same.get(work) : undefined
      const places = as
        ? [
            as,
            ...near.filter(({ file, passage }) => file !== as.file || passage !== as.passage),
          ].slice(0, near.length)
        : near
      for (const { file, passage } of places) {
        const place = await placeOf(file, passage)
        if (!place) continue
        const isSame = as?.file === file && as.passage === passage
        own.push({ ...place, same: isSame ? wholeOf(place.text, as) : null })
      }
      if (own.length > 0) found.push({ work, places: own })
    }
    return { count: works.size, works: found }
  }

  return { run, ask }
}
