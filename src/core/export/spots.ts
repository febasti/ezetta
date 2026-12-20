import { elementById } from './elements'
import { lengthPt, linesAt, spaceAfter } from './lengths'
import type { PageSize, SpotPage } from './lengths'
import type { ResolvedStyle } from './style'

/**
 * Where every element of a template stands on the compiled pages: a box around each heading, each
 * caption, each row of a table, each place of a header. The template editor needs it to say what is
 * under the pointer, to lead to an element and to draw a distance where it is.
 *
 * Typst itself says only where an element starts. The engine therefore puts an invisible mark before
 * and after each (`spot` in `templates/engine.typ`), only for this question and never in the pages
 * that are shown or exported; `SPOTS_QUERY` asks for them, and `readSpots` makes boxes of them.
 * What the marks cannot say is counted from the style: the end of a paragraph, whose mark may
 * already stand at what follows it, or the height of a line around its baseline.
 */

/** The input that has the engine put the marks in. */
export const SPOTS_INPUT = 'ezetta-spots=on'

/** Typst code that lists the marks and the page as the engine counted it out, for `typst eval --in`. */
export const SPOTS_QUERY = `(marks: query(<ezetta-spot>).map(m => { let p = m.location().position(); (..m.value, page: p.page, px: p.x.pt(), py: p.y.pt()) }), page: query(<ezetta-geometry>).map(m => m.value))`

/** An element where it stands: its box on the page, in points from the page's top left corner. */
export interface Spot {
  /** The element of the template. */
  element: string
  /**
   * What it is found by: the element, or a part of one that is no element of its own (a row of a
   * table: `table/head`, `table/row`, `table/sub`, `table/foot`).
   */
  key: string
  /** Counted from 1. */
  page: number
  x0: number
  y0: number
  x1: number
  y1: number
  /** The size of its type. */
  em: number
  /** Its place in the order of the document; the boxes of one thing over several pages share it. */
  order: number
  /** It goes on here from the page before (or the line before). */
  more?: true
  /** It stands in a line of the text. */
  inline?: true
  /** A list in a list, or an entry of the list of works: there for the distances, not to be chosen. */
  inner?: true
  /** The whole row of a header or a footer, around its three places. */
  row?: true
  /** Which place of a header or a footer it is, and whether nothing stands there. */
  slot?: 'left' | 'center' | 'right'
  empty?: true
  /** A paragraph of the text: whether another follows it, and whether one is right before it. */
  follows?: true
  led?: true
  /** A cell of the table, for the space inside it. */
  cell?: { x0: number; y0: number; x1: number; y1: number }
}

export interface Spots {
  page: SpotPage
  list: Spot[]
}

/** A mark of the engine's: `a` before a thing, `z` after it, `h` its height. */
interface Mark {
  id: string
  s: string
  page: number
  px: number
  py: number
  em?: number
  w?: number
  h?: number
  n?: number
  p?: string
  y?: number
}
interface Pair {
  id: string
  a: Mark
  z: Mark
  i: number
  j: number
  depth: number
}

const number = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function pageOf(value: unknown): SpotPage | null {
  const g: unknown = Array.isArray(value) ? value[0] : null
  if (!record(g)) return null
  const keys = ['w', 'h', 'em', 'top', 'bottom', 'inside', 'outside', 'notes', 'notes-gap', 'cols']
  if (![...keys, 'col-gap', 'leading'].every((key) => number(g[key]))) return null
  const of = (key: string): number => g[key] as number
  const heads = g['heads']
  const headsGap = g['heads-gap']
  return {
    width: of('w'),
    height: of('h'),
    facing: g['facing'] === true,
    em: of('em'),
    top: of('top'),
    bottom: of('bottom'),
    inside: of('inside'),
    outside: of('outside'),
    hasNotes: g['has-notes'] === true,
    notes: of('notes'),
    notesGap: of('notes-gap'),
    headings: number(heads) ? heads : 0,
    headingsGap: number(headsGap) ? headsGap : 0,
    headingsOutside: g['heads-outer'] === true,
    columns: of('cols'),
    columnGap: of('col-gap'),
    leading: of('leading'),
    textFrom: 1,
  }
}

