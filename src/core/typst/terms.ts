import type { Tree } from '@lezer/common'
import { insideOpaque, lineEndOf, lineStartOf, termLineAt, termParts } from './edit'
import type { EditInput, EditResult, TextChange } from './edit'

/**
 * A term list: items of a term and its description, `/ Term: Description` on a line that starts
 * with a slash and a space (Typst's own syntax). The editor draws the term in bold and the
 * description behind it, with neither the slash nor the colon, so the keys here see to it that an
 * item keeps both: a term without its colon is not a term to Typst, and does not compile.
 *
 * From the term to the description go Enter, Tab, and a colon with a space typed at the term's end.
 *
 * Reading the items is the parser's (`TermItem`), the parts of an item on its line `termLineAt`,
 * and making a line an item or text again `setParagraphStyle`.
 */

const caret = (changes: TextChange[], pos: number): EditResult => ({
  changes,
  anchor: pos,
  head: pos,
})

/**
 * Enter in an item of a term list. In the term it goes on to the description. In the description
 * it starts the next item, whose description is the text after the caret, with the caret in its
 * term. In an item without a word it ends the list: a paragraph of its own, behind an empty line.
 * Null where Enter is not the list's matter (no item, a selection, a caret in front of the term).
 */
export function continueTerms(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to) return null
  const term = termLineAt(tree, doc, from)
  if (!term || from < term.termFrom) return null
  const empty = doc.slice(term.termFrom, term.colon).trim() === ''
  if (empty && doc.slice(term.descriptionFrom, term.end).trim() === '')
    return caret([{ from: term.start, to: term.end, insert: '\n' }], term.start + 1)
  if (from <= term.colon) return caret([], term.descriptionFrom)
  const at = Math.max(from, term.descriptionFrom)
  const insert = `\n${term.indent}/ : `
  return caret([{ from: at, to: at, insert }], at + insert.length - 2)
}

/**
 * Tab in the term goes on to the description, and Shift-Tab in the description back to the end of
 * the term. Null everywhere else, where the key is another's.
 */
export function stepInTerm(input: EditInput, direction: 1 | -1): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to) return null
  const term = termLineAt(tree, doc, from)
  if (!term || from < term.termFrom) return null
  if (direction > 0) return from <= term.colon ? caret([], term.descriptionFrom) : null
  return from >= term.descriptionFrom ? caret([], term.colon) : null
}

/**
 * A colon typed in a term is a colon of the term's words (a time, `12:30`): it is written with a
 * backslash, so that it does not end the term. Null outside a term (in the description a colon is
 * a colon).
 */
export function colonInTerm(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  const term = termLineAt(tree, doc, from)
  if (!term || from < term.termFrom || to > term.colon) return null
  if (insideOpaque(tree, from) || insideOpaque(tree, to)) return null
  return caret([{ from, to, insert: '\\:' }], from + 2)
}

/**
 * A space typed behind a colon at the end of a term: the writer typed "Term: ", as the item is
 * written. The typed colon goes (the item has its own), and the caret goes on to the description.
 * Null everywhere else.
 */
export function spaceAfterColon(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to) return null
  const term = termLineAt(tree, doc, from)
  if (!term || from !== term.colon || from - 2 < term.termFrom) return null
  if (doc.slice(from - 2, from) !== '\\:' || doc[from - 3] === '\\') return null
  return caret([{ from: from - 2, to: from, insert: '' }], term.descriptionFrom - 2)
}

/**
 * A text put into a term (a paste): its colons are the term's words, so they get a backslash, but
 * for the one of an address. Null where `from` to `to` is not inside a term, or nothing changes.
 */
export function intoTerm(input: EditInput, text: string): string | null {
  const { doc, tree, from, to } = input
  const term = termLineAt(tree, doc, from)
  if (!term || from < term.termFrom || to > term.colon || /[\r\n]/.test(text)) return null
  const escaped = text.replace(/(?<!\\):(?!\/\/)/g, '\\:')
  return escaped === text ? null : escaped
}

/**
 * A space typed behind a slash that stands alone at the start of a line: the line becomes an item
 * of a term list, with the words behind the caret as its term (written by hand it would lack its
 * colon). Null everywhere else.
 */
export function slashSpace(input: EditInput): EditResult | null {
  const { doc, tree, from, to } = input
  if (from !== to) return null
  const start = lineStartOf(doc, from)
  if (!/^[ \t]*\/$/.test(doc.slice(start, from)) || insideOpaque(tree, from - 1)) return null
  if (termLineAt(tree, doc, from)) return null
  const end = lineEndOf(doc, from)
  const rest = doc.slice(from, end)
  const lead = rest.length - rest.trimStart().length
  const words = rest.trim()
  const parts = termParts(words)
  const wordsFrom = from + lead
  const changes: TextChange[] = [{ from, to: wordsFrom, insert: words === '' ? ' : ' : ' ' }]
  for (const at of parts.escapes)
    changes.push({ from: wordsFrom + at, to: wordsFrom + at, insert: '\\' })
  if (words !== '' && (parts.append !== '' || wordsFrom + words.length < end))
    changes.push({ from: wordsFrom + words.length, to: end, insert: parts.append })
  return caret(changes, from + 1)
}

/**
 * The changes (in the text before them) that take the colon of an item away while its slash stays:
 * their places in `changes`. The editor writes the colon again behind what such a change puts
 * there, so the words before it are still the term and those after it the description.
 */
export function colonsLost(tree: Tree, changes: readonly TextChange[]): number[] {
  const lost: number[] = []
  for (const [index, change] of changes.entries()) {
    if (change.to === change.from) continue
    // A colon in what is put there ends the term, and a line break ends the item.
    if (/(^|[^\\]):|\n/.test(change.insert)) continue
    tree.iterate({
      from: change.from,
      to: change.to,
      enter: (node) => {
        if (node.name !== 'TermItem') return undefined
        const colon = node.node.getChild('TermColon')
        const slashStays = !changes.some((c) => c.from <= node.from && c.to > node.from)
        if (colon && slashStays && colon.from >= change.from && colon.to <= change.to)
          lost.push(index)
        return false
      },
    })
  }
  return [...new Set(lost)]
}
