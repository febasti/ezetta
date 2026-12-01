import { describe, expect, it } from 'vitest'
import { elementById, isListed, SUB_ELEMENTS } from './elements'
import { PLACED_ELEMENTS, parseOutline, parsePages, svgPageSize } from './previewPages'

describe('svgPageSize', () => {
  it('reads the size in points from the view box', () => {
    const head =
      '<svg viewBox="0 0 595.275590551 841.88976378" width="595.275590551pt" height="841.88976378pt" xmlns="http://www.w3.org/2000/svg">'
    expect(svgPageSize(head)).toEqual({ width: 595.275590551, height: 841.88976378 })
  })

  it('is nothing for a file that is not a page', () => {
    expect(svgPageSize('<svg width="10pt">')).toBeNull()
    expect(svgPageSize('<svg viewBox="0 0 0 10">')).toBeNull()
    expect(svgPageSize('PNG')).toBeNull()
  })
})

describe('parseOutline', () => {
  it('keeps the headings with their number, text and place', () => {
    const json = JSON.stringify([
      { level: 1, number: '1', text: 'Ein  Kapitel ', page: 2, y: 70.8 },
      { level: 2, number: null, text: 'Zweiter\n Teil', page: 3, y: 200 },
    ])
    expect(parseOutline(json, 4)).toEqual([
      { level: 1, number: '1', text: 'Ein Kapitel', page: 2, y: 70.8 },
      { level: 2, number: null, text: 'Zweiter Teil', page: 3, y: 200 },
    ])
  })

  it('drops what does not fit the pages or is not an entry', () => {
    const json = JSON.stringify([
      { level: 1, number: '1', text: 'Zu weit', page: 9, y: 0 },
      { level: 0, number: '1', text: 'Keine Ebene', page: 1, y: 0 },
      { level: 1, number: 2, text: 'Zahl als Zahl', page: 1, y: -3 },
      'Text',
      null,
    ])
    expect(parseOutline(json, 2)).toEqual([
      { level: 1, number: null, text: 'Zahl als Zahl', page: 1, y: 0 },
    ])
  })

  it('is empty for output that is not a list', () => {
    expect(parseOutline('error: something', 3)).toEqual([])
    expect(parseOutline('{"a":1}', 3)).toEqual([])
  })
})

describe('PLACED_ELEMENTS', () => {
  it('names elements of the registry that the editor shows with a name of their own', () => {
    const parts = new Set(Object.values(SUB_ELEMENTS).flat())
    for (const id of PLACED_ELEMENTS) {
      expect(elementById(id), id).toBeDefined()
      expect(isListed(id) || parts.has(id), id).toBe(true)
    }
    expect(new Set(PLACED_ELEMENTS).size).toBe(PLACED_ELEMENTS.length)
  })
})

describe('parsePages', () => {
  const A5 = { width: 419.53, height: 595.28 }

  it('reads the outline and the places of each element', () => {
    const json = JSON.stringify({
      outline: [{ level: 1, number: '1', text: 'Ein Kapitel', page: 2, y: 70.8 }],
      places: {
        heading_1: [[2, 60, 70.8, false]],
        footnote: [
          [1, 100.5, 200, true],
          [2, 80, 300.25, true],
        ],
        table: [],
      },
    })
    expect(parsePages(json, [A5, A5])).toEqual({
      outline: [{ level: 1, number: '1', text: 'Ein Kapitel', page: 2, y: 70.8 }],
      places: {
        heading_1: [{ page: 2, x: 60, y: 70.8, inline: false }],
        footnote: [
          { page: 1, x: 100.5, y: 200, inline: true },
          { page: 2, x: 80, y: 300.25, inline: true },
        ],
        // An element the document does not have is counted, with none.
        table: [],
      },
    })
  })

  it('drops what is not a place on a page of the preview, and keeps a point on its page', () => {
    const json = JSON.stringify({
      outline: [],
      places: {
        figure: [[3, 10, 10, false], [1, 'x', 10, false], [1.5, 10, 10, false], 'here', [1]],
        code: [[1, -20, 900, false]],
        // Not an element whose places are listed, and a name every object has.
        header: [[1, 10, 10, false]],
        constructor: [[1, 10, 10, false]],
        list: 'none',
      },
    })
    expect(parsePages(json, [A5])).toEqual({
      outline: [],
      places: { figure: [], code: [{ page: 1, x: 0, y: 595.28, inline: false }], list: [] },
    })
  })

  it('has nothing for output that is not what was asked for', () => {
    expect(parsePages('error: something', [A5])).toEqual({ outline: [], places: {} })
    expect(parsePages('[]', [A5])).toEqual({ outline: [], places: {} })
    expect(parsePages('{"outline":[]}', [A5])).toEqual({ outline: [], places: {} })
  })
})
