import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import { MAX_UNIT, proofUnits } from './extract'
import type { ProofUnit, StandIns } from './extract'

const STAND: StandIns = {
  citation: (keys) => keys.join('; '),
  reference: (ref) => `<${ref.label}>`,
}
const units = (doc: string): ProofUnit[] => proofUnits(parseTypst(doc), doc, STAND)
/** What the checker would read, with each stand-in in place of its markup. */
const read = (unit: ProofUnit): string =>
  unit.annotation.map((p) => ('text' in p ? p.text : (p.interpretAs ?? ''))).join('')
/** The source back from the runs: they must cover the unit exactly. */
const source = (unit: ProofUnit): string =>
  unit.annotation.map((p) => ('text' in p ? p.text : p.markup)).join('')

describe('proofUnits: long paragraphs', () => {
  const sentence = 'Dies ist ein Satz, der nicht ganz kurz ist, aber auch nicht lang. '
  it('cuts a long paragraph at the ends of sentences, covering the source exactly', () => {
    const doc = `${sentence.repeat(100)}\n`
    const found = units(doc)
    expect(found.length).toBeGreaterThan(3)
    for (const unit of found) {
      expect(unit.to - unit.from).toBeLessThanOrEqual(MAX_UNIT)
      expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
      expect(read(unit).endsWith('.')).toBe(true)
    }
    expect(found.map(read).join(' ')).toBe(doc.trim())
  })

  it('cuts a sentence that is itself too long at a space, and never inside a citation', () => {
    const doc = `${'wort '.repeat(200)}@smith2020[S. 4] ${'wort '.repeat(200)}ende.\n`
    const found = units(doc)
    expect(found.length).toBeGreaterThan(1)
    for (const unit of found) expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
    expect(
      found.some((u) =>
        u.annotation.some((p) => 'markup' in p && p.markup.startsWith('@smith2020')),
      ),
    ).toBe(true)
  })

  it('leaves a paragraph of ordinary length whole', () => {
    expect(units(`${sentence.repeat(5)}\n`)).toHaveLength(1)
  })
})

describe('proofUnits', () => {
  it('cuts the text into paragraphs, and the runs give the source back exactly', () => {
    const doc = 'Erster Absatz mit *Betonung*.\n\nZweiter Absatz.\n'
    const found = units(doc)
    expect(found.map(read)).toEqual(['Erster Absatz mit Betonung.', 'Zweiter Absatz.'])
    for (const unit of found) expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
  })

  it('treats the marks of emphasis and headings as markup', () => {
    const doc = '== Titel\nText mit _Kursiv_ und *Fett*.\n'
    const [heading, text] = units(doc)
    expect(heading!.annotation[0]).toEqual({ markup: '==' })
    expect(read(heading!).trim()).toBe('Titel')
    expect(read(text!)).toBe('Text mit Kursiv und Fett.')
  })

  it('makes each list item a unit', () => {
    const doc = '- Eins\n- Zwei\n- Drei\n'
    expect(units(doc).map((u) => read(u).trim())).toEqual(['Eins', 'Zwei', 'Drei'])
  })

  it('stands in for citations and references, and skips comments and labels', () => {
    const doc = 'Wie @smith2020 @jones2019[S. 4] zeigen (siehe @fig-a), ist es gut. // Notiz\n'
    const [unit] = units(doc)
    expect(read(unit!)).toBe('Wie smith2020; jones2019 zeigen (siehe <fig-a>), ist es gut. ')
    expect(unit!.annotation).toContainEqual({
      markup: '@smith2020 @jones2019[S. 4]',
      interpretAs: 'smith2020; jones2019',
    })
    expect(source(unit!)).toBe(doc.slice(unit!.from, unit!.to))
  })

  it('takes a citation with words before it, in its block, for one citation', () => {
    const doc = 'Das zeigt sich #[vgl. @smith2020[S. 4]; anders @jones2019] deutlich.\n'
    const [unit] = units(doc)
    expect(read(unit!)).toBe('Das zeigt sich smith2020; jones2019 deutlich.')
    expect(source(unit!)).toBe(doc.slice(unit!.from, unit!.to))
  })

  it('stands in for inline formulas, and drops display formulas and code', () => {
    const doc = 'Die Größe $x^2$ wächst.\n\n$ E = m c^2 $\n\n#let a = 1\nUnd `code` bleibt.\n'
    const found = units(doc)
    expect(found.map((u) => read(u).trim())).toEqual(['Die Größe x wächst.', 'Und Code bleibt.'])
  })

  it('stands in for links and keeps the text of a link', () => {
    const doc = 'Siehe https://example.org und #link("https://a.org")[diese Seite].\n'
    expect(read(units(doc)[0]!)).toBe('Siehe Link und diese Seite.')
  })

  it('skips a block quote that has a translation, and checks the translation', () => {
    const doc =
      'Davor.\n\n#quote(block: true, attribution: [@platon])[Cogito ergo sum.]\n\n#quote(block: true)[Ich denke.] <translation>\n'
    const read_ = units(doc).map(read).join(' | ')
    expect(read_).not.toContain('Cogito')
    expect(read_).toContain('Ich denke.')
    expect(read_).toContain('Davor.')
    // Without the translation the quote is checked as text in the project's language.
    expect(units(doc.replace(' <translation>', '')).map(read).join(' ')).toContain('Cogito')
  })

  it('reads an escaped character as the character', () => {
    expect(read(units('Kosten: 5\\$ und 3\\#\n')[0]!)).toBe('Kosten: 5$ und 3#')
  })

  it('makes the text of a footnote a unit of its own, and the marker stands for nothing', () => {
    const doc = 'Der Satz.#footnote[Eine Notiz mit @smith2020.] Weiter im Satz.\n'
    const found = units(doc)
    const main = found.find((u) => !u.footnote)!
    const note = found.find((u) => u.footnote)!
    expect(read(main)).toBe('Der Satz. Weiter im Satz.')
    expect(read(note)).toBe('Eine Notiz mit smith2020.')
    expect(source(note)).toBe(doc.slice(note.from, note.to))
    expect(doc.slice(note.from, note.to)).toBe('Eine Notiz mit @smith2020.')
    expect(source(main)).toBe(doc.slice(main.from, main.to))
  })

  it('keeps the paragraphs of a block quote apart and skips the wrapper', () => {
    const doc = '#quote(block: true)[Erste Zeile.\n\nZweite Zeile.]\n'
    expect(units(doc).map(read)).toEqual(['Erste Zeile.', 'Zweite Zeile.'])
  })

  it('does not cut inside a comment that has a blank line, nor read what a figure is called', () => {
    const doc =
      'Vorher /* a\n\nb */ nachher.\n\n#figure(image("bild.png", alt: "Nicht prüfen")) <fig-a>\n'
    const found = units(doc)
    expect(found.map(read)).toEqual(['Vorher  nachher.'])
  })

  it('reads the caption of a figure and of a listing, each as a unit of its own', () => {
    const doc = [
      'Ein Satz davor.',
      '',
      '#figure(',
      '  image("assets/bild.png", width: 60%),',
      '  caption: [Die _Verteilung_ nach @smith2020],',
      ') <fig-a>',
      '',
      '#figure(caption: [Der Mittelwert einer Liste])[',
      '```python',
      'def mean(xs): pass',
      '```',
      '] <lst-a>',
      '',
      '#figure(image("leer.png"), caption: []) <fig-b>',
      '',
    ].join('\n')
    const found = units(doc)
    for (const unit of found) expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
    expect(found.map((unit) => [read(unit), unit.fragment])).toEqual([
      ['Ein Satz davor.', false],
      ['Die Verteilung nach smith2020', true],
      ['Der Mittelwert einer Liste', true],
    ])
  })

  it('reads the captions in a grid of figures, and the caption of the whole', () => {
    const doc = [
      '#figure(caption: [Zwei _Ansichten_ des Ortes])[#grid(',
      '  columns: 2,',
      '  [#figure(image("assets/a.png"), caption: [Von vorn]) <fig-a>],',
      '  [#figure(image("assets/b.png"), caption: []) <fig-b>],',
      '  [#image("assets/c.png")],',
      ')] <fig-ab>',
      '',
      'Ein Satz danach.',
    ].join('\n')
    const found = units(doc)
    for (const unit of found) expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
    expect(found.map((unit) => [read(unit), unit.fragment])).toEqual([
      ['Zwei Ansichten des Ortes', true],
      ['Von vorn', true],
      ['Ein Satz danach.', false],
    ])
  })

  it('gives no unit to a text that has no prose', () => {
    expect(units('\n\n#pagebreak()\n\n// nur Kommentar\n')).toEqual([])
  })

  it('never lets a unit break the offsets, whatever the markup', () => {
    const doc = '= A <sec-a>\n\nText #strong[fett #footnote[N]] *x*\n\n- a $b$ @c\n'
    for (const unit of units(doc)) expect(source(unit)).toBe(doc.slice(unit.from, unit.to))
  })
})

