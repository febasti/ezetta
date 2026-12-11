import { syntaxTree } from '@codemirror/language'
import { Facet, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { isSafeRelativePath } from '@core/project/paths'
import { scanFigureGrids, scanFigures } from '@core/typst/figures'
import type { Figure, FigureGrid } from '@core/typst/figures'
import type { FigureRole } from '@core/typst/figureLayout'
import { fullTree, sourceText } from './source'

export interface FigureConfig {
  /** Numbered figures in the sheets before this one, so numbering runs on across the project. */
  offset: number
  /** The word before the number ("Abbildung", "Figure"): the language of the text, not of the UI. */
  supplement: string
  /** The mark after the number of the caption: ":" in "Abbildung 1:". */
  separator: string
  /** The paper of the document: a picture over a whole page is drawn in its shape. */
  page: { width: number; height: number }
  labels: {
    aria: (supplement: string, number: number, caption: string) => string
    ariaPlain: (caption: string) => string
    missing: (path: string) => string
    invalid: (path: string) => string
    /** The notice in a figure that has no image yet. */
    empty: string
    chooseImage: string
    replaceImage: string
    captionPlaceholder: string
    captionInvalid: string
    /** The name of the tools over the image, and of the group of widths in them. */
    tools: string
    width: string
    widthOf: (value: string) => string
    /** The name of the tool that says where the figure stands on the page, and of each role. */
    role: string
    roleName: (role: FigureRole | null) => string
    /** What a picture over a whole page says of itself: it is dragged to choose the part that stays. */
    cut: string
    /** The tool of a figure that puts another picture beside it: the two become a grid. */
    beside: string
    /** A grid of figures: its name for screen readers, its tools, and the caption of the whole. */
    grid: {
      aria: (count: number) => string
      tools: string
      add: string
      fewerColumns: string
      moreColumns: string
      level: string
      moveBack: string
      moveOn: string
      remove: string
      captionPlaceholder: string
    }
  }
  /**
   * Set where the text is read only (the continuous view): a click on an image opens the sheet, and
   * the figures have no tools and no caption field.
   */
  onOpen?: (view: EditorView, from: number) => void
  /** Asks for an image file and puts it in the figure that starts at `from` (the first or another one). */
  pick: (view: EditorView, from: number) => void
  /** Shows the roles at `anchor` for the figure that starts at `from`, with its own one marked. */
  pickRole: (
    view: EditorView,
    from: number,
    current: FigureRole | null,
    anchor: HTMLElement,
  ) => void
  /**
   * Asks for an image file and puts it beside the figure that starts at `from`, which becomes a
   * grid with it, or into the grid that starts there.
   */
  pickBeside: (view: EditorView, from: number) => void
  /** Shows the roles a grid takes at `anchor`, for the grid that starts at `from`. */
  pickGridRole: (
    view: EditorView,
    from: number,
    current: FigureRole | null,
    anchor: HTMLElement,
  ) => void
}

const DEFAULT_CONFIG: FigureConfig = {
  offset: 0,
  supplement: 'Abbildung',
  separator: ':',
  page: { width: 21, height: 29.7 },
  labels: {
    aria: (supplement, number, caption) => `${supplement} ${number}: ${caption}`,
    ariaPlain: (caption) => caption,
    missing: (path) => path,
    invalid: (path) => path,
    empty: '',
    chooseImage: '',
    replaceImage: '',
    captionPlaceholder: '',
    captionInvalid: '',
    tools: '',
    width: '',
    widthOf: (value) => value,
    role: '',
    roleName: (role) => role ?? '',
    cut: '',
    beside: '',
    grid: {
      aria: (count) => String(count),
      tools: '',
      add: '',
      fewerColumns: '',
      moreColumns: '',
      level: '',
      moveBack: '',
      moveOn: '',
      remove: '',
      captionPlaceholder: '',
    },
  },
  pick: () => undefined,
  pickRole: () => undefined,
  pickBeside: () => undefined,
  pickGridRole: () => undefined,
}

export const figureConfig = Facet.define<Partial<FigureConfig>, FigureConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as FigureConfig,
})

/** A figure of the sheet, with the number it shows (only a figure whose caption has words has one). */
export interface FigureView extends Figure {
  number: number | null
}

/**
 * A grid of figures of the sheet. With a caption of the whole that has words it is one figure,
 * with a number of its own; its cells are then the parts of it, which have letters.
 */
export interface GridView extends Omit<FigureGrid, 'cells'> {
  number: number | null
  cells: { from: number; to: number; figure: FigureView }[]
}

interface Pictures {
  figures: readonly FigureView[]
  grids: readonly GridView[]
}

/** What the last states hold: the figures and the grids are two fields over one reading. */
const computed = new WeakMap<EditorState, Pictures>()

function compute(state: EditorState): Pictures {
  const known = computed.get(state)
  if (known) return known
  const tree = fullTree(state)
  const doc = sourceText(state)
  const { offset } = state.facet(figureConfig)
  let count = offset
  // A figure in parts is counted where it starts: before its cells, which come first in the text.
  const numbers = new Map<number, number | null>()
  const wholes = new Map(scanFigureGrids(tree, doc).map((grid) => [grid.from, grid]))
  const figures = scanFigures(tree, doc).map((figure): FigureView => {
    const grid = figure.cell ? wholes.get(figure.cell.grid) : undefined
    if (grid && !numbers.has(grid.from))
      numbers.set(grid.from, grid.group?.numbered ? ++count : null)
    return { ...figure, number: figure.numbered ? ++count : null }
  })
  const byStart = new Map(figures.map((figure) => [figure.from, figure]))
  const grids = [...wholes.values()].map((grid): GridView => ({
    ...grid,
    number: numbers.get(grid.from) ?? null,
    cells: grid.cells.map((cell) => ({ ...cell, figure: byStart.get(cell.figure.from)! })),
  }))
  const found = { figures, grids }
  computed.set(state, found)
  return found
}

/** The images of the document, rebuilt when the text, the syntax, or the numbering changes. */
export const figureField = StateField.define<readonly FigureView[]>({
  create: (state) => compute(state).figures,
  update(value, tr) {
    const changed =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.facet(figureConfig) !== tr.startState.facet(figureConfig)
    return changed ? compute(tr.state).figures : value
  },
})

/** The grids of figures of the document, rebuilt with the images. */
export const figureGridField = StateField.define<readonly GridView[]>({
  create: (state) => compute(state).grids,
  update(value, tr) {
    const changed =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.facet(figureConfig) !== tr.startState.facet(figureConfig)
    return changed ? compute(tr.state).grids : value
  },
})

/**
 * The address of a project image for an <img>. The path must be a plain relative path inside the
 * project; anything else gets no address, so the widget shows a notice instead of loading it. The
 * main process checks again, and only ever serves image files from inside the open project.
 */
export function assetUrl(path: string): string | null {
  if (path === '' || !isSafeRelativePath(path)) return null
  return `project-asset://project/${path.split('/').map(encodeURIComponent).join('/')}`
}
