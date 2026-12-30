/** What the finds of a question come to: one answer from several works, or several answers. */

/** A place in a work that answers a question. */
export interface Find {
  answer: string
  /** The sentence that says it, as it stands in the source. */
  sentence: string
  /** The second look agreed, and the source names what the question names. */
  sure: boolean
}

/** Joins the parts of a span ("1976 bis 1981", "between 1976 and 1981"), and says nothing itself. */
const JOINING = new Set(
  'bis und von vom zu zum im in am der die das den dem um to and from between until the of on by at zwischen durch'.split(
    ' ',
  ),
)
/** Makes a number another one: "über 900.000" is not "knapp 900.000". */
const WEIGHING = new Set(
  'knapp fast beinahe nahezu über mehr weniger unter rund etwa circa ca ungefähr gut mindestens höchstens almost nearly just over under more less than about around approximately some least most vor nach before after nicht not'.split(
    ' ',
  ),
)

function partsOf(answer: string): { numbers: string; words: Set<string> } {
  // The point or comma in a large number is no end of it.
  const text = answer.toLowerCase().replace(/(\d)[.,\u2009\u202f ](?=\d{3}(?!\d))/g, '$1')
  return {
    numbers: (text.match(/\d+/g) ?? []).join(' '),
    words: new Set((text.match(/\p{L}+/gu) ?? []).filter((word) => !JOINING.has(word))),
  }
}

const within = (few: Set<string>, many: Set<string>): boolean =>
  [...few].every((word) => many.has(word))

/** Whether two answers say the same: the same numbers, and no word that the other one contradicts. */
export function sameAnswer(a: string, b: string): boolean {
  const [one, other] = [partsOf(a), partsOf(b)]
  if (one.numbers !== other.numbers) return false
  if (one.numbers === '' && (one.words.size === 0 || other.words.size === 0))
    return a.trim() === b.trim()
  const [few, many] = one.words.size <= other.words.size ? [one, other] : [other, one]
  return (
    within(few.words, many.words) &&
    ![...many.words].some((word) => WEIGHING.has(word) && !few.words.has(word))
  )
}

/** The finds by what they say, in their order, each group with the answer of its first. */
export function groupAnswers<T extends Find>(finds: readonly T[]): T[][] {
  const groups: T[][] = []
  for (const find of finds) {
    const group = groups.find(([first]) => sameAnswer(first!.answer, find.answer))
    if (group) group.push(find)
    else groups.push([find])
  }
  return groups
}

/** What most works say comes first; the order stays where as many say something else. */
export function agreedFirst<T extends Find & { item: string }>(groups: readonly T[][]): T[][] {
  const works = (group: readonly T[]): number => new Set(group.map(({ item }) => item)).size
  return [...groups].sort((a, b) => works(b) - works(a))
}

/** What the sign of a question says once it was looked for. */
export type Outcome = 'found' | 'several' | 'unsure' | 'none'

export function outcomeOf(finds: readonly Find[]): Outcome {
  const sure = groupAnswers(finds.filter((find) => find.sure)).length
  if (sure > 0) return sure === 1 ? 'found' : 'several'
  return finds.length > 0 ? 'unsure' : 'none'
}