describe('proofUnits: tables', () => {
  const TABLE = `Davor ein Satz.

#figure(
  table(
    columns: 3,
    table.header[Gruppe][n][Anteil],
    table.header(level: 2, table.cell(colspan: 3)[Erste _Hälfte_]),
    [Die Kontrolle @smith2020], [12], [40 %],
    [Siehe @fig-a und $x^2$], [18], [mit \`mean\`],
    table.footer[Summe][30][],
  ),
  caption: [Teilnehmende nach Gruppe],
) <tbl-a>

Danach ein Satz.
`

  it('reads every cell with a word and the caption, each as a unit of its own', () => {
    const found = units(TABLE)
    for (const unit of found) expect(source(unit)).toBe(TABLE.slice(unit.from, unit.to))
    expect(found.map(read)).toEqual([
      'Davor ein Satz.',
      'Gruppe',
      'Anteil',
      'Erste Hälfte',
      'Die Kontrolle smith2020',
      'Siehe <fig-a> und x',
      'mit Code',
      'Summe',
      'Teilnehmende nach Gruppe',
      'Danach ein Satz.',
    ])
  })

  it('marks the units of a table as fragments, and leaves numbers and single letters alone', () => {
    const found = units(TABLE)
    expect(found.filter((unit) => unit.fragment).map(read)).toEqual([
      'Gruppe',
      'Anteil',
      'Erste Hälfte',
      'Die Kontrolle smith2020',
      'Siehe <fig-a> und x',
      'mit Code',
      'Summe',
      'Teilnehmende nach Gruppe',
    ])
    expect(found.some((unit) => ['n', '12', '40 %', '18', '30'].includes(read(unit)))).toBe(false)
    expect(found.every((unit) => !unit.footnote)).toBe(true)
  })

  it('reads a note in a cell as a note, and a table the grid cannot hold not at all', () => {
    const doc = '#table(columns: 1, [Ein Wert#footnote[Eine Anmerkung dazu.]])\n'
    const found = units(doc)
    expect(found.map((unit) => [read(unit), unit.footnote, unit.fragment])).toEqual([
      ['Ein Wert', false, true],
      ['Eine Anmerkung dazu.', true, false],
    ])
    expect(
      units('#table(columns: 2, ..range(4).map(str))\n\n#table(columns: 1, [a], table.vline())\n'),
    ).toEqual([])
  })
})
