import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { citeDocument } from '@core/cite/document'
import type { Run } from '@core/cite/format'
import { CITATION_STYLES } from '@core/export/styles'

/**
 * Passages: a work that has a short form is cited by it, "Hdt. 1,5", in every citation style
 * (`core/cite/passage.ts`). The styles are the bundled ones, as an export reads them.
 */

const csl = (name: string): string => readFileSync(resolve('templates/csl', name), 'utf8')
const locales = { 'de-DE': csl('locales-de-DE.xml'), 'en-US': csl('locales-en-US.xml') }
const text = (runs: Run[]): string => runs.map((run) => run.t).join('')

const WORKS = JSON.stringify([
  { id: 'hdt', type: 'classic', author: [{ literal: 'Herodot' }], 'citation-label': 'Hdt.' },
  {
    id: 'en',
    type: 'classic',
    author: [{ literal: 'Aristoteles' }],
    title: 'Nikomachische Ethik',
    'citation-label': 'Arist. EN',
    editor: [{ family: 'Bywater', given: 'Ingram' }],
    publisher: 'Clarendon',
    'publisher-place': 'Oxford',
    issued: { 'date-parts': [[1894]] },
  },
  // As an export of Zotero's leaves it: the line of the Extra field in the note.
  { id: 'bibel', type: 'book', title: 'Die Bibel', note: 'Citation Label: * (LUT)' },
  {
    id: 'kant',
    type: 'book',
    author: [{ family: 'Kant', given: 'Immanuel' }],
    title: 'Kritik der reinen Vernunft',
    publisher: 'Meiner',
    'publisher-place': 'Hamburg',
    issued: { 'date-parts': [[1998]] },
  },
])
const KEYS = new Set(['hdt', 'en', 'bibel', 'kant'])

const cited = (style: string, sheet: string, shortFormsListed = false) => {
  const document = citeDocument({
    ...(shortFormsListed ? { shortFormsListed } : {}),
    sheets: [{ path: 'a.typ', text: sheet }],
    bibliography: [{ text: WORKS, format: 'csl-json' }],
    works: KEYS,
    style: csl(style),
    locales,
    language: 'de',
  })
  return { ...document.formatted, places: document.places.get('a.typ')! }
}

const APA = 'apa.csl'
const NOTES = 'chicago-notes-bibliography.csl'
/** A style of footnotes that says "ebd." of the work before. */
const EBD = 'universitat-freiburg-geschichte.csl'
const NUMBERS = 'ieee.csl'

