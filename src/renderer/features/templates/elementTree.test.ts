import { describe, expect, it } from 'vitest'
import { DOCUMENT_PAGE_PROPS, ELEMENTS, PART_SWITCH, SUB_ELEMENTS } from '@core/export/elements'
import { TREE, nameOf, ownerOf, partsOf, underOf } from './elementTree'

describe('the list of elements', () => {
  it('has every element once: in a row, under one, or as a part of one', () => {
    const listed = TREE.flat().flatMap((row) => [row.id, ...(row.under ?? [])])
    const parts = Object.values(SUB_ELEMENTS).flat()
    expect([...listed, ...parts].sort()).toEqual(ELEMENTS.map((e) => e.id).sort())
  })

  it('folds what belongs to a row under it', () => {
    const row = (id: string) => TREE.flat().find((r) => r.id === id)!
    expect(underOf(row('table'), {}, 'de').map((p) => p.name)).toEqual([
      'Kopfzeile',
      'Zeilen',
      'Zwischenüberschrift',
      'Fußzeile',
      'Beschriftung',
    ])
    expect(underOf(row('heading'), {}, 'en').map((p) => p.key)).toEqual([
      'heading_1',
      'heading_2',
      'heading_3',
      'heading_4',
    ])
    expect(underOf(row('body'), {}, 'de')).toEqual([])
  })
})

describe('the column of an element', () => {
  it('has every value of the element and of its parts once, the paper apart', () => {
    for (const element of ELEMENTS) {
      // Every part that a switch turns on is there.
      const on = Object.fromEntries(Object.values(PART_SWITCH).map((prop) => [prop, true]))
      for (const part of partsOf(element.id, on, 'de'))
        expect(part.sections.length).toBeGreaterThan(0)
      const own = partsOf(element.id, on, 'de')
        .filter((part) => part.element === element.id)
        .flatMap((part) => part.sections.flatMap((section) => section.ids))
      const expected = element.props.filter(
        (id) => !(element.id === 'page' && DOCUMENT_PAGE_PROPS.includes(id)),
      )
      expect([...own].sort(), element.id).toEqual([...expected].sort())
    }
  })

  it('shows the number of a chapter only where it stands on a line of its own', () => {
    const keys = (values: Record<string, unknown>) =>
      partsOf('heading_1', values, 'de').map((part) => part.key)
    expect(keys({ number_line: false })).not.toContain('heading_1_number')
    expect(keys({ number_line: true })).toContain('heading_1_number')
  })

  it('names a part with the element it is of', () => {
    expect(ownerOf('table/head')).toBe('table')
    expect(ownerOf('figure_caption')).toBe('figure')
    expect(ownerOf('heading_2')).toBe('heading_2')
    expect(nameOf('table/head', 'de')).toBe('Tabelle: Kopfzeile')
    expect(nameOf('figure_caption', 'de')).toBe('Abbildung: Beschriftung')
    expect(nameOf('title_page_author', 'de')).toBe('Autorin oder Autor')
    expect(nameOf('quote', 'en')).toBe('Block quote')
  })
})
