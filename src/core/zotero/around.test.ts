import { describe, expect, it } from 'vitest'
import { pagesFor, passagesAround } from './around'
import type { MarkPlace, PageRun, Passage, ReadPage } from './around'

/** A page of 400 by 600, its letters 5 wide and 10 high; a line that begins with ">" is indented. */
function page(
  index: number,
  lines: readonly (string | { text: string; y: number; height?: number; x?: number })[],
): ReadPage {
  let y = 80
  const runs = lines.map((line): PageRun => {
    const given = typeof line === 'string' ? { text: line, y: (y += 14) } : line
    y = given.y
    const indented = given.text.startsWith('>')
    const text = indented ? given.text.slice(1) : given.text
    const { x = 50, height = 10 } = given as { x?: number; height?: number }
    return { text, x: indented ? x + 15 : x, y, width: text.length * 5, height, ends: true }
  })
  return { index, frame: { width: 400, height: 600, matrix: [1, 0, 0, -1, 0, 600] }, runs }
}
const mark = (text: string, more: Partial<MarkPlace> = {}): MarkPlace => ({
  key: text.slice(0, 8),
  page: 1,
  text,
  runsOn: false,
  start: null,
  ...more,
})
/** The sentences a mark is in. */
const sentence = ({ text, sentences, marks }: Passage, at = 0): string => {
  const { from, to } = marks[at]!
  const own = sentences.filter((one) => one.from < to && one.to > from)
  return text.slice(own[0]!.from, own.at(-1)!.to)
}
const marked = ({ text, marks }: Passage): string[] =>
  marks.map(({ from, to }) => text.slice(from, to))

const TEXT = page(1, [
  '>Der erste Absatz steht hier und geht über die Zeile hin',
  'bis zu seinem Ende auf dieser Zeile, die voll ist im Satz.',
  '>Die psychologische Grundlage ist die Stei-',
  'gerung des Lebens, die aus dem raschen Wechsel der Dinge',
  'hervorgeht. Der Mensch ist ein Wesen des Unterschieds, so',
  'heißt es an dieser Stelle des Textes, wie auch an anderen.',
  '>Ein dritter Absatz beginnt und endet auf der dritten Zeile',
  'von unten, damit der zweite sein Ende hat, wie es sein soll.',
])

