import { describe, expect, it } from 'vitest'
import { INHERIT, applyChanges, mergeSets } from './custom'
import type { Sets } from './custom'
import { resolveStyle } from './style'
import {
  TEMPLATE_LAYOUT,
  TITLE_LAYOUTS,
  layoutChanges,
  layoutValues,
  matchingLayout,
  restoreChanges,
} from './titleLayouts'

/** A base like the bundled ones: a space over the title, the parts flush left, their distances. */
const BASE: Sets = {
  title_page: { space_above: '20.5%' },
  title_page_title: { size: '2.8em', color: 'accent', align: 'left' },
  title_page_subtitle: { align: 'left', above: '0.8em' },
  title_page_author: { align: 'left', above: '16.5%' },
  title_page_date: { color: 'accent_secondary', align: 'left', above: '1.2em' },
}

/** The writer's changes with the layout given, from `own`. */
function give(id: string, own: Sets = {}): Sets {
  const result = applyChanges(own, layoutChanges(id, BASE, own))
  if (!result.ok) throw new Error(result.message)
  return result.sets
}
const resolved = (own: Sets) => resolveStyle({ element: mergeSets(BASE, own) }).style

describe('the layouts of the title page', () => {
  it('are all values a template can have, each with a name in both languages', () => {
    expect(TITLE_LAYOUTS.map((l) => l.id)).toEqual([
      TEMPLATE_LAYOUT,
      'thesis',
      'book',
      'frame',
      'half',
      'full',
      'band',
      'rule',
      'bar',
      'bottom',
    ])
    for (const l of TITLE_LAYOUTS) {
      expect(l.de).not.toBe('')
      expect(l.en).not.toBe('')
      const { problems } = resolveStyle({ element: mergeSets(BASE, give(l.id)) })
      expect(problems).toEqual([])
    }
  })

  it('are found again in the values they give', () => {
    for (const l of TITLE_LAYOUTS) expect(matchingLayout(BASE, give(l.id))).toBe(l.id)
    // A template the writer has not changed has the template's own.
    expect(matchingLayout(BASE, {})).toBe(TEMPLATE_LAYOUT)
    // A value changed afterwards is no layout's.
    const changed = applyChanges(give('frame'), [
      { element: 'title_page', prop: 'padding', value: '3%' },
    ])
    expect(changed.ok && matchingLayout(BASE, changed.sets)).toBeNull()
  })

  it('set the box, the places and the text on a ground in the colour that reads on it', () => {
    const style = resolved(give('half'))
    expect(style['title_page']).toMatchObject({
      margin_inside: '50%',
      margin_top: '0%',
      fill: '#1a56b0',
      space_above: '0pt',
    })
    expect(style['title_page_title']).toMatchObject({ color: '#ffffff', zone: 'middle' })
    expect(style['title_page_date']!['color']).toBe('#ffffff')
    // The type stays the template's.
    expect(style['title_page_title']!['size']).toBe('2.8em')
  })

  it('never mix: one after another is the same as the last alone', () => {
    for (const first of TITLE_LAYOUTS)
      for (const second of TITLE_LAYOUTS)
        expect(resolved(give(second.id, give(first.id)))).toEqual(resolved(give(second.id)))
    // Off the ground, the text has the template's colours again.
    const style = resolved(give('rule', give('full')))
    expect(style['title_page']!['fill']).toBeNull()
    expect(style['title_page_title']!['color']).toBe('#1a56b0')
    expect(style['title_page_date']!['color']).toBe('#666666')
  })

  it('leave the writer’s type alone, and their colour where no ground needs another', () => {
    const own: Sets = { title_page_title: { font: 'Inter', color: '#aa0000' } }
    expect(give('frame', own)['title_page_title']).toMatchObject({
      font: 'Inter',
      color: '#aa0000',
    })
    expect(give('half', own)['title_page_title']!['color']).toBe('accent_contrast')
    expect(give(TEMPLATE_LAYOUT, give('half', own))['title_page_title']).toEqual({ font: 'Inter' })
  })

  it('make a value the base sets and the layout does not inherit, so the base does not show through', () => {
    const base: Sets = { ...BASE, title_page: { space_above: '20%', fill: '#eeeeee' } }
    const changes = layoutChanges('thesis', base, {})
    expect(changes).toContainEqual({ element: 'title_page', prop: 'fill', value: INHERIT })
    // The template's own takes it back to the base's value.
    expect(layoutChanges(TEMPLATE_LAYOUT, base, {})).toContainEqual({
      element: 'title_page',
      prop: 'fill',
      value: null,
    })
  })

  it('can be undone: the values before come back', () => {
    const before: Sets = {
      title_page: { padding: '2%' },
      title_page_title: { font: 'Inter', align: 'right' },
    }
    const after = give('band', before)
    const undone = applyChanges(after, restoreChanges(layoutValues(before)))
    expect(undone.ok && undone.sets).toEqual(before)
  })

  it('refuse a value that does not fit, changing nothing', () => {
    const result = applyChanges({}, [
      { element: 'title_page', prop: 'padding', value: '2%' },
      { element: 'title_page', prop: 'fill', value: 'red' },
    ])
    expect(result.ok).toBe(false)
  })
})
