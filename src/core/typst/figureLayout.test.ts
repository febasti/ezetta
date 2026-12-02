import { describe, expect, it } from 'vitest'
import {
  FIGURE_ROLES,
  draggedFocus,
  endWithLayout,
  isLayoutComment,
  layoutAt,
  layoutBehind,
  layoutOf,
  layoutSource,
  placedMarker,
  setLayout,
  setLayoutBehind,
  withRole,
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

describe('layoutSource', () => {
  it('names the role, and the part that stays unless it is the middle', () => {
    expect(layoutSource({ role: 'margin', focus: [50, 50] })).toBe('/* #layout: margin */')
    expect(layoutSource({ role: 'full-page', focus: [30, 60] })).toBe(
      '/* #layout: full-page 30% 60% */',
    )
    expect(layoutSource({ role: 'full-page', focus: [50, 0] })).toBe(
      '/* #layout: full-page 50% 0% */',
    )
  })

  it('holds a percentage within the picture, with one decimal at most', () => {
    expect(layoutSource({ role: 'full-page', focus: [12.345, 140] })).toBe(
      '/* #layout: full-page 12.3% 100% */',
    )
    expect(layoutSource({ role: 'full-page', focus: [-4, Number.NaN] })).toBe(
      '/* #layout: full-page 0% 50% */',
    )
  })

  it('is read again as what was written', () => {
    for (const role of FIGURE_ROLES)
      for (const focus of [
        [50, 50],
        [0, 100],
        [33.3, 7],
      ] as const) {
        const layout = { role, focus }
        expect(layoutAt(layoutSource(layout), 0)?.layout).toEqual(layout)
      }
  })
})

describe('setLayout', () => {
  const apply = (doc: string, edit: { from: number; to: number; insert: string } | null) =>
    edit ? doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to) : doc
  const LABELLED = `${FIGURE} <fig-a>`
  const end = LABELLED.length
  const margin = { role: 'margin', focus: [50, 50] } as const

  it('writes the comment one space behind the figure and its label', () => {
    expect(apply(`${LABELLED}\n\nText.`, setLayout(`${LABELLED}\n\nText.`, end, margin))).toBe(
      `${LABELLED} /* #layout: margin */\n\nText.`,
    )
    expect(apply(FIGURE, setLayoutBehind(FIGURE, FIGURE.length, margin))).toBe(
      `${FIGURE} /* #layout: margin */`,
    )
    // Behind the label, also when only the expression's end is known.
    expect(apply(LABELLED, setLayoutBehind(LABELLED, FIGURE.length, margin))).toBe(
      `${LABELLED} /* #layout: margin */`,
    )
  })

  it('changes the comment that is there, and puts its spaces in order', () => {
    const doc = `${LABELLED}   /* #layout: margin */\n`
    expect(apply(doc, setLayout(doc, end, { role: 'full-page', focus: [30, 60] }))).toBe(
      `${LABELLED} /* #layout: full-page 30% 60% */\n`,
    )
    const tidy = `${LABELLED} /* #layout: margin */\n`
    expect(setLayout(tidy, end, margin)).toBeNull()
  })

  it('takes the comment away with the space before it', () => {
    const doc = `${LABELLED} /* #layout: own-page */\n\nText.`
    expect(apply(doc, setLayout(doc, end, null))).toBe(`${LABELLED}\n\nText.`)
    expect(setLayout(`${LABELLED}\n`, end, null)).toBeNull()
  })

  it('keeps a role it does not know until the writer chooses one', () => {
    const doc = `${LABELLED} /* #layout: across-the-spread 2 */\n`
    expect(setLayout(doc, end, null)).toBeNull()
    expect(apply(doc, setLayout(doc, end, margin))).toBe(`${LABELLED} /* #layout: margin */\n`)
  })

  it('leaves another comment behind the figure alone', () => {
    const doc = `${LABELLED} /* later */`
    expect(apply(doc, setLayout(doc, end, margin))).toBe(
      `${LABELLED} /* #layout: margin */ /* later */`,
    )
    expect(setLayout(doc, end, null)).toBeNull()
  })
})

describe('layoutBehind', () => {
  it('is the layout a figure carries, or null', () => {
    expect(layoutBehind(`${FIGURE} <fig-a> /* #layout: own-page */`, FIGURE.length)).toEqual({
      role: 'own-page',
      focus: [50, 50],
    })
    expect(layoutBehind(`${FIGURE} <fig-a>`, FIGURE.length)).toBeNull()
    expect(layoutBehind(`${FIGURE} /* #layout: new */`, FIGURE.length)).toBeNull()
  })
})

describe('withRole', () => {
  it('keeps the part that stays only for a full page', () => {
    const cut = { role: 'full-page', focus: [30, 60] } as const
    expect(withRole(cut, 'full-page')).toEqual(cut)
    expect(withRole(cut, 'margin')).toEqual({ role: 'margin', focus: [50, 50] })
    expect(withRole(null, 'full-page')).toEqual({ role: 'full-page', focus: [50, 50] })
    expect(withRole(cut, null)).toBeNull()
  })
})

describe('draggedFocus', () => {
  // A picture twice as wide as it is high, in an upright frame: it reaches 300 over at the sides.
  const wide = [400, 200] as const
  const frame = [100, 200] as const

  it('moves the picture with the pointer, in the direction it is cut', () => {
    expect(draggedFocus([50, 50], [-30, 0], wide, frame)).toEqual([60, 50])
    expect(draggedFocus([50, 50], [60, 80], wide, frame)).toEqual([30, 50])
    // A high picture in a frame across is cut above and below.
    expect(draggedFocus([50, 50], [40, -25], [100, 300], [200, 100])).toEqual([50, 55])
  })

  it('stops at the picture’s edges', () => {
    expect(draggedFocus([50, 50], [500, 0], wide, frame)).toEqual([0, 50])
    expect(draggedFocus([10, 50], [-500, 0], wide, frame)).toEqual([100, 50])
  })

  it('leaves a picture in the frame’s own shape, or without a size, where it is', () => {
    expect(draggedFocus([30, 60], [40, 40], [100, 200], frame)).toEqual([30, 60])
    expect(draggedFocus([30, 60], [40, 40], [0, 0], frame)).toEqual([30, 60])
  })
})
