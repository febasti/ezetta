/** Words as they are compared: small letters, without accents, ß as ss. */
export const fold = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss')

const WORD = /[\p{L}\p{N}]+/gu

/** The words of a text, folded, in their order. */
export const foldedWords = (text: string): string[] => fold(text).match(WORD) ?? []

/** The words of a text as they are written, each with where it stands. */
export function wordsAt(text: string): { from: number; to: number; word: string }[] {
  return [...text.matchAll(WORD)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
    word: match[0],
  }))
}
