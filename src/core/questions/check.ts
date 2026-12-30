/**
 * What the program checks itself of the model's answer. A model can make up a sentence, or put a
 * number into it that is not there; what it says is shown only when the source says it.
 */

import { stems } from '../passages/words'

/** Only the letters and digits: line breaks, hyphens and quotation marks differ too easily. */
const bare = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** The same without accents, for names. */
const plain = (text: string): string => bare(text.normalize('NFD').replace(/\p{M}/gu, ''))

/** How many letters have to be put in, taken out or changed to make one word the other. */
function slips(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return Infinity
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    row = next
  }
  return row[b.length]!
}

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

/** Where in a passage a sentence begins, to know its page; 0 when it is not in it. */
export function startOf(sentence: string, text: string): number {
  const words = bare(sentence)
  const at = bare(text).indexOf(words)
  if (words === '' || at <= 0) return 0
  let count = 0
  let start = 0
  for (const letter of text) {
    count += bare(letter).length
    if (count > at) return start
    start += letter.length
  }
  return 0
}

/** An answer that says there is none ("nicht angegeben"). */
export const saysNothing = (answer: string): boolean =>
  !/[\p{L}\p{N}]/u.test(answer) ||
  /^(?:nicht|kein|keine|none|not|unbekannt|unknown)\b/i.test(answer)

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

/** Whether two words are one, with another ending or a slip of the keys. */
function alike(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 4 && long.startsWith(short.slice(0, Math.max(4, short.length - 2))))
    return true
  return slips(a, b) <= (short.length >= 7 ? 2 : short.length >= 4 ? 1 : 0)
}

/** More words than so many are missing in a translation, where no name was changed. */
const LOST = 2

/** The words that say something, with their endings. */
const tellingWords = (text: string): string[] =>
  text.split(/[^\p{L}\p{M}]+/u).filter((word) => stems(word).length > 0)

/**
 * The model's wordings of a question with the names that were typed: it may know a more famous one
 * ("eco" became "Jean Baudrillard"). A name it brought in is a word with a capital that stands in
 * both languages and not in the question. It gives way only where a word of the question is
 * missing, and not beside a name that was typed, whose first name it is.
 */
export function withTypedNames(question: string, wordings: readonly string[]): string[] {
  const [first = '', ...others] = wordings
  const asked = tellingWords(question)
  const among = (word: string, words: readonly string[]): boolean =>
    words.some((one) => alike(plain(word), plain(one)))
  const said = tellingWords(first)
  const lost = asked.filter((word) => !among(word, said))
  if (lost.length === 0 || lost.length > LOST) return [...wordings]
  const isNew = (word: string): boolean =>
    /^\p{Lu}/u.test(word) &&
    others.every((other) => tellingWords(other).includes(word)) &&
    !among(word, asked)
  const from = said.findIndex(isNew)
  if (from < 0) return [...wordings]
  let to = from + 1
  while (to < said.length && isNew(said[to]!)) to += 1
  const name = new RegExp(said.slice(from, to).join('[^\\p{L}\\p{M}]+'), 'u')
  const at = name.exec(first)
  if (!at) return [...wordings]
  const beside = [
    /(\p{Lu}[\p{L}\p{M}]*)\s+$/u.exec(first.slice(0, at.index)),
    /^\s+(\p{Lu}[\p{L}\p{M}]*)/u.exec(first.slice(at.index + at[0].length)),
  ]
  if (beside.some((one) => one && among(one[1]!, asked))) return [...wordings]
  return wordings.map((wording) => wording.replace(name, lost.join(' ')))
}

/** A name with fewer letters is not looked for with a slip: too many others are near to it. */
const LONG_NAME = 7
const AUTHOR = 5

/**
 * The authors of the library that a question names, also with a slip of the keys or two
 * ("McCannel"). The search and the check go by the name as it is written in the library.
 */
export function authorsIn(question: string, authors: Iterable<string>): string[] {
  const words = question
    .split(/[^\p{L}\p{M}]+/u)
    .map(plain)
    .filter((word) => word.length >= AUTHOR)
  return [...new Set(authors)].filter((author) => {
    const name = plain(author)
    return (
      name.length >= AUTHOR &&
      words.some(
        (word) =>
          word === name ||
          (word.length >= LONG_NAME && word[0] === name[0] && slips(word, name) <= 2),
      )
    )
  })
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

/** Whether a passage, its title or its authors have one of the names; also when there is none. */
export function nameStands(
  names: readonly string[],
  passage: { title: string; names: readonly string[]; text: string },
): boolean {
  if (names.length === 0) return true
  const words = plain(`${passage.title} ${passage.names.join(' ')} ${passage.text}`)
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
