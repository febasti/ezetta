import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chanceOf, fileVectors, rankWorks } from '@core/passages/rank'
import type { FileVectors } from '@core/passages/rank'
import { sentencesOf } from '@core/passages/sentences'
import { DIMENSIONS, readIndexed, splitParts } from '@core/passages/store'
import { readWords } from '@core/passages/words'
import { pagesOfHalves } from '@core/zotero/pages'
import type { FoundPlace, SearchPassages, SearchPassagesAnswer } from './passageSearch'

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
export function createLookup(): (job: SearchPassages) => Promise<SearchPassagesAnswer> {
  const held = new Map<string, { sign: string; file: FileVectors }>()
  let chance: { sign: string; of: Map<string, number> } | null = null

  return async (job) => {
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
    const count = works.size
    for (const work of job.without) works.delete(work)
    const ranked = rankWorks(files, works, chance.of, job.query, job.most)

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
    const found: SearchPassagesAnswer['works'] = []
    for (const { work, places } of ranked) {
      const own: FoundPlace[] = []
      for (const { file, passage } of places) {
        const { key, range, corrections } = there[file]!
        const text = await textOf(key)
        const at = text?.passages[passage]
        if (!text || !at) continue
        const turns: [number, number][] = [[0, at.from], ...at.turns]
        const pages = pagesOfHalves(
          turns.map(([, half]) => half),
          text.labels,
          { survey: text.survey, range, corrections },
        )
        own.push({
          file: key,
          text: at.text,
          sentences: sentencesOf(at.text),
          pages: turns.map(([start, half]) => ({
            at: start,
            count: (half >> 1) + 1,
            page: pages.get(half)!,
          })),
        })
      }
      if (own.length > 0) found.push({ work, places: own })
    }
    return { count, works: found }
  }
}
