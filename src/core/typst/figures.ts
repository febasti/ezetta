import type { SyntaxNode, Tree } from '@lezer/common'
import { callIn, parseArgs, skipGroup, stringValue, typstString } from './args'
import { fitsIn } from './fits'
import { hasWords } from './captions'
import { endWithLayout, layoutAt, layoutBehind } from './figureLayout'
import type { FigureLayout } from './figureLayout'
import { plainText } from './footnotes'
import { newId } from './ids'
import { parseTypst } from './parser'

/**
 * Images. Three forms are understood, and only these are shown as images:
 *
 *   `#figure(image("assets/a.png", width: 80%), caption: [Text]) <fig-a>`   a numbered figure
 *   `#image("assets/a.png", width: 50%)`                                      a bare block image
 *   `#box(image("assets/icon.png", height: 1em))`                             an image in the text
 *
 * A figure whose image is not chosen yet holds a plain frame instead, as a placeholder that Typst
 * prints as an empty box (and numbers like any figure):
 *
 *   `#figure(rect(width: 100%, height: 6cm), caption: [Text]) <fig-k4x9tm>`
 *
 * Anything else, such as a figure holding a table or an image with a computed path, stays visible
 * as source. Arguments the app has no field for are kept when a figure is edited.
 *
 * Figures stand side by side in a grid, on lines of its own, each in a cell in brackets:
 *
 *   #grid(
 *     columns: 2,
 *     [#figure(image("assets/a.png"), caption: [Text]) <fig-a>],
 *     [#figure(image("assets/b.png"), caption: [Text]) <fig-b>],
 *   )
 *
 * Each is a figure like any other, with its own number. With a caption of the whole, the grid is
 * one figure and its cells are the parts of it, which have letters: "Abbildung 3", with (a) and (b).
 *
 *   #figure(caption: [Text])[#grid(
 *     columns: (3fr, 2fr),
 *     [#figure(image("assets/a.png"), caption: [Text]) <fig-a>],
 *     [#figure(image("assets/b.png"), caption: []) <fig-b>],
 *   )] <fig-ab>
 *
 * The columns are `auto`, one for each (`(auto, auto)`: in every row the pictures are equally high,
 * each as wide as its shape asks, and the row fills the width), a number (equally wide), or shares
 * of the width (`fr`). Only this is read as a grid of figures: a `grid` with `columns` and no other named argument, whose cells each hold one
 * figure or one picture by itself. The writing side is `figureGrids.ts`.
 */

export type FigureKind = 'figure' | 'image' | 'inline'

export interface Figure {
  kind: FigureKind
  /**
   * Extent of the expression, and of the expression plus what belongs to it right after it: a
   * `<label>` and the comment that says where the figure stands (`figureLayout.ts`).
   */
  from: number
  to: number
  end: number
  /** The figure's identity: its label, made when the figure is placed and never derived from the file. */
  label: string | null
  /** True for a placeholder: the figure has no image yet (and `path` is empty). */
  empty: boolean
  /** The image path as written, relative to the project. */
  path: string
  /** Where the path's string literal is, quotes included (the export makes it absolute). For a
   * placeholder: the frame that stands in for the image. */
  pathFrom: number
  pathTo: number
  width: string | null
  height: string | null
  alt: string | null
  /** The caption's text without markup, and the extent of what is between its brackets. */
  caption: { from: number; to: number; text: string } | null
  /** A figure whose caption has words: it is numbered, and a reference can point at it. */
  numbered: boolean
  /** Where it stands on the page, if its comment says so: null for a standard figure. */
  layout: FigureLayout | null
  /** In a grid of figures: where the grid starts, and the figure's place among its cells. */
  cell: { grid: number; index: number } | null
  /**
   * The figure's place among the parts of a figure with parts (0 is "a"), null for any other. A
   * part has a letter in place of a number, so `numbered` is false, but a reference can point at it.
   */
  part: number | null
}

