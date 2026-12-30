/** What can be told of an answer by rule: whether it is a time where one is asked for, and which. */

export type AskedFor = 'time' | 'number' | 'other'

/** What kind of answer a question wants, as far as its words say it. */
export function askedFor(question: string): AskedFor {
  if (
    /\b(?:wann|when|(?:welche[mns]?|what|which) (?:jahr|jahre|jahren|year|years))\b/i.test(question)
  )
    return 'time'
  return /\b(?:wie ?viele?|how many|how much)\b/i.test(question) ? 'number' : 'other'
}

/** From one year to another; before Christ they are below zero. */
type Years = [from: number, to: number]

/** The years an answer names; a century is its hundred years. */
export function yearsOf(answer: string): Years[] {
  // "1963-68" is up to 1968.
  const text = answer.replace(
    /(\d{2})(\d{2}) ?[-–−/] ?(\d{2})(?!\d)/g,
    (_, century: string, from: string, to: string) => `${century}${from}-${century}${to}`,
  )
  const out: Years[] = []
  for (const [, count] of text.matchAll(
    /(\d{1,2})(?:\.|st|nd|rd|th)? ?(?:Jahrhundert|centur|Jh)/gi,
  ))
    out.push([(Number(count) - 1) * 100, Number(count) * 100])
  const about = /(?:^|\s)(?:ca\.|c\.|circa|etwa|around|um)\s/i.test(answer) ? 5 : 0
  const named = [
    // No part of a larger number, and no count of years.
    ...text.matchAll(/(?<![\d.,])(\d{3,4})(?!\d|[.,]\d|\s*(?:Jahre\b|years))(er\b|s\b)?/g),
  ].map(([, year, decade]): Years => [Number(year), Number(year) + (decade ? 9 : 0)])
  if (named.length === 2 && /bis|between|zwischen|\bto\b|\band\b|[-–−]/i.test(text))
    out.push([named[0]![0], named[1]![1]])
  else for (const [from, to] of named) out.push([from - about, to + about])
  const before = /v\. ?Chr|\bB\.? ?C/i.test(answer)
  return out.map(([from, to]) =>
    before ? [-Math.max(from, to), -Math.min(from, to)] : [Math.min(from, to), Math.max(from, to)],
  )
}

/** How much nearer a sentence is that has what is asked for: a year, or a number. */
const HAS_IT = 0.1

export function nearerBy(kind: AskedFor, sentence: string): number {
  if (kind === 'time') return /\b(?:1?\d{3}|20\d\d)\b/.test(sentence) ? HAS_IT : 0
  return kind === 'number' && /\d/.test(sentence) ? HAS_IT : 0
}

const DAY =
  /\b\d{1,2}\.? ?(?:Jan|Feb|Mär|Mar|Apr|Ma[iy]|Jun|Jul|Aug|Sep|O[kc]t|Nov|De[cz])|Jahrhundert|centur/i
const REIGN = /reign|herrschaft|regierung/i

/** False when it cannot be an answer to such a question: "1000 Jahre" is no time. */
export function fitsKind(kind: AskedFor, answer: string): boolean {
  if (kind === 'time') return yearsOf(answer).length > 0 || REIGN.test(answer) || DAY.test(answer)
  if (kind === 'number') return /\d|hundred|thousand|million|tausend|hundert/i.test(answer)
  return true
}

const meet = (a: readonly Years[], b: readonly Years[]): boolean =>
  a.some(([from, to]) => b.some(([start, end]) => from <= end && start <= to))

/** Of the sure answers to "when": one that stands alone is not, where two works agree on another. */
export function agreed<T extends { answer: string; item: string; sure: boolean }>(
  finds: readonly T[],
): T[] {
  const timed = finds
    .filter(({ sure }) => sure)
    .map((find) => ({ find, years: yearsOf(find.answer) }))
    .filter(({ years }) => years.length > 0)
  const works = new Map(
    timed.map(({ find, years }) => [
      find,
      new Set(timed.filter((other) => meet(years, other.years)).map((one) => one.find.item)).size,
    ]),
  )
  if (Math.max(0, ...works.values()) < 2) return [...finds]
  return finds.map((find) => ((works.get(find) ?? 2) < 2 ? { ...find, sure: false } : find))
}
