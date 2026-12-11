import { describe, expect, it } from 'vitest'
import { DEFAULT_HEADING_NUMBERING } from './numbering'
import {
  isNothing,
  NOTHING_SKIPPED,
  referencesElsewhere,
  selectionOptions,
  skipCall,
  skippedBy,
} from './selection'
import { supplementsFor } from '../typst/targets'

const SHEETS = [
  {
    path: 'a/eins.typ',
    text: [
      '= Eins <sec-eins>',
      '',
      'Text#footnote[Eine Note.] und $x$ im Satz.',
      '',
      '#figure(image("assets/a.png"), caption: [Bild]) <fig-eins>',
      '',
      '#figure(image("assets/b.png")) <fig-ohne>',
    ].join('\n'),
  },
  {
    path: 'b/zwei.typ',
    text: [
      '= Zwei <sec-zwei>',
      '',
      '=== Tief <sec-tief>',
      '',
      '$ E = m c^2 $ <eq-energie>',
      '',
      '#figure(table(columns: 1, [a]), caption: [Werte]) <tbl-werte>',
      '',
      '#figure(caption: [Code])[',
      '```',
      'x',
      '```',
      '] <lst-code>',
    ].join('\n'),
  },
  { path: 'c/drei.typ', text: '= Drei\n\nSiehe @sec-tief, @fig-eins[Bild] und @eq-energie.\n' },
]

describe('skippedBy', () => {
  it('counts the numbered things of a sheet as the app numbers them, and its notes as printed', () => {
    const [eins, zwei] = SHEETS
    // A comment that became a note in the preprocessed copy counts as one.
    const prepared = `${eins!.text}\n#footnote[Aus einem Kommentar]`
    const first = skippedBy(eins!.text, prepared, NOTHING_SKIPPED)
    // The figure without a caption has no number; the formula in the text is not a block.
    expect(first).toEqual({
      headings: [1],
      figures: 1,
      tables: 0,
      equations: 0,
      listings: 0,
      footnotes: 2,
    })
    expect(skippedBy(zwei!.text, zwei!.text, first)).toEqual({
      headings: [1, 1, 3],
      figures: 1,
      tables: 1,
      equations: 1,
      listings: 1,
      footnotes: 2,
    })
    // What was given is not changed.
    expect(first.headings).toEqual([1])
  })

  it('counts a figure in parts once: its parts have letters', () => {
    const sheet =
      '#figure(caption: [Beide])[#grid(columns: 2, [#figure(image("a.png"), caption: [A]) <fig-a>], [#image("b.png")])] <fig-ab>\n\n' +
      '#grid(columns: 2, [#figure(image("a.png"), caption: [C]) <fig-c>], [#figure(image("b.png"), caption: [D]) <fig-d>])\n'
    expect(skippedBy(sheet, sheet, NOTHING_SKIPPED).figures).toBe(3)
  })

  it('tells when nothing was left out', () => {
    expect(isNothing(NOTHING_SKIPPED)).toBe(true)
    expect(isNothing(skippedBy('Nur Text.', 'Nur Text.', NOTHING_SKIPPED))).toBe(true)
    expect(isNothing(skippedBy('= Kapitel', '= Kapitel', NOTHING_SKIPPED))).toBe(false)
  })
})

describe('skipCall', () => {
  it('moves the counters on in plain Typst, each by what was left out', () => {
    expect(
      skipCall({
        headings: [1, 2],
        figures: 3,
        tables: 0,
        equations: 1,
        listings: 0,
        footnotes: 7,
      }),
    ).toBe(
      '#{ counter(heading).step(level: 1); counter(heading).step(level: 2); ' +
        'counter(figure.where(kind: image)).update(n => n + 3); ' +
        'counter(math.equation).update(n => n + 1); ' +
        'counter(footnote).update(n => n + 7); counter("marginalia-note").update(n => n + 7) }',
    )
  })

  it('names tables and listings by their kinds', () => {
    expect(skipCall({ ...NOTHING_SKIPPED, tables: 2, listings: 1 })).toBe(
      '#{ counter(figure.where(kind: table)).update(n => n + 2); counter(figure.where(kind: raw)).update(n => n + 1) }',
    )
  })
})

describe('selectionOptions', () => {
  const options = {
    title_place: 'page',
    contents: true,
    list_of_figures: true,
    line_height: '1.5',
  }

  it('turns the front matter off for a selection without it', () => {
    expect(selectionOptions(options, { sheets: ['a.typ'], titelei: false })).toEqual({
      title_place: 'none',
      contents: false,
      list_of_figures: false,
      line_height: '1.5',
    })
  })

  it('leaves the options as they are for the whole project and for a selection with it', () => {
    expect(selectionOptions(options, undefined)).toBe(options)
    expect(selectionOptions(options, { sheets: ['a.typ'], titelei: true })).toBe(options)
  })

  it('adds no option the template does not have', () => {
    expect(selectionOptions({}, { sheets: ['a.typ'], titelei: false })).toEqual({})
  })
})

describe('referencesElsewhere', () => {
  const elsewhere = referencesElsewhere(
    SHEETS,
    new Set(['c/drei.typ']),
    DEFAULT_HEADING_NUMBERING,
    supplementsFor('de'),
  )

  it('prints what a reference to a left-out sheet would say, with the whole document’s number', () => {
    expect(elsewhere('sec-tief', null)).toBe('Abschnitt 2.0.1')
    expect(elsewhere('eq-energie', null)).toBe('Gleichung (1)')
    expect(elsewhere('tbl-werte', null)).toBe('Tabelle 1')
    expect(elsewhere('lst-code', null)).toBe('Listing 1')
  })

  it('puts the writer’s own words before the number, and in place of a heading’s', () => {
    expect(elsewhere('fig-eins', 'Bild')).toBe('Bild 1')
    expect(elsewhere('sec-zwei', 'das zweite Kapitel')).toBe('das zweite Kapitel')
    expect(elsewhere('fig-eins', ' ')).toBe('Abbildung 1')
  })

  it('leaves labels of printed sheets and unknown labels to the rest of the preprocessing', () => {
    const printed = referencesElsewhere(
      SHEETS,
      new Set(['a/eins.typ', 'c/drei.typ']),
      DEFAULT_HEADING_NUMBERING,
      supplementsFor('de'),
    )
    expect(printed('fig-eins', null)).toBeNull()
    expect(printed('sec-fehlt', null)).toBeNull()
  })
})
