import { describe, expect, it } from 'vitest'
import { DOCUMENT_PAGE_PROPS, ELEMENTS, LINE_SECTIONS, PROPS } from '@core/export/elements'
import { pageGeometry } from '@core/export/page'
import { parseStyle } from '@core/export/style'
import { GLYPHS } from './glyphs'
import { measureCm, pageBox, panelLayout, shareOf, thicknessPx } from './schematics'
import type { Values } from './schematics'

/** The values the built-in style gives each element. */
const { style } = parseStyle('')

describe('the pictures of the template editor', () => {
  it('have a picture for every value of a pictured choice', () => {
    for (const [prop, values] of Object.entries(GLYPHS))
      expect([...values].sort(), prop).toEqual([...(PROPS[prop]!.values ?? [])].sort())
  })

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

  it('set the box of the title page, its lines, then the text, and each part’s place before its values', () => {
    const title = panelLayout(ELEMENTS.find((e) => e.id === 'title_page')!)
    expect(title.groups.map((g) => g.id)).toEqual(['title_box', 'border', 'title_text'])
    expect(title.groups[0]!.ids).toEqual([
      'margin_top',
      'margin_bottom',
      'margin_inside',
      'margin_outside',
      'fill',
      'padding',
    ])
    expect(title.lead).toEqual([])
    const lead = (id: string) => panelLayout(ELEMENTS.find((e) => e.id === id)!).lead
    expect(lead('title_page_title')).toEqual(['zone', 'above', 'align'])
    expect(lead('title_page_author')).toEqual(['zone', 'above', 'align'])
    // The affiliation and the version stand with the author and the date: they have a type only.
    expect(lead('title_page_affiliation')).toEqual([])
    // A part of the title above the text has no place to choose.
    expect(lead('title_head_title')).toEqual(['align'])
    expect(lead('title_head_date')).toEqual(['above', 'align'])
  })

  it('leave every property of every element in the panel exactly once', () => {
    for (const element of ELEMENTS) {
      const { groups, lines, lead } = panelLayout(element)
      const shown = [
        ...groups.flatMap((g) => g.ids),
        ...lines.flatMap((l) => [l.toggle, ...l.fields]),
        ...lead,
      ]
      // The paper is the document's: its setup has it, the template's page does not.
      const own = element.props.filter(
        (id) => !(element.id === 'page' && DOCUMENT_PAGE_PROPS.includes(id)),
      )
      expect([...shown].sort(), element.id).toEqual([...own].sort())
    }
  })

  it('set the type in the same order in every element', () => {
    const order = [
      'font',
      'size',
      'line_height',
      'weight',
      'italic',
      'underline',
      'text_case',
      'letter_spacing',
      'color',
    ]
    for (const element of ELEMENTS) {
      const type = panelLayout(element).groups.find((g) => g.id === 'type')
      if (!type) continue
      const ids = type.ids.filter((id) => order.includes(id))
      expect(ids, element.id).toEqual(order.filter((id) => ids.includes(id)))
    }
  })

  it('keep the lines of a heading as their own cards', () => {
    const heading = ELEMENTS.find((e) => e.id === 'heading_2')!
    expect(panelLayout(heading).lines.map((l) => l.toggle)).toEqual(
      LINE_SECTIONS.filter((l) => heading.props.includes(l.toggle)).map((l) => l.toggle),
    )
  })

  it('measure a line of a heading against the text: its share of the width and its thickness', () => {
    // A4 with margins of 3 and 2 cm: the text is 16 cm wide.
    const measure = measureCm(
      geometry({ paper: 'a4', margin_inside: '3cm', margin_outside: '2cm' }),
    )
    expect(measure).toBeCloseTo(16)
    expect(shareOf('100%', measure, 0.4)).toBe(1)
    expect(shareOf('50%', measure, 0.4)).toBeCloseTo(0.5)
    expect(shareOf('4cm', measure, 0.4)).toBeCloseTo(0.25)
    // An em is the heading's: 10 em of 0.4 cm is 4 cm. A length longer than the text stops at it.
    expect(shareOf('10em', measure, 0.4)).toBeCloseTo(0.25)
    expect(shareOf('30cm', measure, 0.4)).toBe(1)
    // A line is always something to see, and a thin one is thin, a heavy one heavier, but no more.
    expect(thicknessPx('0.5pt', 0.4)).toBeLessThan(thicknessPx('3pt', 0.4))
    expect(thicknessPx('0.1pt', 0.4)).toBe(1)
    expect(thicknessPx('20pt', 0.4)).toBe(4)
  })
})