const marksOf = (value: unknown): Mark[] =>
  Array.isArray(value)
    ? (value as unknown[]).filter(
        (m): m is Mark & Record<string, unknown> =>
          record(m) &&
          typeof m['id'] === 'string' &&
          typeof m['s'] === 'string' &&
          number(m['page']) &&
          number(m['px']) &&
          number(m['py']),
      )
    : []

/** What stands in a line of the text: its box is the line's height around the baseline. */
const INLINE: ReadonlySet<string> = new Set([
  'code_inline',
  'link',
  'references',
  'citations',
  'highlight',
  'quote_inline',
  'terms_term',
  'number_gap',
])
const CAPTIONS: ReadonlySet<string> = new Set(['figure_caption', 'table_caption', 'code_caption'])
const LISTINGS =
  /^(contents|list_of_figures|list_of_tables|list_of_listings|list_of_short_forms|bibliography)$/
/** How far type reaches over and under its baseline, in em. */
const UP = 0.78
const DOWN = 0.24

/** The marks by pairs, in the order of the document; what is not closed is left out. */
function pairsOf(marks: readonly Mark[]): Pair[] {
  const open = new Map<string, { a: Mark; i: number }[]>()
  const pairs: Pair[] = []
  marks.forEach((m, j) => {
    const stack = open.get(m.id) ?? []
    if (m.s === 'a') open.set(m.id, [...stack, { a: m, i: j }])
    else if (m.s === 'z') {
      const last = stack.pop()
      if (last) pairs.push({ id: m.id, a: last.a, z: m, i: last.i, j, depth: stack.length })
    }
  })
  return pairs.sort((x, y) => x.i - y.i)
}

type Box = Pick<Spot, 'x0' | 'y0' | 'x1' | 'y1'>
const around = (boxes: readonly Box[]): Box => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
})

