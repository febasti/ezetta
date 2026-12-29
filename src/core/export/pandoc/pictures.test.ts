import { describe, expect, it } from 'vitest'
import type { PandocDocument } from './ast'
import { documentJson, pageInPieces, pictureType } from './pictures'

const attr = (...pairs: [string, string][]): [string, string[], [string, string][]] => [
  'a',
  ['k'],
  pairs,
]
const document: PandocDocument = {
  'pandoc-api-version': [1, 23, 1],
  meta: {},
  blocks: [
    {
      t: 'Para',
      c: [
        { t: 'Str', c: 'Image' },
        { t: 'Image', c: [attr(['width', '40%']), [], ['/pictures/image-1.png', '']] },
      ],
    },
  ],
}

describe('documentJson', () => {
  it('has the pictures left alone, and nothing else touched', () => {
    expect(documentJson(document)).toBe(JSON.stringify(document))
    const left = JSON.parse(documentJson(document, true)) as PandocDocument
    const [para] = left.blocks as unknown as [{ c: { c: unknown }[] }]
    expect(para.c[0]).toEqual({ t: 'Str', c: 'Image' })
    expect(para.c[1]!.c).toEqual([
      attr(['width', '40%'], ['data-external', '1']),
      [],
      ['/pictures/image-1.png', ''],
    ])
    // The document itself is as it was.
    expect(JSON.stringify(document)).not.toContain('data-external')
  })
})

describe('pageInPieces', () => {
  const put = (html: string): string =>
    pageInPieces(html)
      .map((piece) => ('text' in piece ? piece.text : `[${piece.picture}]`))
      .join('')

  it('finds each picture by its name, wherever the mark stands in its tag', () => {
    expect(
      put('<p><img src="/p/1.png" style="width:40.0%" data-external="1" alt="a > b" />, und</p>'),
    ).toBe('<p><img src="[/p/1.png]" style="width:40.0%" alt="a > b" />, und</p>')
    expect(put('<img data-external="1" src="/p/1.png" /><img\nsrc="2" data-external="1">')).toBe(
      '<img src="[/p/1.png]" /><img\nsrc="[2]">',
    )
  })

  it('leaves everything else as it is', () => {
    const html =
      '<img src="data:x" /><code>&lt;img src="x" data-external="1"&gt;</code><img data-external="1">'
    expect(pageInPieces(html)).toEqual([{ text: html }])
    expect(pageInPieces('')).toEqual([{ text: '' }])
  })
})

it('tells a browser what a picture is', () => {
  expect(pictureType('/a.b/Bild.JPEG')).toBe('image/jpeg')
  expect(pictureType('z.svg')).toBe('image/svg+xml')
  expect(pictureType('ohne')).toBe('application/octet-stream')
})
