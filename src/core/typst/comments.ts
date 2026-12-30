import type { Tree } from '@lezer/common'
import type { TextChange } from './edit'

/**
 * The writer's comments: block comments (`/* … *\/`) in the text. A comment that belongs to the
 * citations (the marker of a missing citation, a citation's check mark) or to a figure (where it
 * stands on the page, `figureLayout.ts`) is not one of them, and neither is a `//` line, which is a line of the text. A comment inside a footnote belongs to the
 * note and is found where the note is written.
 */

export interface Comment {
  /** Extent of the whole comment, its delimiters included. */
  from: number
  to: number
  /** Its words, with the white space between them as single spaces. */
  text: string
}

/**
 * The comments the app writes itself: `#cite-needed`, `#check`, `#check: …`, `#layout: …`,
 * `#ask: …` (`questions/ask.ts`), the signs of an excerpt (`core/excerpts/read.ts`), and `#omitted` in the copy of a sheet that is exported
 * (`export/marked.ts`).
 */
export const RESERVED =
  /^#\s*(cite-needed|check(:[^]*)?|layout:[^]*|ask:[^]*|(?:excerpt|without|marked)\s[^]*|around|end|corrected|out|omitted)$/

/** The words of a block comment, given its source. */
export function commentWords(source: string): string {
  const body = source.slice(2, source.endsWith('*/') ? -2 : undefined)
  return body.replace(/\s+/g, ' ').trim()
}

/**
 * Where `/*` is not looked at: in a comment, raw text, code and an escape it starts no comment, and
 * a formula is written through its own field, which refuses one that does not close.
 */
const NO_COMMENT_STARTS = new Set([
  'BlockComment',
  'LineComment',
  'Raw',
  'Math',
  'Args',
  'CodeBlock',
  'CodeLine',
  'Label',
  'Url',
  'Escape',
])

/**
 * Where a comment is opened and not closed (`/*` with no `*\/` for it, as in "und/*oder*"), or null.
 * The app reads such a text as ordinary text, but Typst reads a comment that runs to the end of the
 * sheet: nothing after it is printed. The editor marks the place, and the export names it before a
 * PDF is made.
 */
export function unclosedComment(tree: Tree, doc: string): number | null {
  let at = doc.indexOf('/*')
  if (at < 0) return null
  const elsewhere: [number, number][] = []
  tree.iterate({
    enter: (ref) => {
      if (!NO_COMMENT_STARTS.has(ref.name)) return undefined
      elsewhere.push([ref.from, ref.to])
      return false
    },
  })
  for (; at >= 0; at = doc.indexOf('/*', at + 1))
    if (!elsewhere.some(([from, to]) => from <= at && at < to)) return at
  return null
}

/** All comments of a text, in order. */
export function scanComments(tree: Tree, doc: string): Comment[] {
  const out: Comment[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name === 'Expression') {
        const name = ref.node.getChild('FuncName')
        return name && doc.slice(name.from, name.to) === 'footnote' ? false : undefined
      }
      if (ref.name !== 'BlockComment') return undefined
      const text = commentWords(doc.slice(ref.from, ref.to))
      if (!RESERVED.test(text)) out.push({ from: ref.from, to: ref.to, text })
      return false
    },
  })
  return out
}

/**
 * The source of a comment with these words. What would end the comment early or open another one
 * inside it (`*\/`, `/*`) is pulled apart, and line breaks become spaces: a comment is one run of
 * words.
 */
export function commentSource(words: string): string {
  const safe = words.replace(/\s+/g, ' ').replace(/\*\//g, '* /').replace(/\/\*/g, '/ *').trim()
  return `/* ${safe} */`
}

/**
 * Takes a comment out of the text. A space that only set it apart goes with it: between two spaces,
 * or between a space and the end of the line, one of the spaces is left.
 */
export function removeComment(doc: string, comment: { from: number; to: number }): TextChange {
  const before = doc[comment.from - 1]
  const after = doc[comment.to]
  const spaceBefore = before === ' '
  const endsText = after === undefined || after === ' ' || after === '\n' || /[.,;:!?)]/.test(after)
  return {
    from: spaceBefore && endsText ? comment.from - 1 : comment.from,
    to: comment.to,
    insert: '',
  }
}
