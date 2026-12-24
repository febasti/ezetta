/** Where the sentences of a text begin and end, in German and English prose out of books. */
export interface Span {
  from: number
  to: number
}

/** A point behind one of these ends no sentence: "S. 12", "vgl. Assmann", "Bd. 3", "J. Urry". */
const SHORT =
  /(?:^|[\s("“„«»[])(?:pp?|[Cc]f|[Vv]gl|ca|eds?|z|Bde?|Nr|Mrs?|Dr|Prof|St|Hrsg|Hg|vol|no|al|ebd|Abb|Fig|Kap|\p{Lu})\.$/u
const END = /[.!?]["”“»’)\]]*\s+(?=["“„«»‚‘([]*[\p{Lu}])/gu

export function sentencesOf(text: string): Span[] {
  const out: Span[] = []
  let from = text.length - text.trimStart().length
  for (const match of text.matchAll(END)) {
    const stop = match.index + 1
    if (SHORT.test(text.slice(Math.max(0, stop - 8), stop))) continue
    out.push({ from, to: match.index + match[0].trimEnd().length })
    from = match.index + match[0].length
  }
  const to = text.trimEnd().length
  if (to > from) out.push({ from, to })
  return out
}

export const wordCount = (text: string): number => text.match(/\S+/g)?.length ?? 0

/** The model weighs about so many words as one thought, and reads no more than some 300. */
const PIECE = 200
const LONGEST = 300
/** A paragraph of fewer words (a heading, a list item) is put to what follows it. */
const FEWEST = 60

/**
 * A text in pieces the model can weigh, each a paragraph or a few short ones; a very long paragraph
 * is parted at its sentences. Paragraphs are apart by an empty line.
 */
export function piecesOf(text: string): string[] {
  const parts = text.split('\n\n').flatMap((paragraph) => {
    if (wordCount(paragraph) <= LONGEST) return [paragraph]
    const out: string[] = []
    for (const { from, to } of sentencesOf(paragraph)) {
      const sentence = paragraph.slice(from, to)
      const last = out.at(-1)
      if (last !== undefined && wordCount(last) + wordCount(sentence) <= PIECE)
        out[out.length - 1] = `${last} ${sentence}`
      else out.push(sentence)
    }
    return out
  })
  const pieces: string[] = []
  for (const part of parts) {
    if (part === '') continue
    const last = pieces.at(-1)
    if (last !== undefined && (wordCount(last) < FEWEST || wordCount(part) < FEWEST))
      pieces[pieces.length - 1] = `${last} ${part}`
    else pieces.push(part)
  }
  return pieces
}