/** The boxes from the marks and the page that `typst eval` printed for `SPOTS_QUERY`, the pages set in `style`; null for anything unreadable. */
export function readSpots(
  rawMarks: unknown,
  rawPage: unknown,
  sizes: readonly PageSize[],
  style: ResolvedStyle,
): Spots | null {
  const g = pageOf(rawPage)
  if (!g) return null
  const marks = marksOf(rawMarks)
  // The text starts after the last of the lists in front of it: on its page where it ended at the
  // page's top, else on the next.
  for (const m of marks)
    if (m.s === 'z' && /^(contents|list_of_(figures|tables|listings))$/.test(m.id))
      g.textFrom = Math.max(g.textFrom, m.page + (m.py < g.top + 60 ? 0 : 1))

  const pairs = pairsOf(marks)
  const heights = new Map(marks.flatMap((m) => (m.s === 'h' && number(m.h) ? [[m.id, m.h]] : [])))
  const list: Spot[] = []
  const add = (spot: Spot): Spot => {
    if (spot.y1 - spot.y0 > 0.5 && spot.x1 - spot.x0 > 0.5) list.push(spot)
    return spot
  }
  /** The mark behind the end of a thing, where nothing is between the two. */
  const touching = (p: Pair): Mark | null => {
    const next = marks[p.j + 1]
    return next && next.page === p.z.page && Math.abs(next.py - p.z.py) < 1 ? next : null
  }
  /** The space to the next thing where the end mark already stands at it. */
  const gapAfter = (p: Pair, own: number): number => {
    const next = touching(p)
    if (!next) return 0
    return next.s === 'a' && elementById(next.id)
      ? Math.max(own, lengthPt(style, g, next.id, 'above', next.em) ?? 0)
      : own
  }
  const foot = new Map<number, number>()
  if (!g.hasNotes)
    for (const m of marks)
      if (m.id === 'footnote' && m.s === 'a' && !foot.has(m.page)) foot.set(m.page, m.py - 12)
  /** The end of the text on a page: over its footnotes. */
  const textEnd = (page: number): number => foot.get(page) ?? g.height - g.bottom

  /** A block: one box, or one on each page it goes over. */
  const block = (p: Pair, x0: number, x1: number, y0: number, y1: number, to = p.z): void => {
    const base = { element: p.id, key: p.id, em: p.a.em ?? g.em, order: p.i }
    if (p.a.page === to.page) {
      add({ ...base, page: to.page, x0, x1, y0, y1 })
      return
    }
    const first = linesAt(g, p.a.page, p.a.px)
    add({ ...base, page: p.a.page, x0: first.x0, x1: first.x1, y0, y1: textEnd(p.a.page) })
    for (let page = p.a.page + 1; page <= to.page; page++) {
      const last = page === to.page
      if (last && y1 <= g.top + 3) break
      const r = linesAt(g, page, last ? to.px : undefined)
      const end = last ? y1 : g.height - g.bottom
      add({ ...base, page, more: true, x0: r.x0, x1: r.x1, y0: g.top, y1: end })
    }
  }

  const paragraphs: Pair[] = []
  /** The code block its lines are added to. */
  let code: Spot | null = null
  const captionsAt = new Map<Spot, number>()
  for (const p of pairs) {
    const { id, a, z } = p
    const em = a.em ?? g.em
    const r = linesAt(g, a.page, a.px)
    const base = { element: id, key: id, page: a.page, em, order: p.i }
    const place = /^(header|footer)_(left|center|right)$/.exec(id)
    if (place) {
      const bar = place[1]!
      const empty = z.py - a.py < 0.5 ? ({ empty: true } as const) : {}
      list.push({
        ...base,
        ...empty,
        element: bar,
        key: bar,
        slot: place[2] as 'left' | 'center' | 'right',
        x0: a.px,
        x1: a.px + 1,
        y0: a.py,
        y1: Math.max(z.py + 0.22 * em, a.py + em),
      })
    } else if (id === 'page_number') {
      list.push({ ...base, x0: a.px - 1, x1: a.px + 16, y0: a.py, y1: z.py + 0.22 * em })
    } else if (id === 'table') {
      const cells = pairs
        .filter((q) => q.id === 'cell' && q.i > p.i && q.j < p.j && q.a.page === q.z.page)
        .map((q) => ({
          part: q.a.p ?? 'row',
          y: q.a.y ?? 0,
          page: q.a.page,
          box: { x0: q.a.px, y0: q.a.py, x1: q.z.px, y1: q.z.py },
        }))
      for (const page of new Set(cells.map((c) => c.page))) {
        const on = cells.filter((c) => c.page === page)
        const whole = around(on.map((c) => c.box))
        const cell = (on.find((c) => c.part === 'row') ?? on[0]!).box
        add({ ...base, ...whole, page, cell, ...(page !== a.page ? { more: true } : {}) })
        for (const part of ['head', 'row', 'sub', 'foot'])
          for (const y of new Set(on.filter((c) => c.part === part).map((c) => c.y)))
            add({
              ...base,
              ...around(on.filter((c) => c.part === part && c.y === y).map((c) => c.box)),
              key: `table/${part}`,
              page,
              x0: whole.x0,
              x1: whole.x1,
            })
      }
    } else if (id === 'code_line') {
      const end = z.py + 0.25 * em
      const line = { ...base, element: 'code', key: 'code', x0: r.x0, x1: r.x1, y0: a.py, y1: end }
      if (a.n === 1) code = add(line)
      else if (code && code.page === z.page) code.y1 = end
    } else if (id === 'initial' || id === 'marker') {
      const h = id === 'initial' ? (a.h ?? em) : 0.8 * em
      const y0 = a.py < z.py - 1 ? a.py : a.py - h
      const tall = id === 'initial' ? h : em
      const inline = id === 'marker' ? ({ inline: true } as const) : {}
      add({ ...base, ...inline, x0: a.px, x1: a.px + (a.w ?? em), y0, y1: y0 + tall })
    } else if (id === 'equation') {
      add({ ...base, x0: r.x0, x1: r.x1, y0: a.py, y1: a.py + (a.h ?? em) })
    } else if (CAPTIONS.has(id)) {
      // A caption over a table ends where the table begins, whose mark the caption's stands at.
      const before = touching(p)?.id === 'table'
      const gap = lengthPt(style, g, id, 'caption_gap', em) ?? 0.65 * g.em
      const y1 = before ? z.py - gap : z.py + 0.22 * em
      const spot = add({ ...base, x0: Math.min(a.px, r.x1), x1: r.x1, y0: a.py, y1 })
      captionsAt.set(spot, a.px)
    } else if (id === 'epigraph_source') {
      add({ ...base, x0: a.px, x1: r.x1, y0: a.py, y1: z.py + 0.22 * em })
    } else if (id === 'heading_1_number') {
      // On a line of its own, whose mark is at its top or, after a space, on its baseline.
      const y0 = a.py < z.py - 1 ? a.py : z.py - 0.8 * em
      add({ ...base, x0: r.x0, x1: r.x1, y0, y1: z.py + DOWN * em })
    } else if (id === 'title_page_affiliation') {
      const y =
        a.py +
        (Math.abs(a.px - r.x0) < 1
          ? 0.8 * em
          : z.page === a.page && z.px > r.x0 + 2
            ? z.py - a.py
            : 1.42 * em)
      add({ ...base, x0: r.x0, x1: r.x1, y0: y - 0.8 * em, y1: y + DOWN * em })
    } else if (INLINE.has(id)) {
      const one = { ...base, inline: true } as const
      // At the start of a line the mark stands at the line's top, not on its baseline.
      const atStart = a.py < z.py - 0.5 && Math.abs(a.px - r.x0) < 1.5 && z.py - a.py < 1.05 * em
      if (a.page === z.page && (atStart || Math.abs(a.py - z.py) < 1)) {
        add({ ...one, x0: a.px, x1: z.px, y0: z.py - UP * em, y1: z.py + DOWN * em })
      } else {
        const begins = a.px < r.x1 - 3
        if (begins) add({ ...one, x0: a.px, x1: r.x1, y0: a.py - UP * em, y1: a.py + DOWN * em })
        const end = linesAt(g, z.page, z.px)
        if (z.px > end.x0 + 2)
          add({
            ...one,
            ...(begins ? { more: true as const } : {}),
            page: z.page,
            x0: end.x0,
            x1: z.px,
            y0: z.py - UP * em,
            y1: z.py + DOWN * em,
          })
      }
    } else if (id === 'footnote') {
      const y1 =
        (z.page === a.page ? Math.max(z.py, a.py + 0.8 * em) : g.height - g.bottom) + 0.2 * em
      add({ ...base, x0: r.x0, x1: r.x1, y0: a.py, y1 })
    } else if (id === 'title_page_image' || id === 'title_page_mark') {
      add({ ...base, x0: r.x0, x1: r.x1, y0: a.py, y1: a.py + (heights.get(id) ?? 20) })
    } else if (/^title_(page|head)_/.test(id) && id !== 'title_head_abstract') {
      const high = heights.get(id)
      const y1 =
        high !== undefined
          ? a.py + high
          : touching(p)?.s === 'a'
            ? z.py - gapAfter(p, 0)
            : z.py + DOWN * em
      add({ ...base, x0: r.x0, x1: r.x1, y0: a.py, y1 })
    } else if (LISTINGS.test(id)) {
      // The end mark of a list that fills its page stands at the top of the next one.
      const next = touching(p)
      const before = next?.s === 'a' && z.page > a.page
      const to = before ? { ...z, page: z.page - 1 } : z
      block(p, r.x0, r.x1, a.py < 1 ? g.top : a.py, before ? g.height - g.bottom : z.py, to)
    } else if ((id === 'list' || id === 'terms') && p.depth > 0) {
      list.push({ ...base, inner: true, x0: a.px, x1: r.x1, y0: a.py, y1: z.py })
    } else if (id === 'list' || id === 'terms') {
      const own = (style[id]?.['below'] ?? null) === null
      const gap = own ? gapAfter(p, spaceAfter(style, g)) : 0
      const y1 = z.page === a.page ? z.py - gap : z.py
      block(p, Math.min(a.px, r.x1 - 10), r.x1, a.py, y1)
    } else if (id === 'body') {
      paragraphs.push(p)
    } else if (id === 'work') {
      const box = { x0: a.px, x1: z.px, y0: a.py, y1: z.py }
      list.push({ ...base, ...box, element: 'bibliography', key: 'bibliography', inner: true })
    } else if (elementById(id)) {
      block(p, a.px, z.px, a.py, z.py)
    }
  }

  const byPage = new Map<number, Spot[]>()
  for (const spot of list) byPage.set(spot.page, [...(byPage.get(spot.page) ?? []), spot])
  const on = (page: number): Spot[] => byPage.get(page) ?? []
  endFiguresAtCaptions(style, g, on, captionsAt)
  list.push(...textOf(paragraphs, on, marks, g, (p) => gapAfter(p, spaceAfter(style, g)), textEnd))
  const bars = barsOf(byPage, g)
  const all = list.filter((spot) => !bars.gone.has(spot)).concat(bars.rows)
  // Every page but the title page is one of the text's, with its margins.
  const titled = new Set(list.filter((s) => s.element === 'title_page').map((s) => s.page))
  sizes.forEach((size, i) => {
    if (titled.has(i + 1)) return
    const whole = { x0: 0, y0: 0, x1: size.width, y1: size.height }
    all.push({ element: 'page', key: 'page', page: i + 1, em: g.em, order: -1, ...whole })
  })
  return { page: g, list: all.map(rounded) }
}