describe('a passage', () => {
  it('prints as its short form and place in every style the app offers', () => {
    for (const { typst } of CITATION_STYLES) {
      const file = typst === 'chicago-notes' ? NOTES : `${typst}.csl`
      const { cites } = cited(file, 'Eins @hdt[1,5]. Zwei @bibel[Joh 3,16].')
      expect(
        cites.map((cite) => text(cite.runs).replace(/^\(|[).]$/g, '')),
        typst,
      ).toEqual(['Hdt. 1,5', 'Joh 3,16 (LUT)'])
    }
  })

  it('stands where the style puts a citation: in its brackets, or in a footnote', () => {
    const inText = cited(APA, 'Eins @hdt[1,5].')
    expect(inText.cites[0]).toMatchObject({ note: false, lead: [] })
    expect(text(inText.cites[0]!.runs)).toBe('(Hdt. 1,5)')
    const inNote = cited(NOTES, 'Eins @hdt[1,5]. Zwei @hdt.')
    expect(inNote.cites.map((cite) => [cite.note, cite.unit, text(cite.runs)])).toEqual([
      [true, 1, 'Hdt. 1,5.'],
      // A short form that ends in a full stop ends the footnote with it.
      [true, 2, 'Hdt.'],
    ])
    // A style that numbers its works has no brackets of its own for words.
    expect(text(cited(NUMBERS, 'Eins @hdt[1,5].').cites[0]!.runs)).toBe('(Hdt. 1,5)')
  })

  it('is plain words in a footnote the writer wrote, with a style of footnotes', () => {
    const { cites, places } = cited(NOTES, 'Eins.#footnote[Siehe @hdt[3,1] und @kant[S. 9].]')
    expect(cites.map((cite) => [cite.note, text(cite.runs)])).toEqual([
      [false, 'Hdt. 3,1'],
      [false, 'Immanuel Kant, Kritik der reinen Vernunft (Meiner, 1998), 9'],
    ])
    expect(places.made).toBe(0)
  })

  it('stands among other works at its place, parted as the style parts works', () => {
    const sheet =
      'Eins #[vgl. @hdt[1,5]; anders @kant[S. 8]]. Zwei @kant[S. 2] @en[1094a] @hdt[2,1].'
    expect(cited(APA, sheet).cites.map((cite) => text(cite.runs))).toEqual([
      '(vgl. Hdt. 1,5; anders Kant, 1998, S. 8)',
      '(Kant, 1998, S. 2; Arist. EN 1094a; Hdt. 2,1)',
    ])
    const notes = cited(NOTES, sheet)
    expect(notes.cites.map((cite) => [cite.note, text(cite.runs)])).toEqual([
      // Words begin a footnote with a capital; a short form would begin it as it is written.
      [true, 'Vgl. Hdt. 1,5; anders Immanuel Kant, Kritik der reinen Vernunft (Meiner, 1998), 8.'],
      [true, 'Kant, Kritik der reinen Vernunft, 2; Arist. EN 1094a; Hdt. 2,1.'],
    ])
    // Numbers are parted by a comma; words by a semicolon there too.
    expect(text(cited(NUMBERS, sheet).cites[1]!.runs)).toBe('[1, S. 2]; Arist. EN 1094a; Hdt. 2,1')
  })

  it('is words of the sentence in the prose form, and makes no footnote', () => {
    const sheet = 'Wie #cite(<hdt>, form: "prose", supplement: [2,1]) sagt. Und @kant[S. 5].'
    const { cites, places } = cited(NOTES, sheet)
    expect(cites[0]).toMatchObject({ note: false, unit: 0, lead: [] })
    expect(text(cites[0]!.runs)).toBe('Hdt. 2,1')
    // The style's one footnote is the first of the document.
    expect([cites[1]!.note, cites[1]!.unit, places.made]).toEqual([true, 1, 1])
    // A passage has no author and no year to name alone: those forms are the prose form.
    const year = cited(APA, 'Wie #cite(<hdt>, form: "year", supplement: [2,1]) sagt.')
    expect(text(year.cites[0]!.runs)).toBe('Hdt. 2,1')
  })

  it('is never "ebd.", and parts a work from its mention before', () => {
    const sheet = 'A @kant[S. 5]. B @hdt[1,5]. C @hdt[1,6]. D @kant[S. 6]. E @kant[S. 7].'
    expect(cited(EBD, sheet).cites.map((cite) => text(cite.runs))).toEqual([
      'Kant, Immanuel: Kritik der reinen Vernunft, Hamburg 1998, S. 5.',
      'Hdt. 1,5.',
      'Hdt. 1,6.',
      // Another work was cited in between.
      'Kant: Kritik der reinen Vernunft, S. 6.',
      'Ebd., S. 7.',
    ])
  })

  it('is listed when its entry names an edition, and leaves no gap in a style’s numbers', () => {
    const sheet = 'A @hdt[1,5]. B @kant[S. 5]. C @en[1094a]. D @bibel[Joh 3,16].'
    const apa = cited(APA, sheet)
    expect(apa.works!.entries.map((entry) => entry.key)).toEqual(['en', 'kant'])
    // The citation leads to the work in the list, where there is one.
    expect(apa.cites.map((cite) => cite.work)).toEqual([null, 'kant', 'en', null])
    const numbered = cited(NUMBERS, sheet)
    expect(numbered.works!.entries.map((entry) => [entry.key, entry.runs[0]!.t])).toEqual([
      ['kant', '[1]'],
      ['en', '[2]'],
    ])
    // Not printed, it is in the list all the same, or in none.
    const unprinted = cited(APA, 'A #cite(<en>, form: none) B #cite(<hdt>, form: none)')
    expect(unprinted.works!.entries.map((entry) => entry.key)).toEqual(['en'])
    expect(cited(NUMBERS, 'A #cite(<hdt>, form: none)').works).toBeNull()
  })

  it('comes from a BibLaTeX file’s shorthand too', () => {
    const { formatted } = citeDocument({
      sheets: [{ path: 'a.typ', text: 'Eins @krv[A 51/B 75].' }],
      bibliography: '@book{krv, author={Kant, Immanuel}, title={Kritik}, shorthand={KrV}}',
      works: new Set(['krv']),
      style: csl(APA),
      locales,
      language: 'de',
    })
    expect(text(formatted.cites[0]!.runs)).toBe('(KrV A 51/B 75)')
  })

  it('leaves a work without a short form to the style, as before', () => {
    const { cites } = cited(APA, 'Eins @kant[S. 5].')
    expect(text(cites[0]!.runs)).toBe('(Kant, 1998, S. 5)')
  })

  it('is in the list of short forms where that is printed, and then not in the list of works', () => {
    const sheet =
      'A @hdt[1,5]. B @kant[S. 5]. C @en[1094a]. D @bibel[Joh 3,16]. E #cite(<hdt>, form: none)'
    expect(cited(APA, sheet).shortForms).toBeUndefined()
    const apa = cited(APA, sheet, true)
    expect(apa.shortForms!.map((entry) => [entry.key, entry.short, text(entry.runs)])).toEqual([
      // What stands around the mark for the place names the work with it.
      ['bibel', '(LUT)', 'Die Bibel'],
      // With an edition, the work as the style writes it; without, whose it is.
      [
        'en',
        'Arist. EN',
        'Aristoteles. (1894). Nikomachische Ethik (I. Bywater, Hrsg.). Clarendon.',
      ],
      ['hdt', 'Hdt.', 'Herodot'],
    ])
    expect(apa.works!.entries.map((entry) => entry.key)).toEqual(['kant'])
    // A citation leads to its work where the work is listed.
    expect(apa.cites.map((cite) => cite.work)).toEqual(['hdt', 'kant', 'en', 'bibel'])
    // A style that numbers its works keeps them all in its list: a number may have no gap. The
    // entry in this list has no number.
    const numbered = cited(NUMBERS, sheet, true)
    expect(numbered.works!.entries.map((entry) => entry.key)).toEqual(['kant', 'en'])
    expect(text(numbered.shortForms!.find((entry) => entry.key === 'en')!.runs)).toMatch(
      /^Aristoteles, /,
    )
    // Nothing to list without a work that has a short form.
    expect(cited(APA, 'A @kant[S. 5].', true).shortForms).toBeUndefined()
  })

  it('of a record in an archive is its shelf mark and the leaf, and the record is listed with its archive', () => {
    const record = {
      id: 'rat',
      type: 'manuscript',
      title: 'Protokoll der Sitzung des Stadtrats',
      issued: { 'date-parts': [[1848, 3, 18]] },
      archive: 'Stadtarchiv Freiburg',
      'archive-place': 'Freiburg i. Br.',
      archive_collection: 'Ratsprotokolle',
      archive_location: 'C1 Ratsprotokolle 12',
      'citation-label': 'StadtAF, C1 Ratsprotokolle 12, *',
    }
    const of = (style: string, sheet: string, shortFormsListed = false) =>
      citeDocument({
        sheets: [{ path: 'a.typ', text: sheet }],
        bibliography: [{ text: JSON.stringify([record]), format: 'csl-json' }],
        works: new Set(['rat']),
        style: csl(style),
        locales,
        language: 'de',
        ...(shortFormsListed ? { shortFormsListed } : {}),
      }).formatted
    // The same in a style that has rules for archives and in one that has none.
    for (const style of [NOTES, EBD])
      expect(of(style, 'A @rat[fol. 4r]. B @rat.').cites.map((cite) => text(cite.runs))).toEqual([
        'StadtAF, C1 Ratsprotokolle 12, fol. 4r.',
        // Without a leaf, the comma that parted it from the shelf mark goes too.
        'StadtAF, C1 Ratsprotokolle 12.',
      ])
    // The archive is to a record what an edition is to a text: the record is listed, as the style
    // writes it.
    const entry =
      '„Protokoll der Sitzung des Stadtrats“. 18. März 1848. C1 Ratsprotokolle 12. Ratsprotokolle. Stadtarchiv Freiburg, Freiburg i. Br.'
    expect(of(NOTES, 'A @rat[fol. 4r].').works!.entries.map((e) => text(e.runs))).toEqual([entry])
    const listed = of(NOTES, 'A @rat[fol. 4r].', true)
    expect(listed.works).toBeNull()
    expect(listed.shortForms!.map((e) => [e.short, text(e.runs)])).toEqual([
      ['StadtAF, C1 Ratsprotokolle 12', entry],
    ])
  })
})
