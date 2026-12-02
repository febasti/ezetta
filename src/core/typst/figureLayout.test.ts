import { describe, expect, it } from 'vitest'
import {
  FIGURE_ROLES,
  endWithLayout,
  isLayoutComment,
  layoutAt,
  layoutOf,
  placedMarker,
} from './figureLayout'

const FIGURE = '#figure(image("a.png"), caption: [Text])'

describe('layoutAt', () => {
  it('reads every role, with spaces before the comment', () => {
    for (const role of FIGURE_ROLES) {
      const doc = `${FIGURE} <fig-a>  /* #layout: ${role} */\n`
      const at = doc.indexOf('>') + 1
      expect(layoutAt(doc, at)).toEqual({
        from: at + 2,
        to: doc.indexOf('*/') + 2,
        layout: { role, focus: [50, 50] },
      })
    }
  })

  it('reads the part of a picture that stays, and holds it within the picture', () => {
    const read = (words: string) => layoutAt(`/* #layout: ${words} */`, 0)?.layout
    expect(read('full-page 30% 60%')).toEqual({ role: 'full-page', focus: [30, 60] })
    expect(read('full-page 0% 100%')).toEqual({ role: 'full-page', focus: [0, 100] })
    expect(read('full-page 12.5% 250%')).toEqual({ role: 'full-page', focus: [12.5, 100] })
    // One number alone, or a word that is no percentage, says nothing: the middle stays.
    expect(read('full-page 30%')).toEqual({ role: 'full-page', focus: [50, 50] })
    expect(read('full-page left top')).toEqual({ role: 'full-page', focus: [50, 50] })
  })

  it('keeps a comment with a role it does not know as the figure’s, saying nothing', () => {
    const doc = '/* #layout: across-the-spread 2 */ Text'
    expect(layoutAt(doc, 0)).toEqual({ from: 0, to: doc.indexOf(' Text'), layout: null })
    expect(layoutAt('/* #layout: */', 0)?.layout).toBeNull()
  })

  it('finds nothing in another comment, after text, or on the next line', () => {
    expect(layoutAt('/* a remark */', 0)).toBeNull()
    expect(layoutAt('/* #check */', 0)).toBeNull()
    expect(layoutAt(' and /* #layout: margin */', 0)).toBeNull()
    expect(layoutAt('\n/* #layout: margin */', 0)).toBeNull()
  })
})

describe('layoutOf', () => {
  it('finds the comment behind the label, and behind a figure without one', () => {
    const labelled = `${FIGURE} <fig-a> /* #layout: margin */`
    expect(layoutOf(labelled, FIGURE.length)).toEqual({
      labelEnd: FIGURE.length + 8,
      comment: {
        from: FIGURE.length + 9,
        to: labelled.length,
        layout: { role: 'margin', focus: [50, 50] },
      },
    })
    const bare = `${FIGURE} /* #layout: margin */`
    expect(layoutOf(bare, FIGURE.length).labelEnd).toBe(FIGURE.length)
    expect(layoutOf(bare, FIGURE.length).comment?.to).toBe(bare.length)
  })

  it('finds none behind a figure that has none', () => {
    expect(layoutOf(`${FIGURE} <fig-a>\n`, FIGURE.length).comment).toBeNull()
  })
})

describe('endWithLayout', () => {
  it('is the end of the comment, or the end it was given', () => {
    const doc = 'x /* #layout: page-width */ y'
    expect(endWithLayout(doc, 1)).toBe(doc.indexOf(' y'))
    expect(endWithLayout('x /* later */', 1)).toBe(1)
  })
})

describe('isLayoutComment', () => {
  it('tells a layout comment from any other', () => {
    expect(isLayoutComment('/* #layout: own-page */')).toBe(true)
    expect(isLayoutComment('/*#layout:own-page*/')).toBe(true)
    expect(isLayoutComment('/* layout: own-page */')).toBe(false)
    expect(isLayoutComment('/* #check */')).toBe(false)
  })
})

describe('placedMarker', () => {
  it('holds the role and the part that stays, around the figure', () => {
    const { open, close } = placedMarker({ role: 'full-page', focus: [30, 62.5] })
    expect(open + FIGURE + close).toBe(
      `#metadata((role: "full-page", focus: (30%, 62.5%), body: [${FIGURE}])) <ezetta-placed>`,
    )
  })
})