/** A grid of figures: figures side by side, or (with a caption of the whole) one figure in parts. */
export interface FigureGrid {
  /**
   * Extent of the whole: the grid, or the figure around it; `end` is with what belongs to it right
   * after it, the figure's `<label>` and the comment that says where it stands.
   */
  from: number
  to: number
  end: number
  /** The `#grid(…)` itself, and its parentheses. */
  inner: { from: number; to: number; open: number; close: number }
  /** Each column's share of the width: all 1 for columns equally wide. */
  shares: number[]
  /**
   * The columns are `auto`: the pictures of a row are equally high, each as wide as its shape
   * asks, and the shares say only how many stand in a row.
   */
  level: boolean
  /** The cells in order: what stands between the brackets of each, and the figure it is. */
  cells: { from: number; to: number; figure: Figure }[]
  /**
   * The figure around the grid, which gives it a caption of the whole. Only with words in that
   * caption (`numbered`) is the grid one figure, and its cells the parts of it.
   */
  group: {
    label: string | null
    caption: { from: number; to: number; text: string }
    numbered: boolean
  } | null
  /** Where it stands on the page, if its comment says so. */
  layout: FigureLayout | null
}

const LABEL = /^[ \t]*<([\p{L}\p{N}_:.-]+)>/u

interface ImageCall {
  path: string
  pathFrom: number
  pathTo: number
  width: string | null
  height: string | null
  alt: string | null
}

/** Reads `image("path", width: …, height: …, alt: "…")` from a value, or null for anything else. */
function readImage(doc: string, from: number, to: number): ImageCall | null {
  const call = callIn(doc, from, to)
  if (!call || call.name !== 'image') return null
  const args = parseArgs(doc, call.open, call.close)
  const first = args.find((a) => a.name === null)
  const path = first ? stringValue(doc, first.valueFrom, first.valueTo) : null
  if (path === null) return null
  const named = (name: string): string | null => {
    const arg = args.find((a) => a.name === name)
    return arg ? doc.slice(arg.valueFrom, arg.valueTo) : null
  }
  const alt = args.find((a) => a.name === 'alt')
  return {
    path,
    pathFrom: first!.valueFrom,
    pathTo: first!.valueTo,
    width: named('width'),
    height: named('height'),
    alt: alt ? stringValue(doc, alt.valueFrom, alt.valueTo) : null,
  }
}

/** What a placeholder frame reads as: no path, no sizes. */
const placeholderOf = (from: number, to: number): ImageCall => ({
  path: '',
  pathFrom: from,
  pathTo: to,
  width: null,
  height: null,
  alt: null,
})

/**
 * Reads the call `name(…)` whose parentheses are at `open` and `close` as a figure, a picture or a
 * picture in the text; `from` is where its expression starts (the hash). Null for anything else.
 */
function readFigure(
  doc: string,
  name: string,
  from: number,
  open: number,
  close: number,
  inCell = false,
): Figure | null {
  if (name !== 'figure' && name !== 'image' && name !== 'box') return null
  const to = close + 1
  const args = parseArgs(doc, open, close)

  let image: ImageCall | null = null
  let empty = false
  let kind: FigureKind
  if (name === 'image') {
    image = readImage(doc, open - name.length, to)
    kind = 'image'
  } else {
    kind = name === 'figure' ? 'figure' : 'inline'
    for (const arg of args) {
      if (arg.name !== null) continue
      image = readImage(doc, arg.valueFrom, arg.valueTo)
      if (!image && kind === 'figure' && callIn(doc, arg.valueFrom, arg.valueTo)?.name === 'rect') {
        image = placeholderOf(arg.valueFrom, arg.valueTo)
        empty = true
      }
      if (image) break
    }
  }
  if (!image) return null

  let caption: Figure['caption'] = null
  const captionArg = kind === 'figure' ? args.find((a) => a.name === 'caption') : undefined
  if (captionArg && doc[captionArg.valueFrom] === '[' && doc[captionArg.valueTo - 1] === ']') {
    const captionFrom = captionArg.valueFrom + 1
    const captionTo = captionArg.valueTo - 1
    const inner = doc.slice(captionFrom, captionTo)
    caption = {
      from: captionFrom,
      to: captionTo,
      text: plainText(parseTypst(inner), inner, 0, inner.length),
    }
  }
  // A caption that is not a content block (a variable, say) is taken to have words.
  const numbered =
    kind === 'figure' &&
    captionArg !== undefined &&
    (caption === null || hasWords(doc.slice(caption.from, caption.to)))
  const label = kind === 'inline' ? null : LABEL.exec(doc.slice(to, to + 120))
  const labelEnd = to + (label ? label[0].length : 0)
  return {
    kind,
    from,
    to,
    // A figure in a grid has no place of its own on the page: the grid has.
    end: kind === 'inline' ? to : inCell ? labelEnd : endWithLayout(doc, labelEnd),
    label: label ? label[1]! : null,
    empty,
    ...image,
    caption,
    numbered,
    layout: kind === 'inline' || inCell ? null : layoutBehind(doc, to),
    cell: null,
    part: null,
  }
}

