import type { Tree } from '@lezer/common'
import type { SheetAnnotation } from '../project/tree'
import { commentWords } from './comments'
import { plainText } from './footnotes'

/**
 * What the writer left in a text to come back to: highlights (`::words::`) and comments (a block
 * comment, or a `//` line). None of it prints unless the export is told to show it. A comment right
 * behind a highlight (only spaces between them) belongs to it and is listed with it. The comments
 * the citations write (`#cite-needed`, `#check`) are theirs and are not listed here.
 */

export interface Annotation {
  kind: 'highlight' | 'comment'
  /** Where it starts in the text. */
  at: number
  /** The highlighted words without their markup, or the comment's words; cut when very long. */
  text: string
  /** A highlight's comment, '' without one. */
  comment: string
}

/** An annotation as a sheet reports it. */
export const toAnnotationTuple = (a: Annotation): SheetAnnotation => [
  a.kind,
  a.at,
  a.text,
  a.comment,
]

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
  const highlights: { from: number; to: number; inner: [number, number] }[] = []
  const comments = new Map<number, { to: number; text: string }>()
  tree.iterate({
    enter: (ref) => {
      if (ref.name === 'Highlight') {
        const open = ref.node.firstChild
        const close = ref.node.lastChild
        if (open && close && open !== close)
          highlights.push({ from: ref.from, to: ref.to, inner: [open.to, close.from] })
        return undefined
      }
      if (ref.name !== 'BlockComment' && ref.name !== 'LineComment') return undefined
      const text = commentText(doc.slice(ref.from, ref.to))
      if (!RESERVED.test(text)) comments.set(ref.from, { to: ref.to, text })
      return false
    },
  })

  const out: Annotation[] = []
  const taken = new Set<number>()
  for (const { from, to, inner } of highlights) {
    let next = to
    while (doc[next] === ' ' || doc[next] === '\t') next += 1
    const own = comments.get(next)
    if (own) taken.add(next)
    out.push({
      kind: 'highlight',
      at: from,
      text: cut(plainText(tree, doc, inner[0], inner[1]).replace(/\s+/g, ' ').trim()),
      comment: own ? cut(own.text) : '',
    })
  }
  for (const [at, { text }] of comments)
    if (!taken.has(at)) out.push({ kind: 'comment', at, text: cut(text), comment: '' })
  return out.sort((a, b) => a.at - b.at)
}
