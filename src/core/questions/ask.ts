import type { Tree } from '@lezer/common'
import { insideOpaque } from '../typst/edit'
import type { EditInput, TextChange } from '../typst/edit'
import { citationSource, isCitableKey } from '../typst/citations'
import { escapeMarkup } from '../typst/paste'

/**
 * A question to the writer's own literature, written where its answer will stand. In the file it is
 * a Typst comment with a mark (`/*#ask: wann war die Grabung*\/`), so it never prints, is not
 * counted and is not checked. The answers are kept outside the project (`main/services/questions.ts`).
 */

export interface Ask {
  /** Extent of the whole comment, its delimiters included. */
  from: number
  to: number
  /** The question, with the white space in it as single spaces; empty while it has no words. */
  question: string
}

const ASK = /^\/\*\s*#\s*ask:([^]*)\*\/$/

/** The question of a block comment, given its source; null for any other comment. */
export function askWords(source: string): string | null {
  const words = ASK.exec(source)?.[1]
  return words === undefined ? null : words.replace(/\s+/g, ' ').trim()
}

/** The source of a question. What would end the comment early or open another is pulled apart. */
export function askSource(question: string): string {
  const safe = question
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\*(?=\/)/g, '* ')
    .replace(/\/(?=\*)/g, '/ ')
  // A star at the end would close the comment with the slash behind it, and leave a star over.
  return `/*#ask: ${safe}${/[*/]$/.test(safe) ? ' ' : ''}*/`
}

/** All questions of a text, in order, also those in its notes. */
export function scanAsks(tree: Tree, doc: string): Ask[] {
  const out: Ask[] = []
  // Nearly every sheet has none.
  if (!doc.includes('ask:')) return out
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'BlockComment') return undefined
      const question = askWords(doc.slice(ref.from, ref.to))
      if (question !== null) out.push({ from: ref.from, to: ref.to, question })
      return false
    },
  })
  return out
}

/** Two questions with the same words are one question, however they are spaced and capitalised. */
export const sameQuestion = (question: string): string =>
  question
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?.!]+$/, '')
    .trim()

/**
 * The input rule: typing the last sign of `??a question??` makes it a question. `typed` is about to
 * be inserted at `pos`. Null when the rule does not apply, or in code, math, raw text or a comment.
 */
export function askInputRule(
  doc: string,
  pos: number,
  typed: string,
  tree?: Tree,
): TextChange | null {
  if (typed !== '?') return null
  const before = doc.slice(doc.lastIndexOf('\n', pos - 1) + 1, pos)
  const match = /(?:^|[^?])\?\?([^\s?](?:(?:[^?]|\?(?!\?))*[^\s?])?)\?$/.exec(before)
  if (!match) return null
  const start = pos - (match[1]!.length + 3)
  if (tree && insideOpaque(tree, start)) return null
  return { from: start, to: pos, insert: askSource(match[1]!) }
}

/** Makes a question of the chosen words, or an empty one at the caret. Null where none can stand. */
export function insertAsk({ doc, tree, from, to }: EditInput): TextChange | null {
  const chosen = doc.slice(from, to)
  if (insideOpaque(tree, from) || insideOpaque(tree, to) || /\n|\/\*|\*\//.test(chosen)) return null
  // The spaces at the ends of a choice stay outside, and one parts the question from a word.
  const [before, words, after] = [/^\s*/, /\S(?:[^]*\S)?/, /\s*$/].map(
    (part) => part.exec(chosen)?.[0] ?? '',
  ) as [string, string, string]
  const joined = before === '' && /[\p{L}\p{N}]/u.test(doc[from - 1] ?? '') ? ' ' : before
  return { from, to, insert: `${joined}${askSource(words)}${words === '' ? '' : after}` }
}

/** What stands in the place of a question once it is answered. */
export interface Answered {
  /** The answer as the writer takes it; null for the citation alone. */
  words: string | null
  /** The citation key of the work, or null for one the project's literature does not have. */
  work: string | null
  /** The place the citation names ("S. 257"), or null when the page is not sure. */
  place: string | null
}

/** Writes an answer in the place of its question. Null when there is nothing to write. */
export function answerChange(doc: string, ask: Ask, answer: Answered): TextChange | null {
  const words = answer.words?.replace(/\s+/g, ' ').trim() ?? ''
  const behind = doc.slice(ask.to)
  const cite =
    answer.work !== null && isCitableKey(answer.work)
      ? citationSource({ key: answer.work, supplement: answer.place, following: behind })
      : ''
  const lineStart = ask.from === 0 || doc[ask.from - 1] === '\n'
  const insert = [words && escapeMarkup(words, lineStart), cite].filter(Boolean).join(' ')
  return insert ? { from: ask.from, to: ask.to, insert } : null
}
