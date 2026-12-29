import type { Tree } from '@lezer/common'
import { parseArgs, typstString } from '../typst/args'
import { textMarks } from '../typst/asText'
import { hasWords } from '../typst/captions'
import type { SheetPlaces } from '../cite/marks'
import { CITE_LABEL, CITED_LABEL, noteLabel } from '../cite/marks'
import { citationOverview } from '../typst/citations'
import { DIVIDER_MARKER, scanDividers } from '../typst/dividers'
import { layoutOf, placedMarker } from '../typst/figureLayout'
import { scanFigureGrids, scanFigures } from '../typst/figures'
import { originalOf, scanQuotes } from '../typst/quotes'
import { parseTypst } from '../typst/parser'
import { scanHighlights } from './marked'
import { scanAllCrossRefs } from '../typst/targets'

/**
 * Preprocessing of a sheet for the export. The sheet is changed in a few places
 * and nowhere else, and every change keeps the number of line breaks, so a line in the copy is the
 * same line in the sheet and the compiler's messages map back to it:
 *
 *  - Highlights (`::text::`) are not Typst: their marks are taken out, or they are made
 *    `#highlight[…]`. An export without the highlighted text gets sheets that no longer have it
 *    (`marked.ts`), so nothing in it is counted or cited.
 *  - Comments are Typst comments and print nothing; for a review they become footnotes.
 *  - A reference to a heading becomes a link with the text the app has worked out ("Abschnitt 2.1"),
 *    so it needs no numbering from the template.
 *  - An image path is made absolute from the project (`/assets/a.png`), because the copy lives in
 *    another folder than the sheet.
 *  - A divider (`#divider()`) is not a function Typst knows: it becomes a marker the template draws.
 *  - A figure with a role (the comment behind it says where it stands, `figureLayout.ts`) is put
 *    into a marker that the template sets. Only a figure, or a picture by itself, that stands on
 *    lines of its own: beside text it is set as any other. A grid of figures is put into the marker
 *    in every case, with the role "standard" where it has none: the template makes the grid.
 *  - A figure (a picture, a table, a listing) whose caption has no words is not numbered and prints
 *    no caption: it gets `numbering: none`, in place of its empty caption if it has one. A reference
 *    to it has nothing to name: it is listed as a problem and printed as its label with a question
 *    mark, like an unknown work.
 *  - In an export of a selection, a reference to something in a sheet that is left out prints what
 *    it would say, as text (`selection.ts`).
 *  - A citation of a work the bibliography does not have becomes its key in brackets with a
 *    question mark, in the danger colour ("[unbekannt2000?]"): the compiler would stop the whole
 *    document at it, and the export lists it as a warning anyway.
 *
 * For a template that is not the app's (`standard`) less is changed, since such a template knows
 * nothing of the app: a divider stays Typst's own `#divider()`, a reference to a heading stays
 * Typst's own `@label` (the template numbers the headings, or does not), a figure with a role is
 * set as any other, and the pictures are found in a folder of their own.
 */

export interface PreprocessOptions {
  marks: 'hide' | 'show'
  comments: 'remove' | 'footnote'
  /** The text of a link to the heading with this label, or null when there is no such heading. */
  headingText: (label: string) => string | null
  /** True for a citation key that names no work of the bibliography (and no label of the export). */
  unknownWork?: (key: string) => boolean
  /** True for the label of a figure, a table or a listing whose caption has no words: it has no number. */
  unnumbered?: (label: string) => boolean
  /** True for a label that nothing in the export has: a reference to it stops the compiler. */
  missing?: (label: string) => boolean
  /**
   * The copy is for a template that is not the app's. `root` is where the project's pictures are
   * for the compiler, from its root (`/ezetta`).
   */
  standard?: { root: string }
  /**
   * In an export of a selection: what a reference to something in a sheet that is left out prints
   * (escaped text, no link), or null for a label that is not in such a sheet (`selection.ts`).
   */
  elsewhere?: (label: string, supplement: string | null) => string | null
  /**
   * The sheet's citations are formatted by the app (`cite/document.ts`): each becomes a mark the
   * template sets from the data, and a footnote of the writer's that holds one gets a label, so
   * that another citation can name its number.
   */
  cited?: SheetPlaces
}