/** A picture's marks go around what it stands in: it ends where its caption begins, which is as wide as the column or, in a grid, as its picture. */
function endFiguresAtCaptions(
  style: ResolvedStyle,
  g: SpotPage,
  on: (page: number) => Spot[],
  captionsAt: ReadonlyMap<Spot, number>,
): void {
  if (style['figure_caption']?.['caption_position'] === 'above') return
  const gap = lengthPt(style, g, 'figure_caption', 'caption_gap') ?? 0.65 * g.em
  for (const [caption, at] of captionsAt) {
    if (caption.element !== 'figure_caption') continue
    const figures = on(caption.page).filter((s) => s.element === 'figure')
    const figure = figures.find(
      (f) =>
        caption.y0 > f.y0 + 4 &&
        caption.y0 < f.y1 + 30 &&
        (Math.abs(at - f.x0) < 4 || caption.y0 <= f.y1 + 1),
    )
    if (!figure) continue
    figure.y1 = Math.min(figure.y1, caption.y0 - gap)
    const beside = figures.some((f) => f !== figure && f.y0 < figure.y1 && f.y1 > figure.y0)
    const across = beside ? figure : linesAt(g, caption.page, caption.x0)
    caption.x0 = across.x0
    caption.x1 = across.x1
  }
}

/** The paragraphs of the text: those that stand in nothing else. */
function textOf(
  paragraphs: readonly Pair[],
  on: (page: number) => Spot[],
  marks: readonly Mark[],
  g: SpotPage,
  gapAfter: (p: Pair) => number,
  textEnd: (page: number) => number,
): Spot[] {
  const free = paragraphs.filter(
    ({ a, i }) =>
      !on(a.page).some(
        (s) =>
          !s.inline &&
          !s.slot &&
          s.order < i &&
          a.py >= s.y0 - 1 &&
          a.py < s.y1 - 1 &&
          a.px >= s.x0 - 2 &&
          a.px <= s.x1 + 1,
      ),
  )
  const out: Spot[] = []
  free.forEach((p, n) => {
    const r = linesAt(g, p.a.page, p.a.px)
    if (r.note || p.a.page < g.textFrom) return
    const whole = p.a.page === p.z.page && p.z.py > p.a.py
    const y1 = whole ? p.z.py - gapAfter(p) : textEnd(p.a.page)
    if (y1 - p.a.py <= 0.5) return
    const next = marks[p.j + 1]
    const before = free[n - 1]
    out.push({
      element: 'body',
      key: 'body',
      page: p.a.page,
      em: g.em,
      order: p.i,
      x0: r.x0,
      x1: r.x1,
      y0: p.a.py,
      y1,
      ...(next?.id === 'body' && next.s === 'a' ? { follows: true } : {}),
      ...(before && before.j === p.i - 1 ? { led: true } : {}),
    })
  })
  return out
}

