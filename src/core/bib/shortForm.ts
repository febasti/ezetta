import type { CslItem } from './csl'

/**
 * The short form a work is cited by ("Hdt.", "Arist. EN", "KrV"). A citation of a work that has
 * one is a passage, which the app writes itself (`core/cite/passage.ts`).
 */

/** CSL's variable for the label a work is cited by. */
export const SHORT_FORM = 'citation-label'

/** The line an export of Zotero's leaves in a work's note, when it does not know the variable. */
const NOTE_LINE = /^[ \t]*citation[ -]label[ \t]*:[ \t]*(.+?)[ \t]*$/im

/** Where the place goes in a short form: "* (LUT)" prints "Joh 3,16 (LUT)". */
export const PLACE_MARK = '*'

/** The short form of a work; null for a work that has none. */
export function shortFormOf(item: CslItem | undefined): string | null {
  if (!item) return null
  const own = item[SHORT_FORM]
  const named = typeof own === 'string' || typeof own === 'number' ? String(own).trim() : ''
  const note = item['note']
  const noted = typeof note === 'string' ? (NOTE_LINE.exec(note)?.[1] ?? '') : ''
  // A label that is the work's own key is the key (some exports write it so), and no short form.
  const form = named !== '' && named !== item.id ? named : noted
  return form === '' || form === item.id ? null : form
}

const filled = (value: CslItem[string]): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && String(value).trim() !== ''

/**
 * True for a work whose entry names an edition: an editor, a translator or a publisher, or the
 * archive that keeps it, which is to a record what an edition is to a text. Only then is a work
 * with a short form listed.
 */
export const namesEdition = (item: CslItem | undefined): boolean =>
  item !== undefined &&
  ['editor', 'translator', 'publisher', 'archive'].some((name) => filled(item[name]))
