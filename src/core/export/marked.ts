import type { SyntaxNode, Tree } from '@lezer/common'
import { argumentContents } from '../typst/argumentContents'
import { parseTypst } from '../typst/parser'

/**
 * The highlights (`::text::`) of a sheet, for an export: where they stand, also in a caption, a
 * table's cell or the source of a quote, and a sheet without the text that is highlighted.
 */

/** A highlight: from its first mark to behind its last. */
export interface HighlightRange {
  from: number
  to: number
  /** What goes with it when its text is left out: the emphasis or the footnote that holds only it. */
  whole: { from: number; to: number }
}

/** Functions that print nothing of their own: without their words nothing of them is left. */
const EMPTY_WITHOUT_WORDS = new Set([
  'footnote',
  'link',
  'super',
  'sub',
  'smallcaps',
  'emph',
  'strong',
  'quote',
])

/** What stands around a highlight and holds nothing else. */
function wholeOf(text: string, node: SyntaxNode): { from: number; to: number } {
  let whole = { from: node.from, to: node.to }
  for (let parent = node.parent; parent; parent = parent.parent) {
    const { name, firstChild: open, lastChild: close } = parent
    if (name !== 'Emphasis' && name !== 'Strong' && name !== 'Content') break
    if (!open || !close || open.from === close.from) break
    const alone =
      text.slice(open.to, whole.from).trim() === '' &&
      text.slice(whole.to, close.from).trim() === ''
    if (!alone) break
    if (name !== 'Content') {
      whole = { from: parent.from, to: parent.to }
      continue
    }
    const call = parent.parent
    const func = call?.name === 'Expression' ? call.getChild('FuncName') : null
    const called = func ? text.slice(func.from, func.to) : ''
    if (!call || !EMPTY_WITHOUT_WORDS.has(called)) break
    // The label of a quote says what kind it is: alone it would name what stands before it.
    const label = called === 'quote' ? /^[ \t]*<[^<>\s]+>/.exec(text.slice(call.to)) : null
    whole = { from: call.from, to: call.to + (label?.[0].length ?? 0) }
    parent = call
  }
  return whole
}

/** Every highlight of a sheet, in the order of the text. One inside another comes after it. */
export function scanHighlights(text: string, tree: Tree = parseTypst(text)): HighlightRange[] {
  if (!text.includes('::')) return []
  const out: HighlightRange[] = []
  const collect = (source: string, parsed: Tree, base: number): void => {
    parsed.iterate({
      enter: (ref) => {
        if (ref.name !== 'Highlight') return
        const { firstChild: open, lastChild: close } = ref.node
        if (!open || !close || open.from === close.from) return
        const whole = wholeOf(source, ref.node)
        out.push({
          from: base + ref.from,
          to: base + ref.to,
          whole: { from: base + whole.from, to: base + whole.to },
        })
      },
    })
  }
  collect(text, tree, 0)
  // The tree does not read into the arguments of a function.
  for (const piece of argumentContents(text, tree)) {
    const inner = text.slice(piece.from, piece.to)
    if (inner.includes('::')) collect(inner, parseTypst(inner), piece.from)
  }
  return out.sort((a, b) => a.from - b.from || b.to - a.to)
}

/** Stand for a text that was taken out and for a line break in it, while the lines are mended. */
const GONE = '\uFDD0'
const BREAK = '\uFDD1'
/** What keeps a line from being an empty one, which would end the paragraph. Not for the reader. */
const omitted = (breaks: number): string => `/*#omitted${'\n'.repeat(breaks)}*/`

/** What makes a line a heading, or an item of a list. */
const MARKERS = String.raw`(?:(?:[-+/]|\d+\.|=+)[ \t]+)*`
const LINE_START = new RegExp(String.raw`(?:^|\[)[ \t]*${MARKERS}$`)
const ONLY_MARKERS = new RegExp(String.raw`^[ \t]*${MARKERS}(?:[-+/]|\d+\.|=+)?[ \t]*$`)
const EMPTY_HEADING = /^[ \t]*=+[ \t]*(?:<[^<>\s]+>)?[ \t]*$/
const TAKEN_OUT = new RegExp(
  `([ \\t]*)([${GONE}${BREAK}](?:[ \\t]*[${GONE}${BREAK}])*)([ \\t]*)(\\d+(?=\\.(?:[ \\t]|$)))?`,
  'gu',
)
const CLOSES = /^[.,;:!?)\]}…”’“‘»"']/u
const OPENS = /(?:[([{„‚«]|(?:^|\s)["'])$/u
const signs = new RegExp(`[${GONE}${BREAK}]`, 'gu')

/** A line some text was taken out of, with one space where there were two and none before a stop. */
function mended(line: string): string {
  const out = line.replace(
    TAKEN_OUT,
    (all: string, before: string, run: string, after: string, digits = '', at: number) => {
      const breaks = run.replaceAll(GONE, '').replace(/[ \t]/g, '')
      const left = line.slice(0, at).replace(signs, '')
      const right = line.slice(at + all.length)
      if (LINE_START.test(left + before)) {
        // What stands at the start of the line now must not become a heading or an item.
        const marker = digits !== '' || /^(?:[-+/]|=+)(?=[ \t]|$)/.test(right)
        return `${before}${breaks}${digits}${marker ? '\\' : ''}`
      }
      const next = digits + right
      let space = before && after ? ' ' : before || after
      if (next === '' || (after === '' && CLOSES.test(next)) || (!before && OPENS.test(left)))
        space = ''
      // A backslash before a space ends the line; before anything else it would escape it.
      if (left.endsWith('\\') && before) space = ' '
      const joined =
        space === '' && /[@#]\S*$/u.test(left) && /^[\p{L}\p{N}_[(]/u.test(next) ? omitted(0) : ''
      return `${space}${breaks}${joined}${digits}`
    },
  )
  const words = out.replaceAll(BREAK, '')
  if (!ONLY_MARKERS.test(words) && !EMPTY_HEADING.test(words)) return out
  // Nothing of the line is left but what made it a heading or an item: that goes too.
  const breaks = out.length - words.length
  return breaks > 0 ? BREAK.repeat(breaks) : omitted(0)
}

/**
 * The text without what is highlighted in it. Every line keeps its number, a paragraph around it
 * stays one paragraph, and a heading, an item, a footnote or an emphasis with nothing else in it
 * goes as a whole.
 */
export function withoutHighlighted(text: string): string {
  const ranges = scanHighlights(text)
  if (ranges.length === 0) return text
  let out = ''
  let at = 0
  for (const { whole } of ranges) {
    // One inside another is gone with it.
    if (whole.to <= at) continue
    const from = Math.max(at, whole.from)
    const breaks = (text.slice(from, whole.to).match(/\n/g) ?? []).length
    out += text.slice(at, from) + GONE + BREAK.repeat(breaks)
    at = whole.to
  }
  out += text.slice(at)
  return out
    .split('\n')
    .map((line) => {
      if (!line.includes(GONE)) return line
      // The line break of Windows is no text at the end of the line.
      const cr = line.endsWith('\r') ? '\r' : ''
      return mended(cr ? line.slice(0, -1) : line) + cr
    })
    .join('\n')
    .replace(new RegExp(`${BREAK}+`, 'gu'), (run) => omitted(run.length))
}
