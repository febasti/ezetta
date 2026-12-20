import { isLeftPage, lengthPt, linesAt, spaceAfter } from './lengths'
import type { SpotPage } from './lengths'
import { spotsOf } from './spots'
import type { Spot, Spots } from './spots'
import type { ResolvedStyle } from './style'

/**
 * Where a value of a template shows on the compiled pages, and how large it is there. A distance in
 * a style is a length of some unit (1.2em, 4mm, 12%); on the page it is a band between two things.
 * `bandsOf` gives that band for a value at one place of its element, so the template editor can
 * draw it, name its real length, and let the writer drag it. What a band cannot be found for (a
 * weight, a colour, a length nothing on this page shows) has none.
 */

/** A band on a page, in points: `axis` is the way its length runs. */
export interface Band {
  page: number
  x0: number
  y0: number
  x1: number
  y1: number
  axis: 'x' | 'y'
  /** Which way a drag of its far edge makes the value larger. */
  sign: 1 | -1
  /** Another side of the same value (the padding has four): drawn, but not measured again. */
  quiet?: true
}

export const bandLength = (b: Band): number => (b.axis === 'y' ? b.y1 - b.y0 : b.x1 - b.x0)

/** What an unset length is on the page, where the engine or the compiler has one of its own. */
function unsetPt(style: ResolvedStyle, g: SpotPage, element: string, prop: string): number {
  const apart = prop === 'above' || prop === 'below'
  if (apart && element === 'table') return lengthPt(style, g, 'figure', prop) ?? 0
  if (apart && ['list', 'terms', 'equation'].includes(element)) return spaceAfter(style, g)
  if (prop === 'entry_spacing') return spaceAfter(style, g)
  return 0
}

/** How far the edge of a box with lines and a ground stands from the text in it, by side. */
function boxSides(
  style: ResolvedStyle,
  g: SpotPage,
  element: string,
  em: number,
): Record<'top' | 'bottom' | 'left' | 'right', number> {
  if (!['quote', 'terms', 'code'].includes(element)) return { top: 0, bottom: 0, left: 0, right: 0 }
  const values = style[element] ?? {}
  const gap = lengthPt(style, g, element, 'border_gap', em) ?? 0
  const padding = lengthPt(style, g, element, 'padding', em) ?? 0
  const side = (name: string): number => (values[`border_${name}`] === true ? gap : padding)
  return { top: side('top'), bottom: side('bottom'), left: side('left'), right: side('right') }
}

const CAPTION_OF: Readonly<Record<string, string>> = {
  figure: 'figure_caption',
  table: 'table_caption',
}

