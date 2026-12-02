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

/** The comments the app writes itself: `#cite-needed`, `#check`, `#check: …`, `#layout: …`. */
export const RESERVED = /^#\s*(cite-needed|check(:[^]*)?|layout:[^]*)$/

/** The words of a block comment, given its source. */
export function commentWords(source: string): string {
  const body = source.slice(2, source.endsWith('*/') ? -2 : undefined)
  return body.replace(/\s+/g, ' ').trim()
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

/** The comment around the range: a caret inside it or at one of its edges, or a selection within it. */
export function commentAt(comments: readonly Comment[], from: number, to = from): Comment | null {
  return comments.find((comment) => comment.from <= from && comment.to >= to) ?? null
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