describe('the text around a mark', () => {
  it('is its paragraph, with divided words put together and the mark in it', () => {
    const [passage] = passagesAround([TEXT], [mark('die Stei-\ngerung des Lebens')])
    expect(passage).toMatchObject({ whole: true })
    expect(passage!.text).toMatch(/^Die psychologische Grundlage .* wie auch an anderen\.$/)
    expect(marked(passage!)).toEqual(['die Steigerung des Lebens'])
    expect(sentence(passage!)).toMatch(/^Die psychologische .* hervorgeht\.$/)
  })

  it('is one passage for all marks of a paragraph', () => {
    const got = passagesAround([TEXT], [mark('Der Mensch ist ein Wesen'), mark('des Lebens')])
    expect(got.map(marked)).toEqual([['des Lebens', 'Der Mensch ist ein Wesen']])
  })

  it('takes the point and the quotation marks of the mark with it', () => {
    const own = page(1, ['Er schrieb „Die Uhr geht vor.“ Dann ging er.'])
    expect(marked(passagesAround([own], [mark('„Die Uhr geht vor.“')])[0]!)).toEqual([
      '„Die Uhr geht vor.“',
    ])
  })

  it('goes on over the end of a page, past its notes and the head of the next', () => {
    const first = page(1, [
      { text: '12  Die Großstadt', y: 40 },
      '>Der Text der Seite hat mehr Zeilen als die Note am Fuß, damit',
      'seine Buchstaben die Größe der Schrift bestimmen und nicht',
      'die der Note. Dieser Satz aber beginnt auf der einen Seite und',
      { text: '3 Vgl. dazu die Anmerkung an anderer Stelle.', y: 540, height: 8 },
      { text: 'Sie hat noch eine zweite Zeile.', y: 550, height: 8 },
    ])
    const second = page(2, [
      { text: 'Die Großstadt  13', y: 40 },
      'endet auf der anderen. Ein Satz danach.',
    ])
    const [passage] = passagesAround([first, second], [mark('beginnt auf der einen Seite')])
    expect(sentence(passage!)).toBe(
      'Dieser Satz aber beginnt auf der einen Seite und endet auf der anderen.',
    )
  })

  it('goes on past small letters at the foot that belong to a picture', () => {
    const first = page(1, [
      '>Ein Satz davor. Dieser Satz aber beginnt auf der einen Seite und',
      { text: 'Die Uhr am Bahnhof, um 1900', y: 540, height: 8 },
    ])
    const second = page(2, ['endet auf der anderen. Ein Satz danach.'])
    const [passage] = passagesAround([first, second], [mark('beginnt auf der einen Seite')])
    expect(sentence(passage!)).toBe(
      'Dieser Satz aber beginnt auf der einen Seite und endet auf der anderen.',
    )
  })

  it('has no notes in it where they fill most of a page', () => {
    const notes = Array.from({ length: 12 }, (_, n) => ({
      text: `${n + 1} Eine Note mit vielen Wörtern, die am Fuß der Seite steht, ${n}.`,
      y: 400 + 10 * n,
      height: 8,
    }))
    const text = 'Eine Zeile des Textes, die so breit ist wie alle anderen auch,'
    const first = page(1, [
      '>Dieser Satz aber beginnt auf der einen Seite des Buches und',
      ...notes,
    ])
    const second = page(2, ['endet auf der anderen. Danach:', ...Array<string>(24).fill(text)])
    const [passage] = passagesAround([first, second], [mark('beginnt auf der einen Seite')])
    expect(sentence(passage!)).toMatch(/des Buches und endet auf der anderen\.$/)
  })

  it('leaves out a heading in letters of the same size', () => {
    const own = page(1, [
      'Der Absatz davor ist zu Ende, und seine Zeile ist ganz voll.',
      { text: 'Eine Überschrift', y: 126 },
      { text: 'Der Absatz beginnt hier mit einer Zeile von voller Länge, so', y: 147 },
      'dass er zwei hat und dann aufhört.',
      '>Und der nächste beginnt mit einem Einzug, wie es üblich war,',
      'und hat noch eine Zeile, die auch von voller Länge sein soll.',
    ])
    const [passage] = passagesAround([own], [mark('dass er zwei hat')])
    expect(passage!.text).toMatch(/^Der Absatz beginnt .* aufhört\.$/)
  })

  it('is found in a note at the foot of the page too', () => {
    const own = page(1, [
      'Der Text steht oben und hat mehr Wörter als die Note da unten.',
      { text: '3 Vgl. dazu die Note. Sie steht an anderer Stelle.', y: 540, height: 8 },
    ])
    const [passage] = passagesAround([own], [mark('steht an anderer Stelle')])
    expect(sentence(passage!)).toBe('Sie steht an anderer Stelle.')
  })

  it('is found where it goes from the text into a note', () => {
    const own = page(1, [
      'Der Text steht oben und hat mehr Wörter als die Note da unten.',
      { text: '3 Vgl. dazu die Note.', y: 540, height: 8 },
    ])
    expect(passagesAround([own], [mark('als die Note da unten.\n3 Vgl. dazu')])).toHaveLength(1)
  })

  it('takes of two equal places the one that was marked', () => {
    const own = page(1, [
      'Das Wort steht hier zuerst.',
      { text: 'Dann das Wort noch einmal.', y: 400 },
    ])
    const [passage] = passagesAround([own], [mark('das Wort', { start: [70, 203] })])
    expect(sentence(passage!)).toBe('Dann das Wort noch einmal.')
  })

  it('is some sentences on each side where the paragraph has no end', () => {
    const own = page(1, ['Eins. Zwei. Drei. Vier. Fünf. Sechs. Sieben. Acht. Neun.'])
    const [passage] = passagesAround([own], [mark('Fünf')])
    expect(passage).toMatchObject({
      whole: false,
      text: 'Zwei. Drei. Vier. Fünf. Sechs. Sieben. Acht.',
    })
    expect(marked(passage!)).toEqual(['Fünf'])
  })

  it('is the mark alone in a table', () => {
    const row = 'wort '.repeat(70).trim()
    const own = page(1, [`${row} das Gesuchte ${row}`])
    expect(passagesAround([own], [mark('das Gesuchte')])[0]!.text).toBe('das Gesuchte')
  })

  it('is missing for a mark that is not on the page', () => {
    expect(passagesAround([TEXT], [mark('Das steht hier nirgends')])).toEqual([])
    expect(passagesAround([TEXT], [mark('des Lebens', { page: 2 })])).toEqual([])
  })
})

it('needs the page before and the one behind', () => {
  expect(pagesFor({ page: 0, runsOn: false })).toEqual([0, 1])
  expect(pagesFor({ page: 4, runsOn: true })).toEqual([3, 4, 5, 6])
})
