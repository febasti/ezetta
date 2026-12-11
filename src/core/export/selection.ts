import { scanFootnotes } from '../typst/footnotes'
import { parseTypst } from '../typst/parser'
import { isPart, numberTargets, referenceText, scanTargets } from '../typst/targets'
import type { NumberedTarget, Supplements } from '../typst/targets'
import type { HeadingNumbering } from './numbering'
import { escapeContent } from './preprocess'
import type { OptionValues } from './template'
import { TITLE_PLACE } from './template'

/**
 * An export of a selection: only the chosen sheets are printed, but every number in them is the one
 * the whole document gives it (chapter 3 stays 3, figure 3.2 stays 3.2, the footnotes count on).
 * The sheets left out are not printed; in their place the counters are moved on by what they hold
 * (`skipCall`). A reference to something in a left-out sheet prints what it would
 * say ("Abschnitt 2.1"), as text without a link. Page numbers start at 1.
 */
export interface ExportSelection {
  /** The sheets to print. Their order is the export's, whatever the order here. */
  sheets: readonly string[]
  /** With the title page, the texts of the Titelei, the contents and the lists; without, none of them. */
  titelei: boolean
}

/** The options of every template that print the front matter: off for a selection without it. */
export const FRONT_MATTER_OPTIONS = [
  'title_place',
  'contents',
  'list_of_figures',
  'list_of_tables',
  'list_of_listings',
] as const

/** The template's options as a selection prints them: without the front matter unless it is asked for. */
export function selectionOptions(
  options: OptionValues,
  selection: ExportSelection | undefined,
): OptionValues {
  if (!selection || selection.titelei) return options
  const out = { ...options }
  // The title is neither on a page of its own nor above the text; the lists are off.
  for (const key of FRONT_MATTER_OPTIONS)
    if (key in out) out[key] = key === TITLE_PLACE ? 'none' : false
  return out
}

/** What the sheets left out before a printed one would have counted. */
export interface Skipped {
  /** The level of each heading, in order. */
  headings: number[]
  figures: number
  tables: number
  equations: number
  listings: number
  footnotes: number
}

export const NOTHING_SKIPPED: Skipped = {
  headings: [],
  figures: 0,
  tables: 0,
  equations: 0,
  listings: 0,
  footnotes: 0,
}

/**
 * What a left-out sheet counts: its numbered things as the app numbers them (`scanTargets`), and
 * its footnotes as the export prints them (`prepared`, the preprocessed copy, where comments may
 * have become notes).
 */
export function skippedBy(text: string, prepared: string, before: Skipped): Skipped {
  const out: Skipped = { ...before, headings: [...before.headings] }
  for (const target of scanTargets(parseTypst(text), text)) {
    if (target.kind === 'sec') out.headings.push(Math.max(1, target.level))
    else if (target.kind === 'fig') out.figures += isPart(target) ? 0 : 1
    else if (target.kind === 'tbl') out.tables += 1
    else if (target.kind === 'eq') out.equations += 1
    else out.listings += 1
  }
  out.footnotes += scanFootnotes(parseTypst(prepared), prepared).notes.length
  return out
}

export const isNothing = (skipped: Skipped): boolean =>
  skipped.headings.length === 0 &&
  skipped.figures === 0 &&
  skipped.tables === 0 &&
  skipped.equations === 0 &&
  skipped.listings === 0 &&
  skipped.footnotes === 0

/**
 * The line before a printed sheet that moves the counters on by what was left out: the headings
 * step by their levels, in order; the figures, tables, listings and block formulas by their own
 * counters; the footnotes by Typst's counter and by that of the notes in the margin
 * (`marginalia.typ`). Plain Typst, so it works in the app's templates and in any other.
 */
export function skipCall(skipped: Skipped): string {
  const by = (counter: string, n: number): string[] =>
    n > 0 ? [`counter(${counter}).update(n => n + ${n})`] : []
  const steps = [
    ...skipped.headings.map((level) => `counter(heading).step(level: ${level})`),
    ...by('figure.where(kind: image)', skipped.figures),
    ...by('figure.where(kind: table)', skipped.tables),
    ...by('figure.where(kind: raw)', skipped.listings),
    ...by('math.equation', skipped.equations),
    ...by('footnote', skipped.footnotes),
    ...by('"marginalia-note"', skipped.footnotes),
  ]
  return `#{ ${steps.join('; ')} }`
}

/**
 * What a reference to something in a left-out sheet prints: the words and the number the whole
 * document gives it, as text (there is nothing to link to). Null for a label that is not in a
 * left-out sheet, which is left to the rest of the preprocessing.
 */
export function referencesElsewhere(
  sheets: readonly { path: string; text: string }[],
  chosen: ReadonlySet<string>,
  numbering: HeadingNumbering,
  supplements: Supplements,
): (label: string, supplement: string | null) => string | null {
  const numbered = numberTargets(
    sheets.map((sheet) => ({
      path: sheet.path,
      inExport: true,
      targets: scanTargets(parseTypst(sheet.text), sheet.text, {}, Infinity),
    })),
    numbering,
  )
  const away = new Map<string, NumberedTarget>()
  for (const target of numbered)
    if (target.label && !chosen.has(target.path)) away.set(target.label, target)
  return (label, supplement) => {
    const target = away.get(label)
    if (!target) return null
    const given = supplement !== null && supplement.trim() !== '' ? supplement : null
    // A heading's own words replace all of it, as in a link to a heading; any other target keeps
    // its number after them, as Typst prints `@fig-a[Bild]`.
    if (given !== null && target.kind === 'sec') return escapeContent(given)
    return escapeContent(
      referenceText(
        target,
        given !== null ? { ...supplements, [target.kind]: given } : supplements,
      ),
    )
  }
}
