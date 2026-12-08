import type { Tree } from '@lezer/common'
import { linkEnd } from './links'

/**
 * What the app reads as text and Typst does not.
 *
 * An `@` inside a word is an e-mail address to the writer and to the editor, which shows it as the
 * words it is; Typst takes what follows the `@` for a label and stops with "label does not exist".
 * Two slashes after a colon are an address (`ftp://host/pub`, `file://…`); Typst knows only
 * `http://` and `https://` as addresses and takes any other pair of slashes for a comment, which
 * silently takes the rest of the line out of the document. And a web address goes on, for the
 * editor, to the next space; Typst ends its link at the first letter that is not of the basic
 * alphabet (`…/wiki/Köln#Geschichte`), and reads what follows as markup.
 *
 * `textMarks` finds these places, so that what is compiled prints what the editor shows: the
 * export puts a backslash before each in the copy it compiles.
 */

/** Where the parser sees code, math, raw text, a comment, or an address or reference of its own. */
const NOT_TEXT = new Set([
  'Raw',
  'Math',
  'BlockComment',
  'LineComment',
  'CodeLine',
  'CodeBlock',
  'Args',
  'Url',
  'Ref',
  'Label',
  'Escape',
])

const MARKS = /(?<=[\p{L}\p{N}_])@(?=[\p{L}\p{N}_-])|(?<=:)\/\//gu

/** What is markup in the rest of an address, behind the link Typst makes of its start. */
const IN_ADDRESS = /[\\#*_$@<`~[\]]|\/(?=[/*])/g

/** The positions in `doc` of the characters that are text here and markup to Typst, in order. */
export function textMarks(tree: Tree, doc: string): number[] {
  const found: number[] = []
  for (const match of doc.matchAll(MARKS)) found.push(match.index)
  const out: number[] = []
  if (doc.includes('http'))
    tree.iterate({
      enter: (ref) => {
        if (ref.name !== 'Url') return undefined
        const end = linkEnd(doc, ref.from)
        if (end < ref.to)
          for (const match of doc.slice(end, ref.to).matchAll(IN_ADDRESS))
            out.push(end + match.index)
        return false
      },
    })
  if (found.length === 0) return out
  // What the parser reads as something else than text is left as it is.
  for (const at of found) {
    let text = true
    for (let node = tree.resolveInner(at, 1); ;) {
      if (NOT_TEXT.has(node.name) && node.from <= at && at < node.to) {
        text = false
        break
      }
      if (!node.parent) break
      node = node.parent
    }
    if (text) out.push(at)
  }
  return out.sort((a, b) => a - b)
}
