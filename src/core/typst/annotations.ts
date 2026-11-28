import type { Tree } from '@lezer/common'
import type { SheetAnnotation } from '../project/tree'
import { commentWords } from './comments'
import { plainText } from './footnotes'

/**
 * What the writer left in a text to come back to: highlights (`::words::`) and comments (a block
 * comment, or a `//` line). None of it prints unless the export is told to show it. Each is listed
 * by itself, also a comment right behind a highlight. The comments the citations write
 * (`#cite-needed`, `#check`) are theirs and are not listed here.
 */

export interface Annotation {
  kind: 'highlight' | 'comment'
  /** Where it starts in the text. */
  at: number
  /** The highlighted words without their markup, or the comment's words; cut when very long. */
  text: string
}

/** An annotation as a sheet reports it. */
export const toAnnotationTuple = (a: Annotation): SheetAnnotation => [a.kind, a.at, a.text]

/** The longest text a sheet reports for one annotation: a list shows a few lines of it. */
export const ANNOTATION_TEXT_MAX = 200

const RESERVED = /^#\s*(cite-needed|check(:[^]*)?)$/

function cut(text: string): string {
  if (text.length <= ANNOTATION_TEXT_MAX) return text
  return `${text.slice(0, ANNOTATION_TEXT_MAX - 1).trimEnd()}…`
}

function commentText(source: string): string {
  return source.startsWith('/*')
    ? commentWords(source)
    : source.slice(2).replace(/\s+/g, ' ').trim()
}

/** All highlights and comments of a text, in order. */
export function scanAnnotations(tree: Tree, doc: string): Annotation[] {
  const out: Annotation[] = []
  tree.iterate({
    enter: (ref) => {
      if (ref.name === 'Highlight') {
        const open = ref.node.firstChild
        const close = ref.node.lastChild
        if (open && close && open !== close)
          out.push({
            kind: 'highlight',
            at: ref.from,
            text: cut(plainText(tree, doc, open.to, close.from).replace(/\s+/g, ' ').trim()),
          })
        return undefined
      }
      if (ref.name !== 'BlockComment' && ref.name !== 'LineComment') return undefined
      const text = commentText(doc.slice(ref.from, ref.to))
      if (!RESERVED.test(text)) out.push({ kind: 'comment', at: ref.from, text: cut(text) })
      return false
    },
  })
  return out.sort((a, b) => a.at - b.at)
}
