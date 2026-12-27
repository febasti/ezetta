import { describe, expect, it } from 'vitest'
import type { TextChange } from '../typst/edit'
import { parseTypst } from '../typst/parser'
import { quoteMarks } from '../typst/quotes'
import { litWords, pasteQuotation, quotationText, runLength, shownText, wholeWords } from './quote'
import type { Quotation } from './quote'
import { readExcerpt, shownRuns } from './read'
import { firstUses, readSheet, usesIn } from './used'

const passage = (inner: string, place = 'S. 190') =>
  `#quote(block: true, attribution: [@simmel1903[${place}]])[${inner}]`
const passagesOf = (...sources: string[]) => {
  const doc = `/*#excerpt simmel1903*/\n\n${sources.join('\n\n')}\n`
  return readExcerpt(parseTypst(doc), doc).passages
}
const only = (inner: string) => passagesOf(passage(inner))[0]!
const apply = (doc: string, changes: readonly TextChange[]): string =>
  [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), doc)

describe('the words that are quoted', () => {
  it('are the marked ones', () => {
    expect(
      litWords(
        only(
          '/*#around*/Davor. /*#end*/Ein Satz, /*#marked blue AAAA1111*/die Minute/*#end*/, endet.',
        ),
      ),
    ).toBe('die Minute')
  })

  it('leave out what stands between two marks, but not a comma or a space', () => {
    const two = (between: string) =>
      litWords(
        only(`/*#marked blue AAAA1111*/eins/*#end*/${between}/*#marked red BBBB2222*/zwei/*#end*/`),
      )
    expect(two(' und dann ')).toBe('eins […] zwei')
    expect(two(', ')).toBe('eins, zwei')
    expect(two(' ')).toBe('eins zwei')
    expect(two(' /*#around*/Ein Satz. /*#end*/')).toBe('eins […] zwei')
  })

  it('are those typed off a picture, or none', () => {
    const picture = '/*#marked blue AAAA1111*/#image("/assets/a.png")/*#end*/'
    expect(litWords(only(picture))).toBe('')
    expect(litWords(only(`${picture}\n\n/*#marked blue AAAA1111*/Abgetippt/*#end*/`))).toBe(
      'Abgetippt',
    )
  })

  it('are whole words where they are selected', () => {
    const text = "Der Typus des Groß-Städters […] ist's nicht."
    const cut = (from: string, to: string) => {
      const found = wholeWords(text, text.indexOf(from), text.indexOf(to) + to.length)
      return found && text.slice(found.from, found.to)
    }
    expect(cut('ypus', 'de')).toBe('Typus des')
    expect(cut(' des', 'des ')).toBe('des')
    expect(cut('täd', 'täd')).toBe('Groß-Städters')
    expect(cut('täd', 'nicht')).toBe("Groß-Städters […] ist's nicht")
    expect(cut(' ', ' ')).toBeNull()
  })

  it('are counted as they are shown', () => {
    const one = only(
      '/*#marked blue AAAA1111*/eins/*#end*/ und /*#marked red BBBB2222*/zwei/*#end*/ Ende.',
    )
    for (const context of ['marks', 'sentence'] as const) {
      const runs = shownRuns(one, context)
      expect(runs.reduce((sum, run) => sum + runLength(run), 0)).toBe(shownText(runs).length)
    }
    expect(shownText(shownRuns(one, 'marks'))).toBe('eins […] zwei')
  })
})

describe('a copied quotation', () => {
  const quotation: Quotation = {
    words: 'die "Minute" zählt',
    work: 'simmel1903',
    place: 'S. 190',
    picture: null,
  }
  const paste = (doc: string, selected = '', inline = false, what = quotation): string => {
    const at = doc.indexOf('|')
    const text = doc.replace('|', '')
    const input = { doc: text, tree: parseTypst(text), from: at, to: at + selected.length }
    return apply(text, pasteQuotation(input, what, inline).changes)
  }

  it('is plain text elsewhere, with the marks of the project', () => {
    const say = (words: string) =>
      quotationText(
        { ...quotation, words },
        { cited: 'Simmel 1903, S. 190', marks: quoteMarks('de') },
      )
    expect(say('die Minute')).toBe('„die Minute“ (Simmel 1903, S. 190)')
    expect(say('die "Minute"\n\nzählt')).toBe('„die ‚Minute‘ zählt“ (Simmel 1903, S. 190)')
    expect(say('')).toBe('(Simmel 1903, S. 190)')
  })

  it('is a quotation with its citation in the text', () => {
    const written = `"die 'Minute' zählt" @simmel1903[S. 190]`
    expect(paste('Er sagt|.')).toBe(`Er sagt ${written}.`)
    expect(paste('Er sagt |alt und mehr', 'alt')).toBe(`Er sagt ${written} und mehr`)
    expect(paste('In Code `a|b`')).toBe('In Code `ab`')
  })

  it('is a figure where it is a picture, and only the citation in a note', () => {
    const picture = { ...quotation, words: '', picture: 'assets/a.png' }
    expect(paste('Text|', '', false, picture)).toMatch(
      /^Text\n\n#figure\(\n {2}image\("assets\/a\.png".*caption: \[ ?@simmel1903\[S\. 190\]\]/s,
    )
    expect(paste('Text|', '', true, picture)).toBe('Text @simmel1903[S. 190]')
  })
})