export type Problem =
  /**
   * A reference to a heading that no sheet in the export has, to a figure without a caption, or
   * to a label that is nowhere in the export.
   */
  { kind: 'reference'; label: string; line: number }

/**
 * A place the writer left open: a comment, a place that still needs a citation, a citation marked
 * to be checked.
 */
export interface OpenMark {
  kind: 'comment' | 'missing' | 'check'
  line: number
}

export interface Preprocessed {
  text: string
  problems: Problem[]
  /** What the sheet has, for the warnings before an export. */
  counts: { highlights: number; comments: number; missingCitations: number; checks: number }
  /** Where the comments and the citations' marks counted above stand, in the order of the text. */
  open: OpenMark[]
}

interface Edit {
  from: number
  to: number
  insert: string
}

/** Comments the app writes itself (`/*#cite-needed*\/`, `/*#check: …*\/`), which are not for the reader. */
const isMarker = (comment: string): boolean => /^\/\*\s*#/.test(comment)

/**
 * Text for the inside of a content block `[…]`: nothing in it may be read as markup, also not what
 * is markup only where a line begins (a heading's `=`, a list's `+`, the stop of `1.`).
 */
export const escapeContent = (text: string): string =>
  text
    .replace(/[\\#[\]$*_@<>`~/"'-]/g, (c) => `\\${c}`)
    .replace(/^([ \t]*)([=+])/gm, '$1\\$2')
    .replace(/^([ \t]*\d+)\./gm, '$1\\.')

/** The text of a comment without its delimiters. */
function commentText(raw: string): string {
  const text = raw.startsWith('/*')
    ? raw.slice(2, raw.endsWith('*/') ? -2 : undefined)
    : raw.slice(2)
  return text.trim()
}

/** The line breaks of a part that is replaced: they stay, so the lines keep their numbers. */
const breaksIn = (part: string): string => '\n'.repeat((part.match(/\n/g) ?? []).length)

/**
 * A picture's path from the project folder, as a sheet names it (`assets/a.png`, `/assets/a.png`);
 * null for what is no file of the project: an address, or a path that leaves the folder.
 */
export function projectPath(path: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return null
  const parts = path.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return null
  return parts.join('/')
}

/** What is printed for a key or a label that names nothing: itself with a question mark, in the danger colour. */
const unknown = (name: string): string =>
  `#text(fill: rgb("#c9473b"))[\\[${escapeContent(name)}?\\]]`

export function preprocessSheet(
  text: string,
  options: PreprocessOptions,
  parsed: Tree = parseTypst(text),
): Preprocessed {
  const edits: Edit[] = []
  const problems: Problem[] = []
  const counts = { highlights: 0, comments: 0, missingCitations: 0, checks: 0 }
  const open: OpenMark[] = []
  const lineOf = (pos: number): number => text.slice(0, pos).split('\n').length

  // Where the notes are: a footnote cannot hold another one.
  const notes: [number, number][] = []
  parsed.iterate({
    enter: (ref) => {
      if (ref.name !== 'Expression') return undefined
      const name = ref.node.getChild('FuncName')
      if (name && text.slice(name.from, name.to) === 'footnote') notes.push([ref.from, ref.to])
      return undefined
    },
  })
  const inNote = (pos: number): boolean => notes.some(([a, b]) => a < pos && pos < b)

  parsed.iterate({
    enter: (ref) => {
      if (ref.name === 'BlockComment' || ref.name === 'LineComment') {
        const raw = text.slice(ref.from, ref.to)
        if (isMarker(raw)) {
          if (/^\/\*\s*#\s*cite-needed/.test(raw)) {
            counts.missingCitations += 1
            open.push({ kind: 'missing', line: lineOf(ref.from) })
          } else if (/^\/\*\s*#\s*check/.test(raw)) {
            counts.checks += 1
            open.push({ kind: 'check', line: lineOf(ref.from) })
          }
          return false
        }
        counts.comments += 1
        open.push({ kind: 'comment', line: lineOf(ref.from) })
        const body = commentText(raw)
        if (options.comments === 'footnote' && body !== '' && !inNote(ref.from)) {
          // The line breaks around the words (a comment that opens or closes on a line of its own)
          // are not part of the note: they stay in a comment behind it, so the lines keep their numbers.
          const around = breaksIn(raw).slice(breaksIn(body).length)
          edits.push({
            from: ref.from,
            to: ref.to,
            insert: `#footnote[${escapeContent(body)}]${around ? `/*${around}*/` : ''}`,
          })
        }
        return false
      }
      return undefined
    },
  })

  // Also those in a caption or a table's cell, where the marks would be printed as they are written.
  for (const { from, to } of scanHighlights(text, parsed)) {
    counts.highlights += 1
    const show = options.marks === 'show'
    edits.push({ from, to: from + 2, insert: show ? '#highlight[' : '' })
    edits.push({ from: to - 2, to, insert: show ? ']' : '' })
  }

  // Also those in a caption or a table's cell: left as they are, one that leads into a sheet that
  // is not printed, or to a heading without a number, would stop the compiler.
  for (const reference of scanAllCrossRefs(parsed, text)) {
    if (options.unnumbered?.(reference.label)) {
      problems.push({ kind: 'reference', label: reference.label, line: lineOf(reference.from) })
      edits.push({ from: reference.from, to: reference.to, insert: unknown(reference.label) })
      continue
    }
    const away = options.elsewhere?.(reference.label, reference.supplement) ?? null
    if (away !== null) {
      edits.push({ from: reference.from, to: reference.to, insert: away })
      continue
    }
    if (!reference.label.startsWith('sec-')) {
      // Nothing has this label: said before the export. The reference stays as it is, and the
      // compiler stops at it, as at a heading that is not there.
      if (options.missing?.(reference.label))
        problems.push({ kind: 'reference', label: reference.label, line: lineOf(reference.from) })
      continue
    }
    const link = options.headingText(reference.label)
    if (link === null) {
      problems.push({ kind: 'reference', label: reference.label, line: lineOf(reference.from) })
      continue
    }
    const own = reference.supplement !== null && reference.supplement.trim() !== ''
    // Typst's own reference prints what the template's numbering makes of the heading. Words of
    // the writer's own in place of that are a link in every case.
    if (options.standard && !own) continue
    // The writer's own words are markup already; the heading's title is plain text, in which
    // what was code (`#include`) or an escaped character would be read as markup again.
    const shown = own ? (reference.supplement ?? link) : escapeContent(link)
    edits.push({
      from: reference.from,
      to: reference.to,
      insert: `#link(<${reference.label}>)[${shown}]`,
    })
  }

  if (options.unknownWork)
    for (const [key, from, to] of citationOverview(text, parsed).spans)
      if (options.unknownWork(key))
        edits.push({
          from,
          to,
          // The line breaks of a `#cite(…)` over several lines stay, so the lines keep their numbers.
          insert: `${unknown(key)}${breaksIn(text.slice(from, to))}`,
        })

  if (options.cited) {
    for (const cite of options.cited.cites) {
      // A work's bare label where a value stands is written as the citation it means, in brackets.
      const written = cite.label ? `#cite(<${cite.label}>)` : text.slice(cite.from, cite.to)
      const mark = options.standard
        ? // For a template that is not the app's the citation stays, in a box the rules replace.
          `#box[#metadata(${cite.index === null ? 'none' : cite.index})${written}]<${CITED_LABEL}>`
        : `${cite.index === null ? '' : `#metadata(${cite.index})<${CITE_LABEL}>`}${breaksIn(written)}`
      edits.push({ from: cite.from, to: cite.to, insert: cite.label ? `[${mark}]` : mark })
    }
    for (const note of options.cited.notes)
      edits.push({ from: note.at, to: note.at, insert: `<${noteLabel(note.unit)}>` })
  }

  // A figure of any kind whose caption has no words: not numbered, and without the empty caption.
  // `open` and `close` are the parentheses of its arguments.
  const unnumber = (open: number, close: number): void => {
    const args = parseArgs(text, open, close)
    if (args.some((arg) => arg.name === 'numbering')) return
    const caption = args.find((arg) => arg.name === 'caption')
    if (!caption) edits.push({ from: open + 1, to: open + 1, insert: 'numbering: none, ' })
    else if (
      text[caption.valueFrom] === '[' &&
      text[caption.valueTo - 1] === ']' &&
      !hasWords(text.slice(caption.valueFrom + 1, caption.valueTo - 1))
    )
      edits.push({
        from: caption.from,
        to: caption.to,
        insert: `numbering: none${breaksIn(text.slice(caption.from, caption.to))}`,
      })
  }
  parsed.iterate({
    enter: (ref) => {
      if (ref.name !== 'Expression') return undefined
      const name = ref.node.getChild('FuncName')
      const argsNode = ref.node.getChild('Args')
      if (!name || !argsNode || text.slice(name.from, name.to) !== 'figure') return undefined
      unnumber(argsNode.from, argsNode.to - 1)
      return undefined
    },
  })
  // The figures in the cells of a grid, which the tree does not read into. A part of a figure
  // (in a grid with a caption of the whole) has its letter with a caption or without one.
  const grids = scanFigureGrids(parsed, text)
  for (const grid of grids)
    for (const { figure } of grid.cells)
      if (figure.kind === 'figure' && figure.part === null)
        unnumber(text.indexOf('(', figure.from), figure.to - 1)

  if (!options.standard)
    for (const divider of scanDividers(parsed, text))
      edits.push({ from: divider.from, to: divider.to, insert: DIVIDER_MARKER })

  // A figure with a role: the marker opens before it and closes behind its label, so a reference
  // still finds the figure. The comment stays where it is, behind the marker.
  if (!options.standard) {
    // A grid of figures is made by the template, with a role or without one.
    for (const grid of grids) {
      const { open, close } = placedMarker(grid.layout, grid)
      const { labelEnd } = layoutOf(text, grid.to)
      edits.push({ from: grid.from, to: grid.from, insert: open })
      edits.push({ from: labelEnd, to: labelEnd, insert: close })
    }
    const inGrid = new Set(grids.map((grid) => grid.from))
    parsed.iterate({
      enter: (ref) => {
        if (ref.name !== 'Expression') return undefined
        if (inGrid.has(ref.from)) return false
        const name = ref.node.getChild('FuncName')
        const called = name ? text.slice(name.from, name.to) : ''
        if (called !== 'figure' && called !== 'image') return undefined
        const { labelEnd, comment } = layoutOf(text, ref.to)
        if (!comment?.layout) return false
        const lineStart = text.lastIndexOf('\n', ref.from - 1) + 1
        const nl = text.indexOf('\n', comment.to)
        const alone =
          text.slice(lineStart, ref.from).trim() === '' &&
          text.slice(comment.to, nl < 0 ? text.length : nl).trim() === ''
        if (!alone) return false
        const { open, close } = placedMarker(comment.layout)
        edits.push({ from: ref.from, to: ref.from, insert: open })
        edits.push({ from: labelEnd, to: labelEnd, insert: close })
        return false
      },
    })
  }

  // A translation belongs to the block quote right before it, which the template sets it with; one
  // with no such quote loses its label and prints as the block quote it is.
  const quotes = scanQuotes(parsed, text)
  for (const quote of quotes)
    if (quote.translation && !originalOf(text, quotes, quote))
      edits.push({ from: quote.to, to: quote.end, insert: '' })

  for (const figure of scanFigures(parsed, text)) {
    if (figure.empty) continue // a placeholder frame has no path, and prints as it is
    if (options.standard) {
      const path = projectPath(figure.path)
      if (path !== null)
        edits.push({
          from: figure.pathFrom,
          to: figure.pathTo,
          insert: typstString(`${options.standard.root}/${path}`),
        })
      continue
    }
    if (figure.path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(figure.path)) continue
    edits.push({
      from: figure.pathFrom,
      to: figure.pathTo,
      insert: `"/${figure.path.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`,
    })
  }

  // What is text in the editor is text in the document: an e-mail address is no reference, and
  // an address with two slashes no comment.
  for (const at of textMarks(parsed, text)) edits.push({ from: at, to: at, insert: '\\' })

  // A comment inside a note stays what it is, and an edit that overlaps an earlier one is dropped
  // (a reference inside a comment that became a footnote, a highlight mark inside a link).
  edits.sort((a, b) => a.from - b.from || a.to - b.to)
  const kept: Edit[] = []
  for (const edit of edits) {
    const last = kept.at(-1)
    if (last && edit.from < last.to) continue
    kept.push(edit)
  }
  let out = ''
  let at = 0
  for (const edit of kept) {
    out += text.slice(at, edit.from) + edit.insert
    at = edit.to
  }
  out += text.slice(at)
  return { text: out, problems, counts, open }
}
