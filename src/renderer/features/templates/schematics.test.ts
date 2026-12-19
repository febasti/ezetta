import { describe, expect, it } from 'vitest'
import { DOCUMENT_PAGE_PROPS, ELEMENTS, LINE_SECTIONS } from '@core/export/elements'
import { panelLayout } from './schematics'

describe('the values of an element in sections', () => {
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
})
