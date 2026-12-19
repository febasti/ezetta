/**
 * Positions in a text with Windows line endings. An editor reads every line ending as one
 * character, whatever the file has; a file with `\r\n` has two for each. A position found in the
 * file's text (a heading, a citation, a match of a search) therefore lies behind the same place in
 * the editor, by one for every such line ending before it.
 */

/** The position in the text as an editor shows it, of a position in the text as the file has it. */
export function shownOffset(text: string, at: number): number {
  let pairs = 0
  // A position between the two characters of a line ending is the line ending's.
  for (let i = text.indexOf('\r\n'); i >= 0 && i < at; i = text.indexOf('\r\n', i + 2)) pairs += 1
  return Math.max(0, at - pairs)
}

/** A file's text as an editor shows it: every line ending is one character. */
export const shownText = (text: string): string => text.replace(/\r\n?/g, '\n')
