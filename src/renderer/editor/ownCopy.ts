/**
 * The text the app last put on the clipboard. What was copied in the app is markup already and is
 * pasted as it is; text from another program is escaped, so that it prints as it stands. The
 * clipboard does not say where its text is from, so the app knows its own again by the words.
 */

let last: string | null = null

const lines = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')

/** Call with what a copy or a cut puts on the clipboard. */
export function rememberCopy(text: string): void {
  last = text
}

/** True if `text`, as a paste brings it, is what the app copied last. */
export const isOwnCopy = (text: string): boolean => last !== null && lines(text) === lines(last)