const CALL = /^#([\p{L}_][\p{L}\p{N}_.-]*)\(/u
/** The most columns a grid of figures has. */
export const MAX_GRID_COLUMNS = 12

/**
 * The columns' shares of the width, as the `columns` of a grid name them, and whether they are
 * `auto` (the pictures of a row equally high); null for other columns.
 */
function readShares(
  doc: string,
  from: number,
  to: number,
): { shares: number[]; level: boolean } | null {
  const value = doc.slice(from, to)
  if (/^\d+$/.test(value)) {
    const count = Number(value)
    return count >= 1 && count <= MAX_GRID_COLUMNS
      ? { shares: Array<number>(count).fill(1), level: false }
      : null
  }
  if (!value.startsWith('(') || skipGroup(doc, from, to) !== to) return null
  const tracks = parseArgs(doc, from, to - 1).map((arg) => doc.slice(arg.from, arg.to))
  if (tracks.length < 1 || tracks.length > MAX_GRID_COLUMNS) return null
  if (tracks.every((track) => track === 'auto')) return { shares: tracks.map(() => 1), level: true }
  const shares = tracks.map((track) => {
    const share = /^(\d+(?:\.\d+)?)fr$/.exec(track)
    return share ? Number(share[1]) : 0
  })
  return shares.every((share) => share > 0) ? { shares, level: false } : null
}

/** The figure, or the picture by itself, that is all a cell `[…]` holds; null for any other cell. */
function readCell(doc: string, from: number, to: number): Figure | null {
  let start = from
  while (start < to && /\s/.test(doc[start]!)) start += 1
  const call = CALL.exec(doc.slice(start, to))
  if (!call || (call[1] !== 'figure' && call[1] !== 'image')) return null
  const open = start + call[0].length - 1
  const after = skipGroup(doc, open, to)
  if (after < 0) return null
  const figure = readFigure(doc, call[1], start, open, after - 1, true)
  if (!figure || doc.slice(figure.end, to).trim() !== '') return null
  return figure
}

const lineStart = (doc: string, at: number): number => doc.lastIndexOf('\n', at - 1) + 1
const lineEnd = (doc: string, at: number): number => {
  const next = doc.indexOf('\n', at)
  return next < 0 ? doc.length : next
}

/** The grid of figures that the expression `node` (a call of `grid`) is, or null. */
function readGrid(doc: string, node: SyntaxNode): FigureGrid | null {
  const argsNode = node.getChild('Args')
  if (!argsNode || argsNode.to !== node.to) return null
  const inner = { from: node.from, to: node.to, open: argsNode.from, close: argsNode.to - 1 }
  let shares: number[] = [1]
  let level = false
  const cells: FigureGrid['cells'] = []
  for (const arg of parseArgs(doc, inner.open, inner.close)) {
    if (arg.name === 'columns') {
      const read = readShares(doc, arg.valueFrom, arg.valueTo)
      if (!read) return null
      ;({ shares, level } = read)
    } else if (arg.name !== null) return null
    else {
      if (doc[arg.from] !== '[' || skipGroup(doc, arg.from, arg.to) !== arg.to) return null
      const figure = readCell(doc, arg.from + 1, arg.to - 1)
      if (!figure) return null
      cells.push({ from: arg.from + 1, to: arg.to - 1, figure })
    }
  }
  if (cells.length === 0) return null

  // The figure around the grid: `#figure(caption: […])[#grid(…)]`, with nothing else in it.
  let group: FigureGrid['group'] = null
  let [from, to, labelled] = [node.from, node.to, 0]
  const content = node.parent
  if (content && content.name !== 'Document') {
    const figure = content.parent
    if (content.name !== 'Content' || figure?.name !== 'Expression') return null
    const name = figure.getChild('FuncName')
    const args = figure.getChild('Args')
    if (!name || !args || doc.slice(name.from, name.to) !== 'figure' || content.to !== figure.to)
      return null
    const marks = content.getChildren('ContentMark')
    if (marks.length !== 2) return null
    if (doc.slice(marks[0]!.to, node.from).trim() !== '') return null
    if (doc.slice(node.to, marks[1]!.from).trim() !== '') return null
    const parsed = parseArgs(doc, args.from, args.to - 1)
    if (parsed.some((arg) => arg.name === null)) return null
    const caption = parsed.find((arg) => arg.name === 'caption')
    if (!caption || doc[caption.valueFrom] !== '[' || doc[caption.valueTo - 1] !== ']') return null
    const captionFrom = caption.valueFrom + 1
    const captionTo = caption.valueTo - 1
    const words = doc.slice(captionFrom, captionTo)
    const label = LABEL.exec(doc.slice(figure.to, figure.to + 120))
    labelled = label ? label[0].length : 0
    group = {
      label: label ? label[1]! : null,
      caption: {
        from: captionFrom,
        to: captionTo,
        text: plainText(parseTypst(words), words, 0, words.length),
      },
      numbered: hasWords(words),
    }
    ;[from, to] = [figure.from, figure.to]
  }
  const end = endWithLayout(doc, to + labelled)
  // On lines of its own.
  if (doc.slice(lineStart(doc, from), from).trim() !== '') return null
  if (doc.slice(end, lineEnd(doc, end)).trim() !== '') return null

  const lettered = group?.numbered === true
  cells.forEach((cell, index) => {
    cell.figure.cell = { grid: from, index }
    if (lettered) {
      cell.figure.part = index
      cell.figure.numbered = false
    }
  })
  const layout = group ? layoutBehind(doc, to) : (layoutAt(doc, to)?.layout ?? null)
  return { from, to, end, inner, shares, level, cells, group, layout }
}

