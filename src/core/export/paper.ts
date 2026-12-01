/**
 * The papers a document can be set on: the named ones, and what a paper of its own size may measure.
 * No other module of the export is needed here, so the style check and the project file can use it.
 */

/** The named papers in centimetres, upright. */
export const PAPERS: Readonly<Record<string, readonly [number, number]>> = {
  a3: [29.7, 42],
  a4: [21, 29.7],
  a5: [14.8, 21],
  b5: [17.6, 25],
  'us-letter': [21.59, 27.94],
  'us-legal': [21.59, 35.56],
}

const UNIT_CM: Readonly<Record<string, number>> = { cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72 }

/**
 * The width or the height of a paper of its own as the profile and a style keep it: an absolute
 * length from 5 cm to 1.2 m (`12.5cm`, `210mm`, `8.5in`), a comma read as a decimal point; null for
 * anything else.
 */
export function checkPageSize(text: string): string | null {
  const value = text.trim().replace(',', '.').replace(/\s+/g, '')
  const match = /^(\d+(?:\.\d+)?|\.\d+)(mm|cm|in|pt)$/.exec(value)
  if (!match) return null
  const cm = Number(match[1]) * UNIT_CM[match[2]!]!
  return cm >= 5 && cm <= 120 ? value : null
}
