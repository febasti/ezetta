import { lengthIn } from '@core/export/page'
import type { PageGeometry } from '@core/export/page'

/** The thickness of a line as drawn, in whole pixels from one to four: it shows heavier from lighter, not how heavy. */
export function thicknessPx(v: unknown, emCm: number): number {
  const points = (lengthIn(v, 0, emCm) ?? 0.5 / 28.35) * 28.35
  return Math.min(4, Math.max(1, Math.round(points * 1.5)))
}

/**
 * A page as the small pictures of the title page's layouts draw it, in pixels: one page or two, in the paper's proportions, and
 * the margins in their proportion to the paper (never less than a few pixels, never more than a third,
 * so a margin of nothing is still to be seen and one of ten centimetres does not eat the page). The
 * margins are the ones the page has (`pageGeometry`): a share of the page counted out, and the sides
 * widened where the longest line allowed is shorter than the room. The binding offset of the
 * document (set in the document's own settings) is a strip at the inner edge, in its proportion to
 * the paper, that moves the text out.
 */
export interface PageBox {
  /** The pages drawn: two where they face each other. */
  count: 1 | 2
  pw: number
  ph: number
  top: number
  bottom: number
  inside: number
  outside: number
  /** The strip the binding takes at the inner edge of a page; 0 for none. */
  bind: number
  columns: number
  /** The space between two columns. */
  gap: number
}

export function pageBox(
  page: PageGeometry,
  facing: boolean,
  maxW: number,
  maxH: number,
  /** The margins as they are, down to nothing: the box of the title page may reach the page's edge. */
  exact = false,
): PageBox {
  const count = facing ? 2 : 1
  const r = Math.min(2.5, Math.max(0.4, page.width / page.height))
  const ph = Math.round(Math.min(maxH, maxW / (count * r)))
  const pw = Math.round(ph * r)
  /** A margin of `value` out of `total` centimetres on a side of `size` pixels. */
  const side = (value: number, total: number, size: number): number => {
    const share = Math.round((value / total) * size)
    if (exact) return Math.min(Math.round(size * 0.8), Math.max(0, share))
    const most = Math.round(size * 0.3)
    return Math.min(most, Math.max(Math.min(6, most), share))
  }
  return {
    count,
    pw,
    ph,
    top: side(page.top, page.height, ph),
    bottom: side(page.bottom, page.height, ph),
    inside: side(page.inside, page.width, pw),
    outside: side(page.outside, page.width, pw),
    bind:
      page.binding > 0
        ? Math.min(Math.round(pw * 0.2), Math.max(3, Math.round((pw * page.binding) / page.width)))
        : 0,
    columns: page.columns,
    gap: side(page.gap, page.width, pw),
  }
}