interface Pictures {
  figures: Figure[]
  grids: FigureGrid[]
}

/** What the last scans found, by the tree they read: the figures and the grids are asked for apart. */
const scanned = new WeakMap<Tree, { doc: string; found: Pictures }>()

function scanPictures(tree: Tree, doc: string): Pictures {
  const known = scanned.get(tree)
  if (known && known.doc === doc) return known.found
  const found: Pictures = { figures: [], grids: [] }
  tree.iterate({
    enter: (ref) => {
      if (ref.name !== 'Expression') return undefined
      const node = ref.node
      const nameNode = node.getChild('FuncName')
      const argsNode = node.getChild('Args')
      const name = nameNode ? doc.slice(nameNode.from, nameNode.to) : ''
      if (name === 'footnote') return false // images in a note are not shown
      if (!nameNode || !argsNode) return undefined
      if (name === 'grid') {
        const grid = readGrid(doc, node)
        if (!grid) return undefined
        found.grids.push(grid)
        for (const cell of grid.cells) found.figures.push(cell.figure)
        return false
      }
      // Only a call that ends with its parentheses: a label and a comment behind it are its own.
      if (argsNode.to !== node.to) return undefined
      const figure = readFigure(doc, name, node.from, argsNode.from, argsNode.to - 1)
      if (!figure) return undefined
      found.figures.push(figure)
      return false
    },
  })
  scanned.set(tree, { doc, found })
  return found
}

/** The images of a text, in order: those that stand by themselves and those in a grid (`cell`). */
export const scanFigures = (tree: Tree, doc: string): Figure[] =>
  scanPictures(tree, doc).figures.slice()

/** The grids of figures of a text, in order. Their cells hold the figures `scanFigures` gives. */
export const scanFigureGrids = (tree: Tree, doc: string): FigureGrid[] =>
  scanPictures(tree, doc).grids

// --- writing --------------------------------------------------------------------------------------

export interface FigureOptions {
  /** The image's path; empty for a placeholder (a figure whose image is not chosen yet). */
  path: string
  width?: string | null
  height?: string | null
  alt?: string | null
  caption?: string | null
  label?: string | null
}

/** Source for a new image, in one of the forms above. */
export function figureSource(kind: FigureKind, options: FigureOptions): string {
  const extras = [
    options.width ? `width: ${options.width}` : '',
    options.height ? `height: ${options.height}` : '',
    options.alt ? `alt: ${typstString(options.alt)}` : '',
  ].filter(Boolean)
  const image = `image(${[typstString(options.path), ...extras].join(', ')})`
  if (kind === 'inline') return `#box(${image})`
  if (kind === 'image') return `#${image}`
  const label = options.label ? ` <${options.label}>` : ''
  const body = options.path === '' ? PLACEHOLDER : image
  return `#figure(\n  ${body},\n  caption: [${options.caption ?? ''}],\n)${label}`
}

/** The frame that stands in for an image that is not chosen yet. */
export const PLACEHOLDER = 'rect(width: 100%, height: 6cm)'

/** The id of a new figure (`fig-k4x9tm`); see `newId`. */
export const newFigureId = (doc: string, random?: () => number): string => newId('fig', doc, random)

