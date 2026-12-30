import { describe, expect, it } from 'vitest'
import { boxOf, dotsFor, pictureDocument, pictureKey, pictureName, picturesIn } from './picture'
import type { PageFrame } from './picture'

/** What shows of the page is 360 by 520, and begins at 120, 80 of the PDF's coordinates. */
const upright: PageFrame = { width: 360, height: 520, matrix: [1, 0, 0, -1, -120, 600] }
/** The same page turned to the right by a quarter. */
const turned: PageFrame = { width: 520, height: 360, matrix: [0, 1, 1, 0, -80, -120] }

describe('the part of a page', () => {
  it('is counted from the corner of what shows of the page', () => {
    expect(boxOf([195, 295, 305, 345], upright)).toEqual({ x: 75, y: 255, width: 110, height: 50 })
    expect(boxOf([195, 295, 305, 345], turned)).toEqual({ x: 215, y: 75, width: 50, height: 110 })
  })

  it('ends where the page ends, and is none beside it', () => {
    expect(boxOf([0, 0, 200, 200], upright)).toEqual({ x: 0, y: 400, width: 80, height: 120 })
    expect(boxOf([0, 0, 100, 60], upright)).toBeNull()
  })
})

it('lays the page under the picture at its full size', () => {
  const box = boxOf([195, 295, 305, 345], upright)!
  expect(pictureDocument({ file: 'page.pdf', page: 4, frame: upright, box, strokes: null })).toBe(
    '#set page(width: 110pt, height: 50pt, margin: 0pt, fill: white)\n' +
      '#place(dx: -75pt, dy: -255pt, image("page.pdf", page: 5, width: 360pt, height: 520pt, fit: "stretch"))\n',
  )
})

it('draws the lines of a drawing where they were drawn', () => {
  const source = pictureDocument({
    file: 'page.pdf',
    page: 0,
    frame: upright,
    box: { x: 80, y: 260, width: 100, height: 40 },
    strokes: {
      width: 2,
      color: '#ff6666',
      paths: [
        [200, 340, 210, 330],
        [220, 320],
      ],
    },
  })
  expect(source).toContain('paint: rgb("#ff6666"), thickness: 2pt')
  expect(source).toContain('curve.move((0pt, 0pt)), curve.line((10pt, 10pt)))')
  expect(source).toContain('curve.move((20pt, 20pt)), curve.line((20pt, 20pt)))')
})

it('is as fine as it has to be', () => {
  const box = (width: number, height: number) => ({ x: 0, y: 0, width, height })
  // A row is never finer than its picture is wide, a figure has 300 dots to the inch at least.
  expect(dotsFor(box(360, 200), 'row')).toBe(144)
  expect(dotsFor(box(40, 20), 'row')).toBe(300)
  expect(dotsFor(box(360, 200), 'print')).toBe(300)
  expect(dotsFor(box(360, 200), 'excerpt')).toBe(216)
  expect(dotsFor(box(40, 20), 'excerpt')).toBe(300)
  expect(dotsFor(box(200, 100), 'print')).toBe(540)
  expect(dotsFor(box(40, 20), 'print')).toBe(600)
  // A poster is not drawn in a hundred million dots.
  expect(dotsFor(box(3000, 4000), 'print')).toBeLessThan(120)
})

it('has a name it is known by in the sheets', () => {
  const name = pictureName('muster2001', '190', 'BILD0001')
  expect(name).toBe('muster2001-190-BILD0001.png')
  expect(pictureName('m'.repeat(80), null, 'BILD0001')).toBe(`${'m'.repeat(35)}-BILD0001.png`)
  expect(
    picturesIn(`#image("assets/${name}") #image("assets/a-BILD0002-3.png") #image("assets/b.png")`),
  ).toEqual(['BILD0001', 'BILD0002'])
  expect(pictureKey('excerpts/pictures/muster2001-190-BILD0001-2.jpg')).toBe('BILD0001')
  expect(pictureKey('assets/bild.png')).toBeNull()
})
