import { kindWord } from '../cite/locator'
import { insertBlock, insertFigure, insideOpaque, mapThrough, noChange } from '../typst/edit'
import type { EditInput, EditResult } from '../typst/edit'
import { citationSource, isCitableKey } from '../typst/citations'
import { escapeMarkup } from '../typst/paste'
import { addSourceCitations } from '../typst/quotes'
import type { Quote } from '../typst/quotes'
import type { LibraryMark } from './library'

/**
 * How a mark is put into the text: as a quotation in it, as a block of its own, only its citation,
 * or as quotation marks to type its words between, which are to be read in its picture alone.
 */
export type InsertKind = 'quote' | 'block' | 'cite' | 'typed'

/** The page of a mark as a citation names it ("S. 190–191"), or null when it is not sure. */
export function placeOfMark({ page }: LibraryMark, language: string): string | null {
  if (page.state === 'unknown') return null
  const to = page.to === undefined ? '' : `–${page.to}`
  return `${kindWord('page', language)} ${page.page}${to}`
}

/** The text of a mark without the numbers that stick to its words. */
export function withoutDigits({ text, digits }: LibraryMark): string {
  let out = ''
  let at = 0
  for (const digit of digits) {
    out += text.slice(at, digit.at)
    at = digit.at + digit.length
  }
  return out + text.slice(at)
}

const DOUBLE = /[„“”«»"]/g

/**
 * The words of a quotation in the text. The double marks inside it are written as single ones,
 * which is how a quotation in a quotation is printed; a mark without its partner stays as it is.
 */
function insideMarks(words: string): string {
  const count = words.match(DOUBLE)?.length ?? 0
  return count > 0 && count % 2 === 0 ? words.replace(DOUBLE, "'") : words.replace(/"/g, '\\"')
}

/**
 * Puts a mark into the text at the end of the selection, as plain Typst: its words escaped as a
 * paste's are, and its citation with the page, when there is one. A block quote has the citation
 * as its source and stands behind the paragraph; in a note or a cell (`inline`) there is no room
 * for one. A citation alone goes into the source of the block quote the caret is in. Changes nothing where
 * nothing can be written (in code, in a formula).
 */
export function insertMark(
  input: EditInput,
  mark: {
    words: string
    /** The citation key of its work. */
    work: string
    /** The place its citation names, or null for a citation without one. */
    place: string | null
    kind: InsertKind
    inline?: boolean
    /** The block quote the caret is in. */
    around?: Quote | undefined
  },
): EditResult {
  const { doc, tree, to } = input
  if (insideOpaque(tree, to) || !isCitableKey(mark.work)) return noChange(input)
  const cite = (following: string): string =>
    citationSource({ key: mark.work, supplement: mark.place, following })

  const words = mark.words.trim()
  if (mark.kind === 'block' && !mark.inline && words !== '') {
    const paragraphs = words.split('\n\n').map((paragraph) => escapeMarkup(paragraph, true))
    return insertBlock(
      input,
      `#quote(block: true, attribution: [${cite(']')}])[${paragraphs.join('\n\n')}]`,
    )
  }
  if (mark.kind === 'cite' && mark.around) {
    const added = addSourceCitations(doc, mark.around, { keys: [mark.work] })
    if (added) {
      // The place goes behind the key just written.
      const plain = citationSource({ key: mark.work, following: ']' })
      const insert = added.edit.insert.replace(plain, () => cite(']'))
      const changes = [{ ...added.edit, insert }]
      const anchor = mapThrough(changes, to)
      return { changes, anchor, head: anchor }
    }
  }
  const before = doc[to - 1]
  const space = before !== undefined && !/[\s([{"„“‚‘-]/.test(before) ? ' ' : ''
  const quoted =
    mark.kind === 'typed'
      ? '"" '
      : mark.kind === 'cite' || words === ''
        ? ''
        : `"${escapeMarkup(insideMarks(words.replace(/\s+/g, ' ')), false)}" `
  // In front of a word the citation has a space behind it, and the caret stands before that.
  const behind = /^[\p{L}\p{N}]/u.test(doc.slice(to, to + 2)) ? ' ' : ''
  const written = `${space}${quoted}${cite(behind + doc.slice(to))}`
  const caret = to + (mark.kind === 'typed' ? space.length + 1 : written.length)
  return {
    changes: [{ from: to, to, insert: written + behind }],
    anchor: caret,
    head: caret,
  }
}

/**
 * Puts a picture into the text as a figure behind the paragraph the caret is in. What the writer
 * noted at it in Zotero becomes the caption, and the citation stands behind that. `caption` is
 * where the noted words are in the new text (empty without any): there the writer goes on. Null
 * where no figure can stand.
 */
export function insertPicture(
  input: EditInput,
  picture: { path: string; comment: string; work: string; place: string | null },
  random?: () => number,
): { edit: EditResult; caption: { from: number; to: number } } | null {
  if (!isCitableKey(picture.work)) return null
  const words = escapeMarkup(picture.comment.replace(/\s+/g, ' ').trim(), false)
  const cited = citationSource({ key: picture.work, supplement: picture.place, following: ']' })
  const edit = insertFigure(input, {
    kind: 'figure',
    path: picture.path,
    caption: `${words} ${cited}`,
    ...(random ? { random } : {}),
  })
  const change = edit.changes[0]
  if (!change) return null
  const from = change.from + change.insert.indexOf('caption: [') + 'caption: ['.length
  return { edit, caption: { from, to: from + words.length } }
}
