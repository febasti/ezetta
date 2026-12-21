import type { MarkedWork } from './library'
import { fold, wordsAt } from './words'

/**
 * Which marks fit a paragraph: those that share words with it that few other marks have. No
 * meaning is understood here, and nothing is sent anywhere; the shared words are shown, so that
 * the writer sees why a mark is offered.
 */
export interface Suggestion {
  /** The mark's key. */
  key: string
  score: number
  /** The words of the mark that the paragraph has too, as places in its text (or in its comment, see `inComment`). */
  shared: { from: number; to: number }[]
  /** The mark has no words of its own (a note at a place): it is offered by what the writer noted. */
  inComment: boolean
}

export interface SuggestIndex {
  suggest(paragraph: string, options: { most: number; except: ReadonlySet<string> }): Suggestion[]
}

/** Words that say nothing about what a text is about, in German and English, as they are folded. */
const COMMON = new Set(
  (
    'aber alle allem allen aller alles als also am an andere anderen auch auf aus bei beide beiden beim bereits bis da dabei dadurch dafur daher damit dann daran darauf daraus darin das dass davon dazu dem den denen denn der deren des dessen die dies diese diesem diesen dieser dieses doch dort durch eben ein eine einem einen einer eines einige er erst erste ersten es etwa etwas fur gab ganz gar geben gegen gegenuber gibt habe haben hat hatte hatten hier ihm ihn ihnen ihr ihre ihrem ihren ihrer im immer in indem ist ja jede jedem jeden jeder jedes jedoch jene jenen jener kann kein keine keinen keiner konnen konnte konnten lassen lasst machen macht man mehr mit muss mussen nach nicht nichts noch nun nur ob oder ohne schon sehr sei sein seine seinem seinen seiner seit selbst sich sie sind so sogar solche solchen soll sollen sollte sondern sonst sowie statt uber um und uns unser unsere unter viel viele vielen vielmehr vom von vor wahrend war ware waren warum was wegen weil welche welchen welcher wenn wer werden wie wieder will wir wird wo wohl wollen worden wurde wurden zu zum zur zwar zwei zwischen ' +
    'a about above after again against all also although among an and another any are as at be because been before being between both but by can could did do does down during each either even ever every few first for from further had has have having he her here him his how however i if in into is it its itself just less like made make many may me might more most much must my new no nor not now of off often on once one only or other our out over own part per rather s same see shall she should since so some still such t than that the their them then there these they this those though through thus to too two under until up upon us use used very was we well were what when where whether which while who whom whose why will with within without would yet you your'
  ).split(' '),
)

/**
 * The endings that change most in German and English; what is left is compared. A single letter is
 * taken off only a longer word: "Haus" has no ending.
 */
const ENDING = /(?:ungen|ische[nrsm]?|liche[nrsm]?|ern|en|er|em|es|ing|ed|ly)$/
const LETTER = /(?:e|(?<=[lr])n|s)$/

/** What of a word is compared, or null for one that says nothing. */
export function stem(word: string): string | null {
  const folded = fold(word)
  if (folded.length < 3 || COMMON.has(folded) || /^\d+$/.test(folded)) return null
  const cut = folded.replace(ENDING, '')
  if (cut !== folded && cut.length >= 3) return cut
  const shorter = folded.replace(LETTER, '')
  return shorter.length >= 4 ? shorter : folded
}

/** The beginnings of long words that count as the same: "Großstadt" and "Großstädter". */
const BEGINNING = 7
const shortened = (value: string): string => value.slice(0, BEGINNING)

/**
 * A paragraph has to share this much with a mark: two words, and what is shared has to be as rare
 * as two words that stand in only so many marks each. In a library of thousands of marks "heute"
 * and "sagt" are no reason to offer one.
 */
const LEAST = 2
const RARE = 4

export function suggestIndex(works: readonly MarkedWork[]): SuggestIndex {
  const marks = works.flatMap((work) => work.marks)
  const byStem = new Map<string, number[]>()
  const lengths: number[] = []
  marks.forEach((mark, i) => {
    const stems = new Set<string>()
    for (const { word } of wordsAt(mark.text || mark.comment)) {
      const value = stem(word)
      if (value !== null) stems.add(shortened(value))
    }
    lengths.push(stems.size)
    for (const value of stems) {
      const known = byStem.get(value)
      if (known) known.push(i)
      else byStem.set(value, [i])
    }
  })
  return {
    suggest(paragraph, { most, except }) {
      const asked = new Set<string>()
      for (const { word } of wordsAt(paragraph)) {
        const value = stem(word)
        if (value !== null) asked.add(shortened(value))
      }
      const enough = LEAST * Math.log(1 + marks.length / RARE)
      const scores = new Map<number, { score: number; shared: number }>()
      for (const value of asked) {
        const found = byStem.get(value)
        if (!found) continue
        const weight = Math.log(1 + marks.length / found.length)
        for (const i of found) {
          const known = scores.get(i)
          if (known) {
            known.score += weight
            known.shared += 1
          } else scores.set(i, { score: weight, shared: 1 })
        }
      }
      return [...scores]
        .filter(
          ([i, { shared, score }]) =>
            score >= enough && shared >= LEAST && !except.has(marks[i]!.key),
        )
        .map(([i, { score }]) => ({
          i,
          // A long mark shares words with everything: its length counts against it.
          score: score / Math.sqrt(12 + lengths[i]!),
        }))
        .sort((a, b) => b.score - a.score || a.i - b.i)
        .slice(0, most)
        .map(({ i, score }) => {
          const mark = marks[i]!
          return {
            key: mark.key,
            score,
            inComment: mark.text === '',
            shared: wordsAt(mark.text || mark.comment)
              .filter(({ word }) => asked.has(shortened(stem(word) ?? '')))
              .map(({ from, to }) => ({ from, to })),
          }
        })
    },
  }
}
