import { describe, expect, it } from 'vitest'
import { fakeMark } from '../testing/fakeZotero'
import { readFile, readItems, readMark, readVersions, readWork } from './read'

const item = (data: Record<string, unknown>) => ({ key: 'ITEM0001', version: 7, data })

describe('reading what Zotero answers', () => {
  it('takes items, and passes over what is none', () => {
    const data = { key: 'ITEM0001', version: 7, itemType: 'book' }
    expect(readItems([{ data }, null, {}, { data: { key: '../x', version: 1 } }, 3])).toEqual([
      item(data),
    ])
    expect(readItems({ error: 'no' })).toEqual([])
    expect(readVersions({ ITEM0001: 7, constructor: 'x' })).toEqual(new Map([['ITEM0001', 7]]))
    expect(readVersions('no')).toBeNull()
  })

  it('reads a highlight', () => {
    expect(readMark(item(fakeMark('FILE0001', 4, { somethingNew: {} })))).toMatchObject({
      file: 'FILE0001',
      kind: 'highlight',
      text: 'Ein Satz.',
      label: '5',
      page: 4,
      runsOn: false,
      ends: [
        [175, 606],
        [175, 606],
      ],
      lines: { here: [[50, 600, 300, 612]], next: [] },
      rect: null,
    })
  })

  it('reads where a picture and a drawing are', () => {
    const picture = { annotationType: 'image', annotationText: undefined }
    expect(readMark(item(fakeMark('FILE0001', 4, picture)))).toMatchObject({
      kind: 'image',
      text: '',
      rect: [50, 600, 300, 612],
    })
    const drawing = {
      annotationType: 'ink',
      annotationPosition: '{"pageIndex":1,"width":2,"paths":[[10,20,30,5],[12,40]]}',
    }
    // With some room around the lines.
    expect(readMark(item(fakeMark('FILE0001', 1, drawing)))).toMatchObject({
      rect: [5, 0, 35, 45],
      strokes: {
        width: 2,
        paths: [
          [10, 20, 30, 5],
          [12, 40],
        ],
      },
    })
  })

  it('is not stopped by a place it cannot read, or a kind it does not know', () => {
    const odd = { annotationPosition: '{broken', annotationColor: 'red' }
    expect(readMark(item(fakeMark('FILE0001', 4, odd)))).toMatchObject({
      page: null,
      color: '#ffd400',
    })
    expect(readMark(item(fakeMark('FILE0001', 4, { annotationType: 'hologram' })))).toBeNull()
    expect(readMark(item({ itemType: 'book' }))).toBeNull()
  })

  it('reads files and works', () => {
    expect(
      readFile(
        item({ itemType: 'attachment', contentType: 'application/pdf', parentItem: 'WORK0001' }),
      ),
    ).toEqual({ key: 'ITEM0001', version: 7, work: 'WORK0001', kind: 'pdf' })
    expect(readFile(item({ itemType: 'attachment', contentType: 'constructor' }))).toMatchObject({
      work: null,
      kind: 'other',
    })
    expect(
      readWork(
        item({
          itemType: 'bookSection',
          title: 'Ein Kapitel',
          date: 'März 1903',
          pages: '185-206',
          extra: 'Citation Key: muster1903\nDOI: 10.1234/x',
          creators: [
            { creatorType: 'editor', lastName: 'Heraus' },
            { creatorType: 'author', lastName: 'Muster', firstName: 'A.' },
            { creatorType: 'author', name: 'Verein' },
          ],
        }),
      ),
    ).toMatchObject({
      citationKey: 'muster1903',
      doi: '10.1234/x',
      names: ['Muster', 'Verein'],
      year: '1903',
      pages: '185-206',
    })
    expect(readWork(item({ itemType: 'note' }))).toBeNull()
  })
})
