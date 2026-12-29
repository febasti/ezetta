/**
 * How far an export through Pandoc is (an import's steps are in `core/import/progress.ts`). Pandoc does not say it, so the way is made of what the app
 * knows: how long each step is likely to take, how many of its formulas and pictures are done, and,
 * while Pandoc writes the file, the time that has gone by.
 */

import type { PandocFormat } from './program'

/** What there is to do, as far as it is known once the document is read. */
export interface Work {
  format: PandocFormat
  /** The length of the text, in characters. */
  characters: number
  formulas: number
  /** Pictures the compiler has to draw first. */
  drawn: number
  /** The size of the pictures Pandoc puts into the file, in bytes. */
  pictures: number
}

export const STEPS = ['formulas', 'pictures', 'file'] as const
export type Step = (typeof STEPS)[number]

/** A call of Pandoc that has next to nothing to do; its start is most of it. */
const START_MS = 400
const DRAWN_MS = 150
/** Measured with a text of 95,000 words and with 130 MB of photos, on a fast computer. */
const MS_PER_MILLION: Readonly<Record<PandocFormat, number>> = {
  docx: 1500,
  latex: 1500,
  markdown: 1200,
  html: 3000,
  epub: 4000,
}
const MS_PER_MEGABYTE: Readonly<Record<PandocFormat, number>> = {
  docx: 60,
  latex: 0,
  markdown: 0,
  html: 0,
  epub: 70,
}

/** How long each step takes on a fast computer, in milliseconds. */
export function expected(work: Work): Record<Step, number> {
  return {
    formulas: work.formulas === 0 ? 0 : START_MS + work.formulas * 2,
    pictures: work.drawn * DRAWN_MS,
    file:
      START_MS +
      (work.characters / 1e6) * MS_PER_MILLION[work.format] +
      (work.pictures / 1e6) * MS_PER_MEGABYTE[work.format],
  }
}

/** What the steps leave of the bar for the time before the first and after the last. */
const BEFORE = 0.03
const AFTER = 0.97

/**
 * How far the whole is, between 0 and 1, when `part` of a step is done. The steps are done in the
 * order `ms` has them.
 */
export function shareOf<S extends string>(
  ms: Readonly<Record<S, number>>,
  step: S,
  part: number,
): number {
  const steps = Object.keys(ms) as S[]
  const all = steps.reduce((sum, name) => sum + ms[name], 0)
  const before = steps.slice(0, steps.indexOf(step)).reduce((sum, name) => sum + ms[name], 0)
  const done = all === 0 ? 1 : (before + ms[step] * Math.max(0, Math.min(1, part))) / all
  return BEFORE + (AFTER - BEFORE) * done
}

/**
 * How much of a step is done after `elapsed` milliseconds of the `likely` ones. It goes on evenly
 * to the middle and slower and slower from there: three quarters after the likely time, nine tenths
 * after two and a half times as long. So it still moves on a computer that is much slower, and
 * never says it is done before it is.
 */
export function partAfter(elapsed: number, likely: number): number {
  const gone = elapsed / Math.max(1, likely)
  return gone <= 0.5 ? gone : 1 - 0.25 / gone
}
