import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cslLibrary } from '@core/bib/csl'
import { citeDocument } from '@core/cite/document'
import type { CiteRequest, Run } from '@core/cite/format'
import { formatCitations } from '@core/cite/format'
import { defaultProfile } from '@core/export/profile'
import type { ExportProfile } from '@core/export/profile'
import type { ExportSelection } from '@core/export/selection'
import { SPOTS_INPUT } from '@core/export/spots'
import { ProjectSession } from '@core/project/session'
import { createExporter, loadTemplates, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * The app formats the citations itself, with citeproc-js and a CSL style, and the template sets
 * them from data: what the styles make of the citations, and that the compiler
 * sets the result (the tests at the end need Typst).
 */

const csl = (name: string): string => readFileSync(resolve('templates/csl', name), 'utf8')
const locales = {
  'de-DE': csl('locales-de-DE.xml'),
  'en-US': csl('locales-en-US.xml'),
}
const BIB = [
  '@book{kant, author={Kant, Immanuel}, title={Kritik der reinen Vernunft}, editor={Timmermann, Jens}, year={1998}, publisher={Meiner}, location={Hamburg}, langid={ngerman}}',
  '@book{arendt, author={Arendt, Hannah}, title={Vita activa oder Vom tätigen Leben}, year={1960}, publisher={Kohlhammer}, location={Stuttgart}, langid={ngerman}}',
  '@incollection{weber, author={Weber, Max}, title={Wissenschaft als Beruf}, booktitle={Gesammelte Aufsätze}, editor={Winckelmann, Johannes}, pages={582--613}, year={1988}, publisher={Mohr}, location={Tübingen}, langid={ngerman}}',
  '@book{bibel, title={Die Bibel}, year={2016}, publisher={Bibelwerk}, location={Stuttgart}, options={skipbib}, langid={ngerman}}',
  // A work that is cited by a short form: a citation of it is a passage (`passages.test.ts`).
  '@book{hdt, author={Herodot}, shorthand={Hdt.}}',
].join('\n')
const KEYS = new Set(['kant', 'arendt', 'weber', 'bibel'])
/** A style that names the footnote of the first mention: "Kant (wie Anm. 3), S. 7." */
const ANM_STYLE = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0" default-locale="de-DE">
  <info><title>wie Anm.</title><id>anm</id><updated>2026-12-03T00:00:00+00:00</updated></info>
  <citation><layout delimiter="; " suffix=".">
    <choose>
      <if position="subsequent">
        <names variable="author"><name form="short"/></names>
        <group prefix=" (" suffix=")"><text value="wie Anm. "/><text variable="first-reference-note-number"/></group>
      </if>
      <else><names variable="author"><name/></names><text variable="title" prefix=": "/></else>
    </choose>
    <group prefix=", "><label variable="locator" form="short" suffix=" "/><text variable="locator"/></group>
  </layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`
const library = cslLibrary(BIB, KEYS, 'de')

const text = (runs: Run[]): string => runs.map((run) => run.t).join('')
const work = (key: string, supplement: string | null = null, prefix = '') => ({
  key,
  supplement,
  prefix,
})
const inText = (unit: number, ...works: CiteRequest['works']): CiteRequest => ({
  works,
  form: null,
  unit,
  inNote: false,
  led: false,
})
const format = (style: string, cites: CiteRequest[]) =>
  formatCitations({
    style: csl(style),
    locales,
    language: 'de',
    items: library.items,
    cites,
    unlisted: library.unlisted,
  })

describe('formatCitations', () => {
  it('sets a style with footnotes: the first mention, the same place again, words around', () => {
    const { cites, notes } = format('universitat-freiburg-geschichte.csl', [
      inText(1, work('kant', 'S. 5')),
      inText(2, work('kant', 'S. 6', 'vgl. ')),
      inText(3, work('weber', 'S. 590', 'vgl. '), work('arendt', 'S. 2', 'anders ')),
      inText(4, work('kant', 'S. 11, dort weitere Belege')),
      inText(5, work('kant', 'S. 12')),
    ])
    expect(notes).toBe(true)
    expect(cites.map((cite) => cite.note)).toEqual([true, true, true, true, true])
    expect(cites.map((cite) => text(cite.runs))).toEqual([
      'Kant, Immanuel: Kritik der reinen Vernunft, hg. von Timmermann, Jens, Hamburg 1998, S. 5.',
      'Vgl. ebd., S. 6.',
      'Vgl. Weber, Max: Wissenschaft als Beruf, in: Winckelmann, Johannes (Hg.): Gesammelte Aufsätze, Tübingen 1988, S. 582–613, S. 590; anders Arendt, Hannah: Vita activa oder Vom tätigen Leben, Stuttgart 1960, S. 2.',
      'Kant: Kritik der reinen Vernunft, S. 11, dort weitere Belege.',
      'Ebd., S. 12.',
    ])
    expect(cites[0]!.runs[0]).toEqual({ t: 'Kant, Immanuel', b: true })
  })

  it('sets a citation in the writer’s own footnote as a part of the writer’s sentence', () => {
    const inNote = (unit: number, led: boolean, ...works: CiteRequest['works']): CiteRequest => ({
      works,
      form: null,
      unit,
      inNote: true,
      led,
    })
    const { cites } = format('universitat-freiburg-geschichte.csl', [
      inNote(1, false, work('kant', 'S. 5')),
      inNote(2, true, work('kant', 'S. 6')),
      inNote(3, false, work('kant', 'S. 7')),
    ])
    expect(cites.map((cite) => cite.note)).toEqual([false, false, false])
    expect(cites.map((cite) => text(cite.runs))).toEqual([
      'Kant, Immanuel: Kritik der reinen Vernunft, hg. von Timmermann, Jens, Hamburg 1998, S. 5',
      'ebd., S. 6',
      'Ebd., S. 7',
    ])
  })

  it('prints the kind of place as the style has it', () => {
    const chicago = format('chicago-notes-bibliography.csl', [
      inText(1, work('kant', 'S. 5')),
      inText(2, work('bibel', 'V. 3,16')),
      inText(3, work('arendt', 'Z. 12')),
    ])
    expect(chicago.cites.map((cite) => text(cite.runs).split(', ').at(-1))).toEqual([
      '5.',
      '3,16.',
      'Zeile 12.',
    ])
    const apa = format('apa.csl', [inText(0, work('kant', 'Kap. 3'))])
    expect(apa.notes).toBe(false)
    expect(apa.cites[0]).toMatchObject({ note: false })
    expect(text(apa.cites[0]!.runs)).toBe('(Kant, 1998, Kapitel 3)')
  })

  it('lists the works in the style’s order, without those that stay out of the list', () => {
    const { works } = format('chicago-notes-bibliography.csl', [
      inText(1, work('weber')),
      inText(2, work('kant')),
      inText(3, work('bibel', 'V. 1')),
    ])
    expect(works!.entries.map((entry) => entry.key)).toEqual(['kant', 'weber'])
    expect(works!.hanging).toBe(true)
    expect(text(works!.entries[0]!.runs)).toBe(
      'Kant, Immanuel. Kritik der reinen Vernunft. Herausgegeben von Jens Timmermann. Meiner, 1998.',
    )
    expect(works!.entries[0]!.runs[1]).toEqual({ t: 'Kritik der reinen Vernunft', i: true })
  })

  it('numbers the works for a style that cites by number', () => {
    const { cites, works } = format('ieee.csl', [inText(0, work('weber')), inText(0, work('kant'))])
    expect(cites.map((cite) => text(cite.runs))).toEqual(['[1]', '[2]'])
    expect(works!.numbered).toBe(true)
    expect(works!.entries[0]!.runs[0]).toEqual({ t: '[1]', part: 'left' })
  })

  it('lists a work that stays out of the list all the same where its number must lead to it', () => {
    const { cites, works } = format('ieee.csl', [
      inText(0, work('weber')),
      inText(0, work('bibel', 'V. 1')),
      inText(0, work('kant')),
    ])
    expect(cites.map((cite) => text(cite.runs))).toEqual(['[1]', '[2, V. 1]', '[3]'])
    expect(works!.entries.map((entry) => entry.key)).toEqual(['weber', 'bibel', 'kant'])
    expect(works!.entries.map((entry) => entry.runs[0]!.t)).toEqual(['[1]', '[2]', '[3]'])
  })

  it('gives a classical work as one only to a style that has rules for it', () => {
    const bib =
      '@book{en, author={Aristoteles}, title={Nikomachische Ethik}, shorttitle={EN}, editor={Bywater, Ingram}, year={1894}, publisher={Clarendon}, location={Oxford}, entrysubtype={classical}}'
    const cited = (style: string) =>
      citeDocument({
        sheets: [{ path: 'a.typ', text: 'Eins @en[1094a].' }],
        bibliography: bib,
        works: new Set(['en']),
        style: csl(style),
        locales,
        language: 'de',
      }).formatted
    // Chicago cites a classical work by its short title, and has no year for it.
    expect(text(cited('chicago-author-date.csl').cites[0]!.runs)).toBe('(Aristoteles, EN, 1094a)')
    // A style without such rules sets the book it is, whole.
    const freiburg = cited('universitat-freiburg-geschichte.csl')
    expect(text(freiburg.works!.entries[0]!.runs)).toBe(
      'Aristoteles: Nikomachische Ethik, hg. von Bywater, Ingram, Oxford 1894.',
    )
    expect(text(cited('ieee.csl').works!.entries[0]!.runs)).toBe(
      '[1]Aristoteles, Nikomachische Ethik. Oxford: Clarendon, 1894.',
    )
  })

  it('names the footnote of the first mention as a number the template counts again', () => {
    const { cites } = formatCitations({
      style: ANM_STYLE,
      locales,
      language: 'de',
      items: library.items,
      cites: [
        inText(3, work('kant', 'S. 5')),
        inText(4, work('arendt')),
        inText(9, work('kant', 'S. 7')),
      ],
    })
    expect(text(cites[2]!.runs)).toBe('Kant (wie Anm. 3), S. 7.')
    expect(cites[2]!.runs).toContainEqual({ t: '3', ref: 3 })
  })

  it('leaves digits alone that only look like its count of the footnotes', () => {
    const numbers = cslLibrary(
      [
        '@article{studie, author={Meier, Anna}, title={The 8100042 inhabitants of 8100003 towns}, journal={Demografie}, year={2024}, url={https://pubmed.ncbi.nlm.nih.gov/38100003/}, langid={english}}',
        '@book{kant, author={Kant, Immanuel}, title={Kritik der reinen Vernunft}, year={1998}, langid={ngerman}}',
      ].join('\n'),
      new Set(['studie', 'kant']),
      'de',
    )
    const cites = [
      inText(3, work('studie')),
      inText(4, work('kant')),
      inText(9, work('studie', 'S. 7')),
    ]
    const noted = formatCitations({
      style: ANM_STYLE,
      locales,
      language: 'de',
      items: numbers.items,
      cites,
    })
    // 8100042 was never the number of a footnote here; the note of the first mention still is one.
    expect(text(noted.cites[0]!.runs)).toContain('The 8100042 inhabitants')
    expect(text(noted.cites[2]!.runs)).toBe('Meier (wie Anm. 3), S. 7.')
    const listed = formatCitations({
      style: csl('apa.csl'),
      locales,
      language: 'de',
      items: numbers.items,
      cites,
    })
    const entry = text(listed.works!.entries.find((e) => e.key === 'studie')!.runs)
    expect(entry).toContain('The 8100042 inhabitants of 8100003 towns')
    expect(entry).toContain('https://pubmed.ncbi.nlm.nih.gov/38100003/')
  })

  it('writes a name or a year in a sentence itself where the style cannot', () => {
    const say = (form: string, key = 'kant', supplement: string | null = null): CiteRequest => ({
      works: [work(key, supplement)],
      form,
      unit: form === 'prose' ? 1 : 0,
      inNote: false,
      led: false,
    })
    const notes = format('universitat-freiburg-geschichte.csl', [
      say('prose', 'kant', 'S. 5'),
      say('author', 'weber'),
      say('year', 'arendt'),
    ])
    expect(notes.cites[0]).toMatchObject({ lead: [{ t: 'Kant' }], note: true })
    expect(text(notes.cites[0]!.runs)).toMatch(/^Kant, Immanuel: Kritik der reinen Vernunft/)
    expect(notes.cites.slice(1).map((cite) => [text(cite.runs), cite.note])).toEqual([
      ['Weber', false],
      ['1960', false],
    ])
    // The works that are only named are in the list all the same.
    expect(notes.works!.entries.map((entry) => entry.key)).toEqual(['arendt', 'kant', 'weber'])

    const numbers = format('ieee.csl', [say('prose')])
    expect(numbers.cites[0]).toMatchObject({ lead: [{ t: 'Kant ' }], note: false })
    expect(text(numbers.cites[0]!.runs)).toBe('[1]')

    const apa = format('apa.csl', [say('prose', 'kant', 'S. 5'), say('author'), say('year')])
    expect(apa.cites.map((cite) => text([...cite.lead, ...cite.runs]))).toEqual([
      'Kant (1998, S. 5)',
      'Kant',
      '1998',
    ])
  })

  it('keeps the letter of a year two works share, and the place, where the year stands alone', () => {
    const bib = [
      '@book{eco1, author={Eco, Umberto}, title={Wie man eine Arbeit schreibt}, year={1977}}',
      '@book{eco2, author={Eco, Umberto}, title={Zeichen}, year={1977}}',
    ].join('\n')
    const items = cslLibrary(bib, new Set(['eco1', 'eco2']), 'de').items
    const say = (form: string | null, key: string, supplement: string | null): CiteRequest => ({
      works: [work(key, supplement)],
      form,
      unit: 0,
      inNote: false,
      led: false,
    })
    const cites = [
      say(null, 'eco1', null),
      say('year', 'eco2', 'S. 7'),
      say('year', 'eco1', null),
      say('prose', 'eco2', null),
    ]
    const made = (style: string) =>
      formatCitations({ style: csl(style), locales, language: 'de', items, cites }).cites.map(
        (cite) => text([...cite.lead, ...cite.runs]),
      )
    expect(made('apa.csl')).toEqual(['(Eco, 1977a)', '1977b, S. 7', '1977a', 'Eco (1977b)'])
    expect(made('chicago-author-date.csl')).toEqual([
      '(Eco 1977a)',
      '1977b, 7',
      '1977a',
      'Eco (1977b)',
    ])
    // A style that names no year has no letter for one: the year as the work has it.
    expect(made('ieee.csl').slice(1, 3)).toEqual(['1977, S. 7', '1977'])
  })
})

describe('several works in a form that names the author or the year', () => {
  const book = (id: string, family: string, year: number, title: string) => ({
    id,
    type: 'book',
    author: [{ family, given: 'X.' }],
    title,
    issued: { 'date-parts': [[year]] },
  })
  const items = [
    book('koselleck', 'Koselleck', 1979, 'Vergangene Zukunft'),
    book('habermas', 'Habermas', 1962, 'Strukturwandel'),
    book('theorie', 'Habermas', 1981, 'Theorie'),
    book('arendt', 'Arendt', 1958, 'Vita activa'),
  ]
  type Works = CiteRequest['works']
  const print = (style: string, cites: [string | null, Works][], more: Partial<CiteRequest> = {}) =>
    formatCitations({
      style: style.startsWith('<') ? style : csl(style),
      locales,
      language: 'de',
      items,
      cites: cites.map(([form, works]) => ({
        works,
        form,
        unit: 0,
        inNote: false,
        led: false,
        ...more,
      })),
    }).cites.map((cite) => text([...cite.lead, ...cite.runs]))
  const forms = (style: string, works: Works): string[] =>
    print(
      style,
      ['prose', 'year', 'author'].map((form) => [form, works]),
    )

  const one = [work('koselleck', 'S. 349')]
  const two = [work('koselleck', 'S. 349'), work('habermas')]
  const three = [...two, work('arendt', 'S. 3')]

  it('names every author, each with the year and the place of the work (APA, Harvard)', () => {
    for (const style of ['apa.csl', 'harvard-cite-them-right.csl']) {
      expect(forms(style, one)).toEqual(['Koselleck (1979, S. 349)', '1979, S. 349', 'Koselleck'])
      // The order is the style's: by name.
      expect(forms(style, two)).toEqual([
        'Habermas (1962) und Koselleck (1979, S. 349)',
        '1962; 1979, S. 349',
        'Habermas und Koselleck',
      ])
      expect(forms(style, three)).toEqual([
        'Arendt (1958, S. 3), Habermas (1962) und Koselleck (1979, S. 349)',
        '1958, S. 3; 1962; 1979, S. 349',
        'Arendt, Habermas und Koselleck',
      ])
    }
  })

  it('keeps the order they are written in where the style does not sort (Chicago)', () => {
    const style = 'chicago-author-date.csl'
    expect(forms(style, one)).toEqual(['Koselleck (1979, 349)', '1979, 349', 'Koselleck'])
    expect(forms(style, two)).toEqual([
      'Koselleck (1979, 349) und Habermas (1962)',
      '1979, 349; 1962',
      'Koselleck und Habermas',
    ])
    expect(forms(style, three)).toEqual([
      'Koselleck (1979, 349), Habermas (1962) und Arendt (1958, 3)',
      '1979, 349; 1962; 1958, 3',
      'Koselleck, Habermas und Arendt',
    ])
  })

  it('names the author alone where the style has no year and the work no place (MLA)', () => {
    const style = 'modern-language-association.csl'
    expect(forms(style, one)).toEqual(['Koselleck (349)', '1979, S. 349', 'Koselleck'])
    expect(forms(style, two)).toEqual([
      'Koselleck (349) und Habermas',
      '1979, S. 349 und 1962',
      'Koselleck und Habermas',
    ])
    expect(forms(style, three)).toEqual([
      'Koselleck (349), Habermas und Arendt (3)',
      '1979, S. 349, 1962 und 1958, S. 3',
      'Koselleck, Habermas und Arendt',
    ])
  })

  it('names an author of several works once', () => {
    const works = [work('habermas'), work('koselleck'), work('theorie')]
    expect(forms('apa.csl', works)).toEqual([
      'Habermas (1962, 1981) und Koselleck (1979)',
      '1962, 1981; 1979',
      'Habermas und Koselleck',
    ])
    // Two places of one work, where nothing but places stands in the brackets.
    const places = [work('habermas', 'S. 1'), work('habermas', 'S. 2')]
    expect(print('modern-language-association.csl', [['prose', places]])).toEqual([
      'Habermas (1; 2)',
    ])
  })

  it('says the writer’s words once, in the order they are written in', () => {
    const said = [work('koselleck', 'S. 3, passim', 'vgl. '), work('habermas', null, 'anders ')]
    expect(forms('apa.csl', said)).toEqual([
      'vgl. Koselleck (1979, S. 3, passim); anders Habermas (1962)',
      'vgl. 1979, S. 3, passim; anders 1962',
      'vgl. Koselleck; anders Habermas',
    ])
    expect(forms('modern-language-association.csl', said)).toEqual([
      'vgl. Koselleck (3, passim); anders Habermas',
      'vgl. 1979, S. 3, passim; anders 1962',
      'vgl. Koselleck; anders Habermas',
    ])
    // Words before the first work alone are said of all of them.
    expect(forms('apa.csl', [work('koselleck', null, '_vgl._ '), work('habermas')])[0]).toBe(
      'vgl. Koselleck (1979) und Habermas (1962)',
    )
    // And around one work.
    expect(forms('chicago-author-date.csl', said.slice(0, 1))).toEqual([
      'vgl. Koselleck (1979, 3, passim)',
      'vgl. 1979, 3, passim',
      'vgl. Koselleck',
    ])
  })

  it('has the first mention and the repeated one where the normal form has them', () => {
    const style = csl('chicago-author-date.csl').replace(
      /<citation[\s\S]*?<layout[^>]*>/,
      (layout) =>
        `${layout}<choose><if position="ibid"><text value="EBD "/></if><else-if position="first"><text value="ERST "/></else-if></choose>`,
    )
    const cites = (form: string | null): [string | null, Works][] => [
      [null, [work('habermas')]],
      [form, [work('habermas'), work('koselleck')]],
      [null, [work('koselleck')]],
    ]
    for (const more of [{}, { inNote: true, unit: 1 }]) {
      expect(print(style, cites(null), more)).toEqual([
        '(ERST Habermas 1962)',
        '(EBD Habermas 1962; ERST Koselleck 1979)',
        '(EBD Koselleck 1979)',
      ])
      expect(print(style, cites('prose'), more)).toEqual([
        '(ERST Habermas 1962)',
        'Habermas (EBD 1962) und Koselleck (ERST 1979)',
        '(EBD Koselleck 1979)',
      ])
      // A name alone is no mention of the work.
      expect(print(style, cites('author'), more).slice(1)).toEqual([
        'Habermas und Koselleck',
        '(ERST Koselleck 1979)',
      ])
    }
  })
})

describe('the citations of an older project', () => {
  const said = (form: string | null, ...works: CiteRequest['works']): CiteRequest => ({
    works,
    form,
    unit: 0,
    inNote: false,
    led: false,
  })
  const made = (style: string, cites: CiteRequest[]) =>
    format(style, cites).cites.map((cite) => text([...cite.lead, ...cite.runs]))

  it('reads a place and the words around it as Typst’s markup, which they were', () => {
    const cites = [
      said(null, work('kant', 'S. 5--7')),
      said(null, work('kant', 'S.~5 f.')),
      said(null, work('kant', 'S. 5\\, 7')),
      said(null, work('kant', 'S. 5 #emph[f.]')),
      said(null, work('arendt', 's. v. "Sein"')),
    ]
    expect(made('apa.csl', cites)).toEqual([
      '(Kant, 1998, S. 5–7)',
      // The style parts the word from the place itself.
      '(Kant, 1998, S. 5 f.)',
      '(Kant, 1998, S. 5, 7)',
      '(Kant, 1998, S. 5 f.)',
      '(Arendt, 1960, Sub verbo „Sein“)',
    ])
    const [words] = format('apa.csl', [
      said(null, work('kant', 'S. 5, _passim_ und *fett*', 'vgl. _etwa_ ')),
    ]).cites
    expect(words!.runs).toEqual([
      { t: '(vgl. ' },
      { t: 'etwa', i: true },
      { t: ' Kant, 1998, S. 5, ' },
      { t: 'passim', i: true },
      { t: ' und ' },
      { t: 'fett', b: true },
      { t: ')' },
    ])
    // The year alone, written by the app, has the place as text.
    expect(made('ieee.csl', [said('year', work('kant', 'S. 5--7'))])).toEqual(['1998, S. 5–7'])
  })

  it('names the author alone in a sentence where the style has nothing but a place to add', () => {
    expect(
      made('modern-language-association.csl', [
        said('prose', work('kant')),
        said('prose', work('kant', 'S. 9')),
      ]),
    ).toEqual(['Kant', 'Kant (9)'])
  })

  it('keeps the writer’s order of the works where words stand before them', () => {
    expect(
      made('apa.csl', [
        said(null, work('kant'), work('arendt')),
        said(null, work('kant', 'S. 7', 'vgl. '), work('arendt', null, 'anders ')),
        said(null, work('weber'), work('arendt', null, 'anders ')),
      ]),
    ).toEqual([
      // Without words the style sorts the works by name.
      '(Arendt, 1960; Kant, 1998)',
      '(vgl. Kant, 1998, S. 7; anders Arendt, 1960)',
      '(Weber, 1988; anders Arendt, 1960)',
    ])
  })

  it('names the author before a number in the writer’s own footnote too', () => {
    const inNote: CiteRequest = {
      works: [work('kant', 'S. 6')],
      form: 'prose',
      unit: 1,
      inNote: true,
      led: true,
    }
    expect(made('ieee.csl', [inNote])).toEqual(['Kant [1, S. 6]'])
    // A style of footnotes says the name itself there.
    expect(made('universitat-freiburg-geschichte.csl', [inNote])[0]).toMatch(/^Kant, Immanuel: /)
  })

  it('sets a citation in the full form as the list of works has the work', () => {
    const full = [said('full', work('kant')), said(null, work('arendt'))]
    const apa = format('apa.csl', full)
    expect(text(apa.cites[0]!.runs)).toBe(
      'Kant, I. (1998). Kritik der reinen Vernunft (J. Timmermann, Hrsg.). Meiner.',
    )
    expect(apa.cites[0]!.note).toBe(false)
    expect(apa.works!.entries.map((entry) => entry.key)).toEqual(['arendt', 'kant'])
    // Without the number the list puts before it; and no footnote is made of it.
    const ieee = format('ieee.csl', full)
    expect(text(ieee.cites[0]!.runs)).toMatch(/^I\. Kant, Kritik der reinen Vernunft/)
    const notes = format('chicago-notes-bibliography.csl', full)
    expect(notes.cites.map((cite) => cite.note)).toEqual([false, true])
  })

  it('prints what is italic in a title of the literature file', () => {
    const items = cslLibrary(
      '@article{dna, author={Lee, Kim}, title={A {DNA} study of \\emph{Faust}}, journal={Nature}, volume={3}, year={2020}, langid={english}}',
      new Set(['dna']),
      'de',
    ).items
    const { works } = formatCitations({
      style: csl('chicago-author-date.csl'),
      locales,
      language: 'de',
      items,
      cites: [said(null, work('dna'))],
    })
    // The style sets an English title in capitals: the protected word stays as it is.
    expect(works!.entries[0]!.runs.slice(0, 3)).toEqual([
      { t: 'Lee, Kim. 2020. „A DNA Study of ' },
      { t: 'Faust', i: true },
      { t: '“. ' },
    ])
  })
})

describe('a literature file of CSL data', () => {
  const WORKS = JSON.stringify([
    {
      id: 'beethoven',
      type: 'book',
      title: 'Briefe',
      author: [{ family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' }],
      publisher: 'Henle',
      'publisher-place': 'München',
      issued: { 'date-parts': [[1996]] },
      language: 'de-DE',
    },
    // The same key as the BibTeX file has: the file that stands first has the work.
    {
      id: 'kant',
      type: 'book',
      title: 'Aus der anderen Datei',
      issued: { 'date-parts': [[2001]] },
    },
  ])
  const cited = (bibliography: Parameters<typeof citeDocument>[0]['bibliography']) => {
    const { formatted } = citeDocument({
      sheets: [{ path: 'a.typ', text: 'Eins @beethoven[S. 5] und zwei @kant.' }],
      bibliography,
      works: new Set(['beethoven', 'kant']),
      style: csl('apa.csl'),
      locales,
      language: 'de',
    })
    return {
      cites: formatted.cites.map((cite) => text(cite.runs)),
      works: formatted.works!.entries.map((entry) => text(entry.runs)),
    }
  }

  it('is formatted from its works as they are, with the parts of a name BibTeX has no place for', () => {
    const { cites, works } = cited([
      { text: BIB, format: 'bibtex' },
      { text: WORKS, format: 'csl-json' },
    ])
    expect(cites).toEqual(['(van Beethoven, 1996, S. 5)', '(Kant, 1998)'])
    expect(works).toEqual([
      'Kant, I. (1998). Kritik der reinen Vernunft (J. Timmermann, Hrsg.). Meiner.',
      'van Beethoven, L. (1996). Briefe. Henle.',
    ])
  })

  it('has the work of a key when it stands before the other file', () => {
    const { cites } = cited([
      { text: WORKS, format: 'csl-json' },
      { text: BIB, format: 'bibtex' },
    ])
    expect(cites[1]).toBe('(Aus der anderen Datei, 2001)')
  })
})

describe('citeDocument', () => {
  it('counts the footnotes of the document: the writer’s own, and those the style makes', () => {
    const sheets = [
      {
        path: 'a.typ',
        text: 'Eins.#footnote[Nur Worte.] Zwei @kant[S. 5]. Drei.#footnote[Vgl. @kant[S. 6].]',
      },
      {
        path: 'b.typ',
        text: 'Vier #cite(<weber>, form: "year"), fünf @kant[S. 9] und nichts #cite(<arendt>, form: none).',
      },
    ]
    const { places, formatted } = citeDocument({
      sheets,
      bibliography: BIB,
      works: KEYS,
      style: csl('universitat-freiburg-geschichte.csl'),
      locales,
      language: 'de',
    })
    expect(formatted.cites.map((cite) => [cite.unit, cite.note, text(cite.runs)])).toEqual([
      [
        2,
        true,
        'Kant, Immanuel: Kritik der reinen Vernunft, hg. von Timmermann, Jens, Hamburg 1998, S. 5.',
      ],
      [3, false, 'ebd., S. 6'],
      [0, false, '1988'],
      [4, true, 'Ebd., S. 9.'],
    ])
    // The writer's note that holds a citation gets a label; the one that prints nothing a place of its own.
    expect(places.get('a.typ')!.notes).toEqual([{ at: sheets[0]!.text.length, unit: 3 }])
    expect(places.get('b.typ')!.cites.map((cite) => cite.index)).toEqual([2, 3, null])
    expect(formatted.works!.entries.map((entry) => entry.key)).toEqual(['arendt', 'kant', 'weber'])
  })

  it('formats some sheets as a part of the whole document', () => {
    const sheets = [
      { path: 'a.typ', text: 'Eins @kant[S. 5]. Zwei @weber.#footnote[Nur Worte.]' },
      { path: 'b.typ', text: 'Drei @kant[S. 9] und @arendt.' },
    ]
    const cited = (style: string) =>
      citeDocument({
        sheets,
        printed: new Set(['b.typ']),
        bibliography: BIB,
        works: KEYS,
        style: csl(style),
        locales,
        language: 'de',
      })
    const notes = cited('universitat-freiburg-geschichte.csl')
    // The sheet that is left out has no places, and says how many footnotes its citations make.
    expect(notes.places.get('a.typ')).toEqual({ cites: [], notes: [], made: 2 })
    expect(notes.places.get('b.typ')!.cites.map((cite) => cite.index)).toEqual([2, 3])
    // Kant was named in the sheet before: the short form, in the fourth footnote of the document.
    expect(notes.formatted.cites.map((cite) => [cite.unit, text(cite.runs)])).toEqual([
      [1, ''],
      [2, ''],
      [4, 'Kant: Kritik der reinen Vernunft, S. 9.'],
      [5, 'Arendt, Hannah: Vita activa oder Vom tätigen Leben, Stuttgart 1960.'],
    ])
    // The list has the works of the printed sheet.
    expect(notes.formatted.works!.entries.map((entry) => entry.key)).toEqual(['arendt', 'kant'])

    // A numbered style keeps the numbers of the whole document.
    const numbers = cited('ieee.csl')
    expect(numbers.formatted.cites.slice(2).map((cite) => text(cite.runs))).toEqual([
      '[1, S. 9]',
      '[3]',
    ])
    expect(numbers.formatted.works!.entries.map((entry) => entry.runs[0]!.t)).toEqual([
      '[1]',
      '[3]',
    ])
  })

  it('takes the writer’s full stop behind a citation that ends a sentence itself', () => {
    const bib = '@book{frage, author={Kant, Immanuel}, title={Was ist Aufklärung?}, year={1784}}'
    const sheets = [{ path: 'a.typ', text: 'Eins.#footnote[Dazu @frage[S. 5]. Und @frage.]' }]
    const { places } = citeDocument({
      sheets,
      bibliography: bib,
      works: new Set(['frage']),
      style: csl('universitat-freiburg-geschichte.csl'),
      locales,
      language: 'de',
    })
    const text = sheets[0]!.text
    expect(places.get('a.typ')!.cites.map((cite) => text.slice(cite.from, cite.to))).toEqual([
      // The first mention ends in its year, the second in the title's question mark.
      '@frage[S. 5]',
      '@frage.',
    ])
  })
})

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

/**
 * A project with one sheet, exported; `style` is a CSL text in place of the profile's style. `also` adds sheets behind it (by their file's name) and prints only some of all.
 */
async function exported(
  sheet: string,
  profile: ExportProfile,
  style?: string,
  also?: { sheets: Record<string, string>; selection: ExportSelection },
): Promise<{ diagnostics: unknown; evaluate: <T>(code: string, inputs?: string[]) => Promise<T> }> {
  dir = await mkdtemp(join(tmpdir(), 'ez-citeproc-'))
  const root = join(dir, 'Arbeit')
  await mkdir(join(root, 'content'), { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(join(root, 'content', 'belege.typ'), sheet)
  for (const [name, text] of Object.entries(also?.sheets ?? {}))
    await writeFile(join(root, 'content', name), text)
  await writeFile(join(root, 'library.bib'), BIB)
  // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
  if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
  // A style of the test's own is one of the project's, in its folder of styles.
  if (style) {
    await mkdir(join(root, 'styles'), { recursive: true })
    await writeFile(join(root, 'styles', 'style.csl'), style)
  }
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  const exporter = createExporter({
    host: { session: () => opened.value, root } as unknown as ProjectHost,
    templatesDir: TEMPLATES,
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(null),
    log: () => undefined,
  })
  const done = await exporter.preview(
    style ? { ...profile, citationStyle: 'styles/style.csl' } : profile,
    also?.selection,
  )
  expect(done).toMatchObject({ ok: true })
  return {
    diagnostics: done.diagnostics,
    evaluate: async <T>(code: string, inputs: string[] = []): Promise<T> => {
      const run = await spawnEvaluator(binary)(root, code, {
        fontPaths: [join(TEMPLATES, 'fonts')],
        inputs,
      })
      expect(run.code).toBe(0)
      return JSON.parse(run.stdout) as T
    },
  }
}

const SHEET = [
  '= Belege',
  '',
  'Im Text @kant[S. 5]. Mit Worten #[vgl. @weber[S. 590]; anders @arendt[S. 2]].',
  '',
  'In einer Fußnote.#footnote[Vgl. @kant[S. 6]; anders @arendt[S. 3].] Im Satz sagt #cite(<weber>, form: "prose") es.',
  '',
  '#quote(block: true, attribution: [@kant[S. 7]])[Ein Zitat mit seiner Quelle.]',
  '',
  // The source as the work's label alone, as a hand may write it.
  '#quote(block: true, attribution: <arendt>)[Noch ein Zitat.]',
].join('\n')
/**
 * The writer's note, and five the style makes: two in the text, the name in the sentence, and the
 * sources of the two quotes.
 */
const NOTES = 6

describe.skipIf(!installed)('citations formatted by the app, with the real Typst compiler', () => {
  it(
    'are set by every template, with no citation left to the compiler',
    { timeout: 240_000 },
    async () => {
      const { templates } = await loadTemplates(TEMPLATES)
      for (const { info } of templates) {
        const { diagnostics, evaluate } = await exported(SHEET, {
          ...defaultProfile('chicago-notes'),
          template: info.id,
        })
        expect(diagnostics, info.id).toEqual([])
        expect(
          await evaluate('(query(footnote).len(), query(cite).len(), query(<ezetta-works>).len())'),
          info.id,
        ).toEqual([NOTES, 0, 1])
        if (dir) await rm(dir, { recursive: true, force: true })
      }
    },
  )

  it(
    'set a passage by its short form, in the text and in a footnote',
    { timeout: 60_000 },
    async () => {
      const sheet = 'Im Text @hdt[1,5]. Mit Worten #[vgl. @hdt[2,1]; anders @kant[S. 5]].'
      for (const [style, notes] of [
        ['apa-7', 0],
        ['chicago-notes', 2],
      ] as const) {
        const { diagnostics, evaluate } = await exported(sheet, {
          ...defaultProfile(style),
          template: 'monographie',
        })
        expect(diagnostics, style).toEqual([])
        expect(await evaluate('(query(footnote).len(), query(cite).len())'), style).toEqual([
          notes,
          0,
        ])
        // What the template sets: the short form and the place, and the other work as the style has it.
        const data = readFileSync(join(dir!, 'Arbeit', '_build', 'citations.json'), 'utf8')
        expect(data, style).toContain('Hdt. 1,5')
        expect(data, style).toContain('Hdt. 2,1; anders ')
        if (dir) await rm(dir, { recursive: true, force: true })
      }
    },
  )

  it('are set in the text by a style without footnotes', { timeout: 60_000 }, async () => {
    const { diagnostics, evaluate } = await exported(SHEET, {
      ...defaultProfile('apa-7'),
      template: 'monographie',
    })
    expect(diagnostics).toEqual([])
    expect(await evaluate('query(footnote).len()')).toBe(1)
    // The template editor finds the citations and the list of works, as it finds the compiler's own.
    const marks = 'query(<ezetta-spot>).map(m => m.value).filter(m => m.s == "a").map(m => m.id)'
    const spots = await evaluate<string[]>(marks, [SPOTS_INPUT])
    const count = (id: string): number => spots.filter((spot) => spot === id).length
    expect([count('citations'), count('bibliography')]).toEqual([7, 1])
  })

  it(
    'are set in the cells of a table, also of a table in a figure',
    { timeout: 60_000 },
    async () => {
      // A table with a caption is the first argument of its figure: its cells are text all the same.
      const sheet = [
        '= Tabelle',
        '',
        '#figure(table(columns: 2, table.header[A][nach @kant],',
        '  [bloß @arendt[S. 3]], [x], table.cell(colspan: 2)[und #cite(<weber>, form: "prose")]),',
        '  caption: [Werte nach @weber]) <tbl-werte>',
        '',
        '#table(columns: 1, [ohne Abbildung @kant[S. 3]])',
      ].join('\n')
      const { diagnostics, evaluate } = await exported(sheet, {
        ...defaultProfile('apa-7'),
        template: 'monographie',
      })
      expect(diagnostics).toEqual([])
      expect(await evaluate('(query(<ezetta-cite>).len(), query(cite).len())')).toEqual([5, 0])
    },
  )

  it(
    'print a citation the app does not read as its key, and export all the same',
    { timeout: 60_000 },
    async () => {
      // Code of the compiler's is not the app's to read: the citations in it stay as written, and
      // the document has no bibliography of the compiler's to set them from.
      const sheet = [
        'Ein Beleg @kant[S. 5].',
        '',
        '#let verborgen = [Hier @arendt und #cite(<weber>, form: "prose").]',
        '#verborgen',
      ].join('\n')
      const { diagnostics, evaluate } = await exported(sheet, {
        ...defaultProfile('apa-7'),
        template: 'monographie',
      })
      expect(diagnostics).toEqual([])
      expect(await evaluate('query(<ezetta-cite>).len()')).toBe(1)
    },
  )

  it('name another footnote by the number the document gives it', { timeout: 60_000 }, async () => {
    // A comment that is printed as a footnote is one the app's count does not know: the note of
    // the first mention is the second of the document, not the first.
    const sheet = 'Davor./* ein Kommentar */ Eins @kant[S. 5]. Zwei @arendt. Drei @kant[S. 7].'
    for (const template of ['monographie', 'tufte']) {
      const { diagnostics, evaluate } = await exported(
        sheet,
        { ...defaultProfile('chicago-notes'), template, comments: 'footnote' },
        ANM_STYLE,
      )
      expect(diagnostics, template).toEqual([])
      expect(
        await evaluate('query(<ezetta-fn-1>).map(note => counter(footnote).at(note.location()))'),
        template,
      ).toEqual([[2]])
      if (dir) await rm(dir, { recursive: true, force: true })
    }
  })

  it(
    'count on in an export of some sheets: the footnotes of the sheets left out, the style’s too',
    { timeout: 60_000 },
    async () => {
      // The sheet that is left out has a footnote the style makes and one the writer wrote.
      const before = 'Eins @kant[S. 5]. Zwei.#footnote[Nur Worte.]'
      for (const template of ['monographie', 'tufte']) {
        const { diagnostics, evaluate } = await exported(
          before,
          { ...defaultProfile('chicago-notes'), template },
          ANM_STYLE,
          {
            sheets: { 'zwei.typ': 'Drei @kant[S. 9].' },
            selection: { sheets: ['zwei.typ'], titelei: false },
          },
        )
        expect(diagnostics, template).toEqual([])
        // The one footnote that is printed is the third of the document.
        expect(
          await evaluate('query(footnote).map(note => counter(footnote).at(note.location()))'),
          template,
        ).toEqual([[3]])
        if (dir) await rm(dir, { recursive: true, force: true })
      }
    },
  )

  it('are formatted by the app for a style of the project’s own', { timeout: 60_000 }, async () => {
    dir = await mkdtemp(join(tmpdir(), 'ez-style-'))
    const root = join(dir, 'Arbeit')
    await mkdir(join(root, 'content'), { recursive: true })
    const fs = createRootedFs(root, () => Promise.resolve())
    const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
    if (!created.ok) throw new Error('no project')
    await writeFile(join(root, 'content', 'belege.typ'), SHEET)
    await writeFile(join(root, 'library.bib'), BIB)
    // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
    if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
    const opened = await ProjectSession.open(fs)
    if (!opened.ok) throw new Error('not opened')
    const exporter = createExporter({
      host: { session: () => opened.value, root } as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler: spawnCompiler(binary),
      evaluate: spawnEvaluator(binary),
      available: () => Promise.resolve(installed),
      pickSavePath: () => Promise.resolve(null),
      pickStyleFile: () =>
        Promise.resolve(resolve('templates/csl/universitat-freiburg-geschichte.csl')),
      log: () => undefined,
    })
    const style = await exporter.addStyle('Stil', 'CSL')
    expect(style).toEqual({
      id: 'styles/universitat-freiburg-geschichte.csl',
      label: 'Albert-Ludwigs-Universität Freiburg - Geschichte (Deutsch)',
    })
    expect((await exporter.info()).styles.at(-1)).toEqual(style)
    const done = await exporter.preview({
      ...defaultProfile(style!.id),
      template: 'monographie',
    })
    expect(done).toMatchObject({ ok: true, diagnostics: [] })
    const run = await spawnEvaluator(binary)(root, '(query(footnote).len(), query(cite).len())', {
      fontPaths: [join(TEMPLATES, 'fonts')],
    })
    expect(JSON.parse(run.stdout)).toEqual([NOTES, 0])
  })

  it(
    'stand in a Typst project as they are written, and are the compiler’s again without their data',
    { timeout: 90_000 },
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'ez-folder-'))
      const root = join(dir, 'Arbeit')
      await mkdir(join(root, 'content'), { recursive: true })
      const fs = createRootedFs(root, () => Promise.resolve())
      const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
      if (!created.ok) throw new Error('no project')
      await writeFile(join(root, 'content', 'belege.typ'), SHEET)
      await writeFile(join(root, 'library.bib'), BIB)
      // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
      if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
      const opened = await ProjectSession.open(fs)
      if (!opened.ok) throw new Error('not opened')
      const style = csl('universitat-freiburg-geschichte.csl')
      const built = await opened.value.typstProject(
        {
          marks: 'hide',
          comments: 'remove',
          citationStyle: 'styles/freiburg.csl',
          citeproc: { style, locales },
          ownStyle: style,
        },
        readFileSync(join(TEMPLATES, 'defaults.typ'), 'utf8'),
      )
      if (!built.ok) throw new Error('not built')
      const folder = join(dir, 'typst')
      for (const file of built.value.files) {
        await mkdir(dirname(join(folder, file.path)), { recursive: true })
        await writeFile(join(folder, file.path), file.content)
      }
      await writeFile(
        join(folder, 'main.typ'),
        '#import "ezetta/project.typ": meta, body, defaults\n#show: defaults\n#body\n#meta.bibliography\n',
      )
      // The sheet has its citations as they were written, each in a box the rules replace.
      const sheet = readFileSync(join(folder, 'ezetta/content/belege.typ'), 'utf8')
      expect(sheet).toContain('#box[#metadata(0)@kant[S. 5]]<ezetta-cited>')
      expect(sheet).toContain(
        '#box[#metadata(1)#[vgl. @weber[S. 590]; anders @arendt[S. 2]]]<ezetta-cited>',
      )
      const count = async (): Promise<number[]> => {
        const run = await spawnEvaluator(binary)(
          folder,
          '(query(footnote).len(), query(cite).len(), query(bibliography).len(), query(heading).len())',
          { main: 'main.typ' },
        )
        expect(run.code).toBe(0)
        return JSON.parse(run.stdout) as number[]
      }
      // With the data: the app's citations, a list of works with its heading, nothing of the compiler's.
      expect(await count()).toEqual([NOTES, 0, 0, 2])
      // Without: the same folder, cited by the compiler with the style's file.
      const project = join(folder, 'ezetta/project.typ')
      await writeFile(
        project,
        readFileSync(project, 'utf8').replace('json("citations.json")', 'none'),
      )
      const [, cites, lists] = await count()
      expect(cites).toBeGreaterThan(0)
      expect(lists).toBe(1)
    },
  )
})
