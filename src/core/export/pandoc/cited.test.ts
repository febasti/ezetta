import { describe, expect, it } from 'vitest'
import type { FormattedCite } from '../../cite/format'
import { para, str } from './ast'
import type { Block, Inline } from './ast'
import { citeInlines, noteNumbers, numberNotes, runInlines, worksBlock } from './cited'

const cite = (more: Partial<FormattedCite>): FormattedCite => ({
  lead: [],
  runs: [],
  note: false,
  unit: 0,
  work: null,
  ...more,
})

describe('runInlines', () => {
  it('keeps the spaces at the edges of a piece, and sets each look around its words', () => {
    expect(
      runInlines(
        [{ t: 'Kant, ' }, { t: 'Kritik der Vernunft', i: true }, { t: ' (S. 5)', b: true }],
        noteNumbers(),
      ),
    ).toEqual([
      str('Kant,'),
      { t: 'Space' },
      {
        t: 'Emph',
        c: [str('Kritik'), { t: 'Space' }, str('der'), { t: 'Space' }, str('Vernunft')],
      },
      // A space that does not break stays in its word.
      { t: 'Strong', c: [{ t: 'Space' }, str('(S. 5)')] },
    ])
  })

  it('makes an address a link', () => {
    expect(runInlines([{ t: '10.1/x', url: 'https://doi.org/10.1/x' }], noteNumbers())).toEqual([
      { t: 'Link', c: [['', [], []], [str('10.1/x')], ['https://doi.org/10.1/x', '']] },
    ])
  })
})

describe('citeInlines', () => {
  it('leads to the work in the list, but holds no link in a link', () => {
    const linked = citeInlines(
      cite({ runs: [{ t: '(Kant 1998)' }], work: 'kant' }),
      ['kant'],
      noteNumbers(),
    )
    expect(linked).toHaveLength(1)
    const [first] = linked
    expect(first?.t === 'Cite' && first.c[0].map((work) => work.citationId)).toEqual(['kant'])
    expect(first?.t === 'Cite' && first.c[1]).toEqual([
      {
        t: 'Link',
        c: [
          ['', [], []],
          [str('(Kant'), { t: 'Space' }, str('1998)')],
          ['#ref-kant', ''],
        ],
      },
    ])
    const withAddress = citeInlines(
      cite({ runs: [{ t: 'Kant. ' }, { t: 'x.org', url: 'https://x.org' }], work: 'kant' }),
      ['kant'],
      noteNumbers(),
    )
    const shown = withAddress[0]?.t === 'Cite' ? withAddress[0].c[1] : []
    expect(shown.map((inline) => inline.t)).toEqual(['Str', 'Space', 'Link'])
  })

  it('is nothing for a citation without text', () => {
    expect(citeInlines(cite({}), ['kant'], noteNumbers())).toEqual([])
  })

  it('sets the name before the footnote a style makes', () => {
    const notes = noteNumbers()
    const made = citeInlines(
      cite({ lead: [{ t: 'Kant' }], runs: [{ t: 'Kritik.' }], note: true, unit: 3 }),
      ['kant'],
      notes,
    )
    const shown = made[0]?.t === 'Cite' ? made[0].c[1] : []
    expect(shown.map((inline) => inline.t)).toEqual(['Str', 'Note'])
    expect(notes.units.get(shown[1]!)).toBe(3)
  })
})

describe('worksBlock', () => {
  it('says whether the entries hang, and sets what a style sets apart in spans', () => {
    const block = worksBlock(
      {
        hanging: false,
        numbered: true,
        entries: [
          {
            key: 'kant',
            runs: [
              { t: '[1]', part: 'left' },
              { t: 'I. Kant, ' },
              { t: 'Kritik', i: true },
              { t: 'Mit einer Anmerkung.', part: 'block' },
            ],
          },
        ],
      },
      noteNumbers(),
    )
    expect(block).toEqual({
      t: 'Div',
      c: [
        ['refs', ['references', 'csl-bib-body'], []],
        [
          {
            t: 'Div',
            c: [
              ['ref-kant', ['csl-entry'], []],
              [
                para([
                  {
                    t: 'Span',
                    c: [
                      ['', ['csl-left-margin'], []],
                      [str('[1]'), { t: 'Space' }],
                    ],
                  },
                  {
                    t: 'Span',
                    c: [
                      ['', ['csl-right-inline'], []],
                      [
                        str('I.'),
                        { t: 'Space' },
                        str('Kant,'),
                        { t: 'Space' },
                        { t: 'Emph', c: [str('Kritik')] },
                      ],
                    ],
                  },
                  {
                    t: 'Span',
                    c: [
                      ['', ['csl-block'], []],
                      [str('Mit'), { t: 'Space' }, str('einer'), { t: 'Space' }, str('Anmerkung.')],
                    ],
                  },
                ]),
              ],
            ],
          },
        ],
      ],
    })
  })
})

describe('numberNotes', () => {
  const note = (text: string): Inline => ({ t: 'Note', c: [para([str(text)])] })
  const chapter = (title: string): Block => ({ t: 'Header', c: [1, ['', [], []], [str(title)]] })

  it('writes the number the document gives a footnote, through it or by chapter', () => {
    const build = () => {
      const notes = noteNumbers()
      const [plain, first, other] = [note('ohne'), note('erste'), note('andere')]
      notes.units.set(first, 7)
      notes.units.set(other, 9)
      const refs = [str('7'), str('9'), str('12')]
      notes.refs.set(refs[0]!, 7)
      notes.refs.set(refs[1]!, 9)
      // A footnote that is not in the document keeps the app's number.
      notes.refs.set(refs[2]!, 12)
      const blocks: Block[] = [
        chapter('Eins'),
        para([plain, first]),
        chapter('Zwei'),
        para([other, ...refs]),
      ]
      return { blocks, notes, refs }
    }
    const whole = build()
    numberNotes(whole.blocks, whole.notes, 'never')
    expect(whole.refs.map((ref) => ref.t === 'Str' && ref.c)).toEqual(['2', '3', '12'])
    const byChapter = build()
    numberNotes(byChapter.blocks, byChapter.notes, 'chapter')
    expect(byChapter.refs.map((ref) => ref.t === 'Str' && ref.c)).toEqual(['2', '1', '12'])
  })
})
