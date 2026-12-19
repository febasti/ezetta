import { describe, expect, it } from 'vitest'
import { pageGeometry } from '@core/export/page'
import { parseStyle } from '@core/export/style'
import { pageBox, thicknessPx } from './pageBox'

/** The values the built-in style gives each element. */
const { style } = parseStyle('')
type Values = Readonly<Record<string, unknown>>

describe('the page in a small picture', () => {
  /** The page of the built-in style with other values, and where the text stands on it. */
  const geometry = (page: Values, binding: string | null = null) =>
    pageGeometry(
      { ...style, page: { ...style['page'], ...page } as (typeof style)['page'] },
      binding,
    )

  it('draw one page or two, upright or across, as the page is set', () => {
    const box = (v: Values, facing: boolean) => pageBox(geometry(v), facing, 176, 224)
    expect(box({}, true).count).toBe(2)
    expect(box({}, false).count).toBe(1)
    const upright = box({ orientation: 'portrait' }, false)
    const across = box({ orientation: 'landscape' }, false)
    expect(upright.ph).toBeGreaterThan(upright.pw)
    expect(across.pw).toBeGreaterThan(across.ph)
    // Two pages together stay within the room, one beside the other.
    const spread = box({}, true)
    expect(spread.count * spread.pw).toBeLessThanOrEqual(176)
  })

  it('draw a margin in its proportion to the paper, never less than a few pixels', () => {
    const base = { paper: 'a4', orientation: 'portrait' }
    const inside = (margin: string) =>
      pageBox(geometry({ ...base, margin_inside: margin }), true, 176, 224).inside
    expect(inside('5cm')).toBeGreaterThan(inside('2cm'))
    expect(inside('0cm')).toBeGreaterThanOrEqual(6)
    // A share of the page is counted out: a tenth of A4's width is 2.1 cm.
    expect(inside('10%')).toBe(inside('2.1cm'))
  })

  it('take the binding offset at the inner edge of each page', () => {
    expect(pageBox(geometry({}), true, 176, 224).bind).toBe(0)
    expect(pageBox(geometry({}, '1cm'), true, 176, 224).bind).toBeGreaterThan(0)
  })

  it('draw the distances of the title page’s box as they are, down to nothing', () => {
    const exact = (margin: string) =>
      pageBox(geometry({ margin_inside: margin }), false, 176, 224, true).inside
    expect(exact('0cm')).toBe(0)
    expect(exact('10%')).toBeGreaterThan(exact('2%'))
    // Never the whole page: something of the box is left to see.
    const box = pageBox(geometry({ margin_inside: '95%' }), false, 176, 224, true)
    expect(box.inside).toBeLessThan(box.pw)
  })

  it('draws a thin line thin and a heavy one heavier, but no more than that', () => {
    expect(thicknessPx('0.5pt', 0.4)).toBeLessThan(thicknessPx('3pt', 0.4))
    expect(thicknessPx('0.1pt', 0.4)).toBe(1)
    expect(thicknessPx('20pt', 0.4)).toBe(4)
  })
})