/** The bands of a value at one place of its element. */
export function bandsOf(
  spots: Spots,
  style: ResolvedStyle,
  element: string,
  prop: string,
  at: Spot,
): Band[] {
  const g = spots.page
  const values = style[element] ?? {}
  const v = lengthPt(style, g, element, prop, at.em) ?? unsetPt(style, g, element, prop)
  const left = isLeftPage(g, at.page)
  const lines = linesAt(g, at.page, at.x0)
  const down = (y0: number, y1: number, x0 = at.x0, x1 = at.x1, sign: 1 | -1 = 1): Band => ({
    page: at.page,
    x0,
    x1,
    y0,
    y1,
    axis: 'y',
    sign,
  })
  const across = (x0: number, x1: number, y0 = at.y0, y1 = at.y1, sign: 1 | -1 = 1): Band => ({
    page: at.page,
    x0,
    x1,
    y0,
    y1,
    axis: 'x',
    sign,
  })
  const quiet = (band: Band): Band => ({ ...band, quiet: true })
  const length = (of: string, id: string): number => lengthPt(style, g, of, id, at.em) ?? 0
  /** What stands inside this thing on its page, such as the bullets of a list. */
  const inside = (key: string): Spot[] =>
    spots.list.filter(
      (s) => s.key === key && s.page === at.page && s.y0 >= at.y0 - 6 && s.y1 <= at.y1 + 6,
    )

  if (element === 'page') {
    const start = left ? g.outside : g.inside
    const end = left ? g.inside : g.outside
    const inner = left
      ? across(g.width - end, g.width, 0, g.height, -1)
      : across(0, start, 0, g.height)
    const outer = left
      ? across(0, start, 0, g.height)
      : across(g.width - end, g.width, 0, g.height, -1)
    if (prop === 'margin_top') return [down(0, g.top, 0, g.width)]
    if (prop === 'margin_bottom') return [down(g.height - g.bottom, g.height, 0, g.width, -1)]
    if (prop === 'margin_inside') return [inner]
    if (prop === 'margin_outside') return [outer]
    if (prop === 'column_gap' && g.columns > 1) {
      const first = linesAt(g, at.page, linesAt(g, at.page).x0 + 5)
      return [across(first.x1, first.x1 + g.columnGap, g.top, g.height - g.bottom)]
    }
    return []
  }
  if (element === 'title_page') {
    const start = across(0, at.x0, 0, g.height)
    const end = across(at.x1, g.width, 0, g.height, -1)
    if (prop === 'margin_top') return [down(0, at.y0, 0, g.width)]
    if (prop === 'margin_bottom') return [down(at.y1, g.height, 0, g.width, -1)]
    if (prop === 'margin_inside') return [left ? end : start]
    if (prop === 'margin_outside') return [left ? start : end]
    if (prop === 'space_above') return [down(at.y0, at.y0 + v)]
    if (prop === 'space_below') return [down(at.y1 - v, at.y1, at.x0, at.x1, -1)]
    if (prop === 'padding')
      return [
        down(at.y0, at.y0 + v),
        quiet(across(at.x0, at.x0 + v)),
        quiet(across(at.x1 - v, at.x1)),
        quiet(down(at.y1 - v, at.y1)),
      ]
    return []
  }
  if (element === 'header' || element === 'footer') {
    const top = element === 'header'
    const foot = g.height - g.bottom
    if (prop === 'distance')
      return [top ? down(g.top - v, g.top, at.x0, at.x1, -1) : down(foot, foot + v)]
    if (prop === 'divider_gap')
      return [top ? down(at.y1, at.y1 + v) : down(at.y0 - v, at.y0, at.x0, at.x1, -1)]
    return []
  }
  if (element === 'body') {
    if (prop === 'first_line_indent')
      return at.led ? [across(at.x0, at.x0 + v, at.y0, at.y0 + g.em * 1.1)] : []
    if (prop === 'paragraph_spacing')
      return [at.follows ? down(at.y1, at.y1 + v) : down(at.y0 - v, at.y0)]
    return []
  }

  if (prop === 'heading_column' || prop === 'heading_column_gap') {
    if (g.headings === 0 || at.page < g.textFrom) return []
    // The column is at the left of the text, or at its right, where the outer edge is there.
    const atLeft = left === g.headingsOutside
    const y: [number, number] = [g.top, g.height - g.bottom]
    const text = linesAt(g, at.page)
    const edge = atLeft ? text.x0 - g.headingsGap : text.x1 + g.headingsGap
    if (prop === 'heading_column_gap')
      return [atLeft ? across(edge, text.x0, ...y) : across(text.x1, edge, ...y, -1)]
    return [
      atLeft ? across(edge - g.headings, edge, ...y) : across(edge, edge + g.headings, ...y, -1),
    ]
  }
  const box = boxSides(style, g, element, at.em)
  if (element === 'translation' && prop === 'column_gap')
    return [across(at.x0 - v, at.x0, at.y0, at.y1, -1)]
  // Nothing stands under a heading beside the text.
  if (prop === 'below' && values['heading_place'] === 'beside') return []
  if (prop === 'above' || prop === 'below') {
    // A caption belongs to its figure: the space is above what stands first, below what stands last.
    const name = CAPTION_OF[element]
    const caption = spots.list.find(
      (s) =>
        s.key === name &&
        s.page === at.page &&
        (Math.abs(s.y0 - at.y1) < 34 || Math.abs(s.y1 - at.y0) < 34),
    )
    if (prop === 'above') {
      const y = caption && caption.y0 < at.y0 ? caption.y0 : at.y0 - box.top
      return y - v < 0 ? [] : [down(y - v, y)]
    }
    const y = caption && caption.y0 > at.y0 ? caption.y1 : at.y1 + box.bottom
    return [down(y, y + v)]
  }
  if (prop === 'caption_gap') {
    const gap = (values[prop] ?? null) === null ? 0.65 * g.em : v
    return [
      values['caption_position'] === 'above' ? down(at.y1, at.y1 + gap) : down(at.y0 - gap, at.y0),
    ]
  }
  if (prop === 'padding' && element.startsWith('heading'))
    return [down(at.y0, at.y0 + v), quiet(across(at.x0, at.x0 + v))]
  if (prop === 'padding' || prop === 'border_gap')
    return [
      down(at.y0 - v, at.y0),
      quiet(down(at.y1, at.y1 + v)),
      quiet(across(at.x0 - v, at.x0, at.y0 - v, at.y1 + v)),
      quiet(across(at.x1, at.x1 + v, at.y0 - v, at.y1 + v)),
    ]
  if (prop === 'indent_left') return [across(at.x0 - box.left - v, at.x0 - box.left)]
  if (prop === 'indent_right')
    return [across(at.x1 + box.right, at.x1 + box.right + v, at.y0, at.y1, -1)]
  if (prop === 'width' && element === 'epigraph')
    return [across(at.x0, at.x1, at.y1 + 5, at.y1 + 9, -1)]
  if (prop === 'width' && (element === 'divider' || element === 'title_page_mark')) {
    const x =
      values['align'] === 'left'
        ? at.x0
        : values['align'] === 'right'
          ? at.x1 - v
          : (at.x0 + at.x1 - v) / 2
    return [across(x, x + v)]
  }
  const rule = /^line_(above|below)_(distance|width)$/.exec(prop)
  if (rule) {
    const above = rule[1] === 'above'
    const thick = length(element, `line_${rule[1]!}_thickness`)
    if (rule[2] === 'distance')
      return [
        above ? down(at.y0 + thick, at.y0 + thick + v) : down(at.y1 - thick - v, at.y1 - thick),
      ]
    const align = values['align'] ?? style['heading']?.['align']
    const x = align === 'center' ? (at.x0 + at.x1 - v) / 2 : align === 'right' ? at.x1 - v : at.x0
    return [
      above
        ? across(x, x + v, at.y0 - 2, at.y0 + thick + 3)
        : across(x, x + v, at.y1 - thick - 3, at.y1 + 3),
    ]
  }
  if (prop === 'number_gap') {
    const gap = inside('number_gap')[0]
    return gap ? [across(gap.x0, gap.x0 + v, gap.y0, gap.y1)] : []
  }
  if (element === 'list') {
    const bullets = inside('marker')
    const bullet = bullets[0]
    const deeper = spots.list.find(
      (s) =>
        s.key === 'list' &&
        s.inner &&
        s.order > at.order &&
        s.page === at.page &&
        s.y0 < at.y1 &&
        s.y0 >= at.y0,
    )
    if (prop === 'list_indent') return [across(lines.x0, lines.x0 + v)]
    if (prop === 'level_indent')
      return deeper ? [across(deeper.x0, deeper.x0 + v, deeper.y0, Math.min(deeper.y1, at.y1))] : []
    if (prop === 'marker_gap')
      return bullet ? [across(bullet.x1, bullet.x1 + (v || 0.5 * g.em), bullet.y0, bullet.y1)] : []
    if (prop === 'item_spacing') {
      const second = bullets[1]
      const gap = (values[prop] ?? null) === null ? g.leading : v
      return second ? [down(second.y0 - gap, second.y0)] : []
    }
  }
  if (element === 'terms') {
    const terms = inside('terms_term')
    if (prop === 'list_indent') return [across(lines.x0, lines.x0 + v)]
    if (prop === 'hanging_indent') {
      // Beside the second row of the first item that has one.
      const row = at.em + g.leading
      const ends = terms.map((t, i) => ({ y0: t.y0, end: terms[i + 1]?.y0 ?? at.y1 }))
      const tall = ends.find((t) => t.end - t.y0 > 1.6 * row)
      return tall ? [across(at.x0, at.x0 + v, tall.y0 + row, tall.end - g.leading)] : []
    }
    if (prop === 'item_spacing') {
      const second = terms[1]
      const gap = (values[prop] ?? null) === null ? g.leading : v
      return second ? [down(second.y0 - gap, second.y0)] : []
    }
  }
  if (element === 'bibliography') {
    const [first, second] = spots.list.filter(
      (s) => s.key === 'bibliography' && s.inner && s.page >= at.page,
    )
    if (prop === 'hanging_indent' && first)
      return [
        {
          ...across(
            first.x0,
            first.x0 + (v || 1.5 * at.em),
            first.y0 + at.em * 1.2,
            Math.max(first.y1, first.y0 + at.em * 2),
          ),
          page: first.page,
        },
      ]
    if (prop === 'entry_spacing' && first && second?.page === first.page)
      return [{ ...down(first.y1, second.y0, first.x0, first.x1), page: first.page }]
  }
  if (element === 'footnote') {
    const notes = spots.list.filter((s) => s.key === 'footnote' && s.page === at.page && !s.more)
    const index = notes.indexOf(at)
    if (prop === 'note_gap') {
      const gap = (values[prop] ?? null) === null ? 0.5 * at.em : v
      const next = notes[index + 1]
      const before = notes[index - 1]
      if (next) return [down(at.y1, Math.max(next.y0, at.y1 + gap))]
      return before ? [down(before.y1, at.y0)] : []
    }
    if (prop === 'note_indent') {
      const indent = (values[prop] ?? null) === null ? at.em : v
      return [across(at.x0, at.x0 + indent, at.y0, at.y0 + at.em)]
    }
    if (prop === 'rule_length') {
      const first = notes[0] ?? at
      return [across(first.x0, first.x0 + v, first.y0 - 12, first.y0 - 2)]
    }
    if (prop === 'margin_width') return [across(at.x0, at.x0 + g.notes, g.top, g.height - g.bottom)]
    if (prop === 'margin_gap') {
      const x = left ? g.outside + g.notes : g.width - g.outside - g.notes - g.notesGap
      return [across(x, x + g.notesGap, g.top, g.height - g.bottom)]
    }
  }
  if (element === 'table' && prop === 'inset' && at.cell) {
    const c = at.cell
    return [
      across(c.x0, c.x0 + v, c.y0, c.y1),
      quiet(down(c.y0, c.y0 + v, c.x0, c.x1)),
      quiet(down(c.y1 - v, c.y1, c.x0, c.x1)),
      quiet(across(c.x1 - v, c.x1, c.y0, c.y1)),
    ]
  }
  if (element === 'figure' && prop === 'grid_gap') {
    const beside = spots.list.find(
      (s) =>
        s.key === 'figure' &&
        s.page === at.page &&
        s !== at &&
        s.x0 > at.x1 &&
        s.y0 < at.y1 &&
        s.y1 > at.y0,
    )
    return beside ? [across(at.x1, beside.x0)] : []
  }
  if (element === 'initial' && prop === 'marker_gap') return [across(at.x1, at.x1 + v)]
  return []
}

/**
 * The place of an element a value's band is shown at: the one given when it has a band there, else
 * the first on or after its page that does, else the last before.
 */
export function bandPlace(
  spots: Spots,
  style: ResolvedStyle,
  element: string,
  prop: string,
  near: Spot | null,
): Spot | null {
  const has = (s: Spot): boolean => bandsOf(spots, style, element, prop, s).length > 0
  if (near?.element === element && has(near)) return near
  const places = spotsOf(spots, element).filter(has)
  const page = near?.page ?? 1
  return places.find((s) => s.page >= page) ?? places.at(-1) ?? null
}
