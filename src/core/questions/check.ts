/**
 * What the program checks itself of the model's answer. A model can make up a sentence, or put a
 * number into it that is not there; what it says is shown only when the source says it.
 */

/** Only the letters and digits: line breaks, hyphens and quotation marks differ too easily. */
const bare = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** The same without accents, for names. */
const plain = (text: string): string => bare(text.normalize('NFD').replace(/\p{M}/gu, ''))

/** Shorter ones stand anywhere by chance. */
const SHORTEST_SENTENCE = 9
const SHORTEST_NAME = 3

/**
 * The passage a sentence stands in, word for word: the one the model named, else the first that has
 * it; -1 when none has it, and the find is not to be shown.
 */
export function passageOf(
  sentence: string,
  named: number,
  passages: readonly { text: string }[],
): number {
  const words = bare(sentence)
  if (words.length < SHORTEST_SENTENCE) return -1
  const has = (at: number): boolean => at in passages && bare(passages[at]!.text).includes(words)
  return has(named) ? named : passages.findIndex((_, at) => has(at))
}

/** Whether every number of an answer stands in its sentence ("889.056" is "889056" there). */
export function numbersStand(answer: string, sentence: string): boolean {
  const all = sentence.replace(/\D/g, '')
  return (answer.match(/\d+/g) ?? []).every((number) => all.includes(number))
}

/** Of the names the model read in a question, those that do stand in it. */
export function namesIn(question: string, names: readonly string[]): string[] {
  const words = plain(question)
  return [
    ...new Set(
      names.filter((name) => plain(name).length >= SHORTEST_NAME && words.includes(plain(name))),
    ),
  ]
}

/**
 * How a name may be written in a book: with another ending in another language ("Helena", "Helen"),
 * and a compound with the name alone, since only its last part is translated ("Eglinton-Turnier",
 * "Eglinton Tournament").
 */
function spellings(name: string): string[] {
  const parts = name.split(/[-‐‑–]/)
  return [name, parts.slice(0, -1).join(' ')]
    .map(plain)
    .filter((one) => one.length >= SHORTEST_NAME)
    .map((one) => (one.length > 5 ? one.slice(0, -1) : one))
}

/** Whether a passage or its title has one of the names; also when the question has none. */
export function nameStands(
  names: readonly string[],
  passage: { title: string; text: string },
): boolean {
  if (names.length === 0) return true
  const words = plain(`${passage.title} ${passage.text}`)
  return names.some((name) => spellings(name).some((one) => words.includes(one)))
}

/** Where in its sentence an answer stands, to be marked: its words, or else each of its numbers. */
export function saidIn(answer: string, sentence: string): { from: number; to: number }[] {
  const whole = sentence.toLowerCase().indexOf(answer.toLowerCase())
  if (whole >= 0 && answer !== '') return [{ from: whole, to: whole + answer.length }]
  const out: { from: number; to: number }[] = []
  for (const part of answer.match(/\d[\d.,]*\d|\d+|\p{Lu}\p{L}{2,}/gu) ?? []) {
    const last = out.at(-1)?.to ?? 0
    // Numbers are written with a point in one book and without in the next.
    const at = [sentence.indexOf(part, last), sentence.indexOf(part.replace(/[.,]/g, ''), last)]
    const found = at.findIndex((one) => one >= 0)
    if (found < 0) continue
    const length = found === 0 ? part.length : part.replace(/[.,]/g, '').length
    out.push({ from: at[found]!, to: at[found]! + length })
  }
  return out
}