describe('the passages that are used', () => {
  const first = passage(
    '/*#marked blue AAAA1111*/ohne die genaueste Pünktlichkeit in Versprechungen/*#end*/ bricht alles zusammen.',
  )
  const second = passage(
    '/*#around*/Ohne die genaueste Pünktlichkeit bricht alles zusammen. /*#end*/' +
      '/*#marked red BBBB2222*/Wenn alle Uhren falsch gingen/*#end*/, wäre es aus.',
  )
  const third = passage(
    '/*#marked blue CCCC3333*/die Blasiertheit/*#end*/ der Städter',
    'S. 193–194',
  )
  const picture = passage(
    '/*#marked blue DDDD4444*/#image("/assets/simmel-195-DDDD4444.png")/*#end*/',
    'S. 195',
  )
  const passages = passagesOf(first, second, third, picture)
  const uses = (sheet: string) =>
    usesIn(readSheet(sheet), passages)
      .map((one) => (one ? (one.words ? 'words' : 'page') : '-'))
      .join(' ')

  it('are those whose words are quoted, and not their neighbours on the page', () => {
    expect(uses('Er sagt "die genaueste Pünktlichkeit" @simmel1903[S. 190].')).toBe('words - - -')
    expect(
      uses(
        '#quote(block: true, attribution: [@simmel1903[S. 190]])[Wenn alle Uhren falsch gingen]',
      ),
    ).toBe('- words - -')
    expect(uses('Er nennt es "Blasiertheit" @simmel1903[S. 193].')).toBe('- - words -')
    expect(uses('Er sagt "[W]enn alle \\[…\\] falsch gingen"#footnote[@simmel1903[S. 190].]')).toBe(
      '- words - -',
    )
  })

  it('are all on a page that is cited without a quotation', () => {
    expect(uses('Davon spricht er @simmel1903[S. 190].')).toBe('page page - -')
    expect(uses('Im "modernen" Leben ist das so, wie er zeigt @simmel1903[S. 194].')).toBe(
      '- - page -',
    )
    expect(uses('Davon spricht er @simmel1903.')).toBe('- - - -')
    expect(uses('Davon spricht er @weber1904[S. 190].')).toBe('- - - -')
  })

  it('leave the page alone where something else on it is quoted', () => {
    expect(uses('Er sagt "etwas ganz anderes" @simmel1903[S. 190].')).toBe('- - - -')
  })

  it('are known by six words in a row in a sheet that cites the work', () => {
    const words = 'Ohne die genaueste Pünktlichkeit in Versprechungen geht es nicht.'
    expect(uses(`${words} @simmel1903`)).toBe('words - - -')
    expect(uses(words)).toBe('- - - -')
  })

  it('are pictures that are named', () => {
    expect(uses('#figure(image("/assets/simmel-195-DDDD4444.png"), caption: [@simmel1903])')).toBe(
      '- - - words',
    )
    expect(uses('#image("assets/simmel-195-DDDD4444.png") @simmel1903')).toBe('- - - words')
  })

  it('are shown at the first sheet that has the words', () => {
    const [page, words] = [
      'Er @simmel1903[S. 190].',
      'So "die genaueste Pünktlichkeit" @simmel1903[S. 190].',
    ]
    const found = firstUses(
      [page, words].map((doc, i) => ({ sheet: i, uses: usesIn(readSheet(doc), passages) })),
      passages.length,
    )
    expect(found.map((one) => one && [one.sheet, one.words])).toEqual([
      [1, true],
      [0, false],
      null,
      null,
    ])
  })
})
