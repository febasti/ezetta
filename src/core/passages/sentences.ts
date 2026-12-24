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