export interface FigurePatch {
  width?: string | null
  height?: string | null
  alt?: string | null
  /** The caption's source text (what goes between the brackets). */
  caption?: string | null
}

export interface TextEdit {
  from: number
  to: number
  insert: string
}

/** Sets, changes, or removes the named argument of the list `( … )` at `open` to `close`. */
export function setNamed(
  doc: string,
  open: number,
  close: number,
  name: string,
  value: string | null,
): TextEdit | null {
  const args = parseArgs(doc, open, close)
  const index = args.findIndex((a) => a.name === name)
  const existing = args[index]
  if (existing) {
    if (value !== null) return { from: existing.valueFrom, to: existing.valueTo, insert: value }
    const next = args[index + 1]
    const previous = args[index - 1]
    if (next) return { from: existing.from, to: next.from, insert: '' }
    if (previous) return { from: previous.to, to: existing.to, insert: '' }
    return { from: existing.from, to: existing.to, insert: '' }
  }
  if (value === null) return null
  const last = args[args.length - 1]
  if (!last) return { from: open + 1, to: open + 1, insert: `${name}: ${value}` }
  if (doc.slice(open, close).includes('\n')) {
    const lineStart = doc.lastIndexOf('\n', last.from) + 1
    const indent = /^[ \t]*/.exec(doc.slice(lineStart, last.from))![0]
    return { from: last.to, to: last.to, insert: `,\n${indent}${name}: ${value}` }
  }
  return { from: last.to, to: last.to, insert: `, ${name}: ${value}` }
}

const quoteValue = (value: string | null): string | null =>
  value === null ? null : typstString(value)

/**
 * Applies the changes to one figure and returns the smallest single edit that does it. Only the
 * arguments named in `patch` change. A caption that does not fit its brackets (`fitsIn`) is
 * refused (null).
 */
export function updateFigure(doc: string, figure: Figure, patch: FigurePatch): TextEdit | null {
  if (patch.caption != null && !fitsIn('content', patch.caption)) return null
  let text = doc
  const start = figure.from
  const find = (source: string): Figure | undefined =>
    scanFigures(parseTypst(source), source).find((f) => f.from === start)

  const apply = (edit: TextEdit | null): void => {
    if (edit) text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
  }
  const image = (name: string, value: string | null): void => {
    const current = find(text)
    if (!current) return
    const expression = text.slice(current.from, current.to)
    const argsOpen = expression.indexOf('(')
    const outer = parseArgs(text, current.from + argsOpen, current.to - 1)
    const call =
      current.kind === 'image'
        ? { open: current.from + argsOpen, close: current.to - 1 }
        : outer
            .map((a) => (a.name === null ? callIn(text, a.valueFrom, a.valueTo) : null))
            .find((c) => c?.name === 'image')
    if (call) apply(setNamed(text, call.open, call.close, name, value))
  }

  if ('width' in patch) image('width', patch.width ?? null)
  if ('height' in patch) image('height', patch.height ?? null)
  if ('alt' in patch) image('alt', quoteValue(patch.alt ?? null))
  if ('caption' in patch && figure.kind === 'figure') {
    const current = find(text)
    if (current) {
      const argsOpen = text.indexOf('(', current.from)
      apply(
        setNamed(
          text,
          argsOpen,
          current.to - 1,
          'caption',
          patch.caption == null ? null : `[${patch.caption}]`,
        ),
      )
    }
  }
  if (text === doc) return null
  // Trim what is the same at both ends, so the edit is as small as it can be.
  let from = 0
  while (from < doc.length && from < text.length && doc[from] === text[from]) from += 1
  let endOld = doc.length
  let endNew = text.length
  while (endOld > from && endNew > from && doc[endOld - 1] === text[endNew - 1]) {
    endOld -= 1
    endNew -= 1
  }
  return { from, to: endOld, insert: text.slice(from, endNew) }
}

/**
 * The edit that gives a figure another image, or its first one. The path (or, for a placeholder,
 * the frame) is the only text that changes: the label, the caption, and the other arguments stay,
 * so references to the figure stay correct. A first image gets the default width.
 */
export function replaceFigureImage(figure: Figure, path: string, width?: string): TextEdit {
  const call = `image(${[typstString(path), ...(figure.empty && width ? [`width: ${width}`] : [])].join(', ')})`
  return figure.empty
    ? { from: figure.pathFrom, to: figure.pathTo, insert: call }
    : { from: figure.pathFrom, to: figure.pathTo, insert: typstString(path) }
}