/** The three places of a header share its row: each reaches to the next, and the row is around them. One with nothing in it is none. */
function barsOf(
  byPage: ReadonlyMap<number, readonly Spot[]>,
  g: SpotPage,
): { rows: Spot[]; gone: Set<Spot> } {
  const rows: Spot[] = []
  const gone = new Set<Spot>()
  for (const [page, spots] of byPage)
    for (const bar of ['header', 'footer']) {
      const places = spots.filter((s) => s.element === bar)
      if (places.length === 0) continue
      if (places.every((s) => s.empty)) {
        for (const s of places) gone.add(s)
        continue
      }
      const r = linesAt(g, page)
      const y0 = Math.min(...places.map((s) => s.y0))
      const y1 = Math.max(...places.map((s) => s.y1))
      places.forEach((s, n) => {
        const end = n < places.length - 1 ? places[n + 1]!.x0 - 6 : r.x1
        Object.assign(s, { x1: Math.max(s.x0 + 14, end), y0, y1 })
      })
      const first = places[0]!
      const row = { element: bar, key: bar, row: true, page, em: first.em } as const
      rows.push({ ...row, order: first.order - 0.5, x0: r.x0, x1: r.x1, y0, y1 })
    }
  return { rows, gone }
}

const cut = (n: number): number => Math.round(n * 100) / 100
const rounded = (s: Spot): Spot => ({
  ...s,
  x0: cut(s.x0),
  y0: cut(s.y0),
  x1: cut(s.x1),
  y1: cut(s.y1),
  em: cut(s.em),
})

