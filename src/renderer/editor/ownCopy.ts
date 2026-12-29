import type { Quotation } from '@core/excerpts/quote'

/**
 * The text the app last put on the clipboard. What was copied in the app is markup already and is
 * pasted as it is; text from another program is escaped, so that it prints as it stands. The
 * clipboard does not say where its text is from, so the app knows its own again by the words.
 *
 * A quotation copied from an excerpt is plain text there, for other programs, and is known here
 * with its work and place, so that it comes into a sheet with its citation. Of passages that are cut,
 * or copied with the text around them, the source is kept, so that they are passages again in
 * another sheet of the writer's.
 */

let last: { text: string; quotation: Quotation | null; source: string | null } | null = null

const lines = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
const isLast = (text: string): boolean => last !== null && lines(text) === lines(last.text)

/** Call with what a copy or a cut puts on the clipboard. */
export function rememberCopy(
  text: string,
  quotation: Quotation | null = null,
  source: string | null = null,
): void {
  last = { text, quotation, source }
}

/** True if `text`, as a paste brings it, is markup the app copied last. */
export const isOwnCopy = (text: string): boolean => isLast(text) && last!.quotation === null

/** The quotation that `text` is, if it is what the app copied last. */
export const copiedQuotation = (text: string): Quotation | null =>
  isLast(text) ? last!.quotation : null

/** The source of `text` with its passages, if that is what the app copied last. */
export const copiedPassages = (text: string): string | null => (isLast(text) ? last!.source : null)
