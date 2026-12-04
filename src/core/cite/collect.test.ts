import { describe, expect, it } from 'vitest'
import { collectCitations } from './collect'

const KEYS = new Set(['kant', 'arendt', 'weber', 'bibel'])

describe('collectCitations', () => {
  const works = (key: string): boolean => KEYS.has(key)

  it('finds what prints together, in the text, in notes and in arguments', () => {
    const sheet =
      'Eins @kant[S. 5] @arendt. Zwei.#footnote[Vgl. @kant[S. 6]; anders @weber.] ' +
      '#quote(block: true, attribution: [@arendt[S. 2]])[Zitat.] #cite(<kant>, form: "prose") @fig-a'
    const { clusters, notes } = collectCitations(sheet, works)
    expect(notes).toHaveLength(1)
    expect(
      clusters.map((c) => [c.works.map((w) => w.key).join('+'), c.note, c.led, c.form]),
    ).toEqual([
      ['kant+arendt', null, false, null],
      ['kant', 0, true, null],
      ['weber', 0, true, null],
      ['arendt', null, false, null],
      ['kant', null, false, 'prose'],
    ])
    expect(sheet.slice(clusters[0]!.from, clusters[0]!.to)).toBe('@kant[S. 5] @arendt')
  })

  it('reads the words before a citation from the content block around it', () => {
    const sheet =
      'Text #[vgl. @weber[S. 590]; anders @arendt[S. 2]] weiter #[kein Beleg] und #[siehe @kant].'
    const { clusters } = collectCitations(sheet, works)
    expect(clusters).toHaveLength(2)
    expect(clusters[0]!.works).toEqual([
      { key: 'weber', supplement: 'S. 590', prefix: 'vgl. ' },
      { key: 'arendt', supplement: 'S. 2', prefix: 'anders ' },
    ])
    expect(sheet.slice(clusters[0]!.from, clusters[0]!.to)).toBe(
      '#[vgl. @weber[S. 590]; anders @arendt[S. 2]]',
    )
    expect(clusters[1]!.works[0]).toEqual({ key: 'kant', supplement: null, prefix: 'siehe ' })
  })

  it('knows where a sentence begins in a note', () => {
    const { clusters } = collectCitations(
      'A.#footnote[@kant[S. 1]. Dazu auch @arendt. @weber ist anders.]',
      works,
    )
    expect(clusters.map((c) => c.led)).toEqual([false, true, false])
  })

  it('finds the citations and footnotes in the cells of a table, also of a table in a figure', () => {
    const sheet = [
      '#figure(table(columns: 2, table.header[A][nach @kant],',
      '  [bloß @arendt[S. 3]], table.cell(colspan: 2)[und #cite(<weber>, form: "prose")],',
      '  [mit Fußnote#footnote[Siehe @bibel.]], [#[vgl. @kant[S. 9]]]), caption: [Nach @arendt]) <tbl-a>',
      '',
      '#table(columns: 1, [ohne Abbildung @weber])',
    ].join('\n')
    const { clusters, notes } = collectCitations(sheet, works)
    expect(
      clusters.map((c) => [sheet.slice(c.from, c.to), c.note, c.works[0]!.prefix, c.form]),
    ).toEqual([
      ['@kant', null, '', null],
      ['@arendt[S. 3]', null, '', null],
      ['#cite(<weber>, form: "prose")', null, '', 'prose'],
      ['@bibel', 0, '', null],
      ['#[vgl. @kant[S. 9]]', null, 'vgl. ', null],
      ['@arendt', null, '', null],
      ['@weber', null, '', null],
    ])
    expect(notes.map((note) => sheet.slice(note.from, note.to))).toEqual([
      '#footnote[Siehe @bibel.]',
    ])
  })

  it('takes a quote’s source written as the work’s label alone for a citation', () => {
    const sheet = '#quote(block: true, attribution: <kant>)[Zitat.] und @arendt'
    const { clusters } = collectCitations(sheet, works)
    expect(clusters.map((c) => [sheet.slice(c.from, c.to), c.label ?? false])).toEqual([
      ['<kant>', true],
      ['@arendt', false],
    ])
  })
})