/**
 * The places of an element (or of one part of it), in the order of the document: what is counted
 * and gone through. "Alle Überschriften" has those of every level.
 */
export function spotsOf(spots: Spots, key: string): Spot[] {
  const found = spots.list.filter((s) =>
    key === 'heading'
      ? /^heading_[1-4]$/.test(s.element)
      : key === 'header' || key === 'footer'
        ? s.key === key && s.row === true
        : s.key === key,
  )
  return found
    .filter((s) => !s.more && !s.inner)
    .sort((a, b) => a.page - b.page || a.order - b.order)
}

/**
 * What stands at a point of a page, the innermost thing: a caption before its figure's page, a word
 * in a line before its paragraph. In the margins it is the page, on the title page its box.
 */
export function spotAt(spots: Spots, page: number, x: number, y: number): Spot | null {
  const here = spots.list.filter((s) => s.page === page)
  const within = (s: Spot, by = 1): boolean =>
    x >= s.x0 - by && x <= s.x1 + by && y >= s.y0 - by && y <= s.y1 + by
  /** Small things before large ones, and what holds whole chapters of things last. */
  const size = (s: Spot): number =>
    (s.x1 - s.x0) * (s.y1 - s.y0) +
    (s.element === 'title_page'
      ? 1e9
      : LISTINGS.test(s.element) || s.element === 'title_head'
        ? 1e7
        : 0)
  const hit = here
    .filter(
      (s) =>
        elementById(s.element) !== undefined &&
        s.element !== 'page' &&
        s.element !== 'body' &&
        !s.inner &&
        !s.row &&
        within(s),
    )
    .sort((a, b) => size(a) - size(b))[0]
  if (hit) return hit
  const box = here.find((s) => s.element === 'title_page')
  if (box) return box
  return (
    here.find((s) => s.element === 'body' && within(s)) ??
    here.find((s) => s.key === 'page') ??
    null
  )
}
