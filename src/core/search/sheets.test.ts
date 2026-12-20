import { describe, expect, it } from 'vitest'
import { findMatches } from './search'
import type { SearchOptions } from './search'
import { excerpt, neighbour, replaceInText, searchSheet } from './sheets'

const opts = (query: string, rest: Partial<SearchOptions> = {}): SearchOptions => ({
  query,
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  ...rest,
})

describe('excerpt', () => {
  const first = (text: string, query: string) =>
    excerpt(text, findMatches(text, opts(query)).matches[0]!)

  it('gives the match with the rest of its line', () => {
    expect(first('Oben.\nDas Haus steht am Hang.\nUnten.', 'Haus')).toEqual({
      from: 10,
      to: 14,
      before: 'Das ',
      match: 'Haus',
      after: ' steht am Hang.',
    })
  })

  it('cuts a long line before and after, from a word where it can', () => {
    const line = `${'eins zwei drei vier fünf sechs sieben acht neun zehn '.repeat(2)}Haus${' und weiter'.repeat(20)}`
    const hit = first(line, 'Haus')
    expect(hit.before.startsWith('…')).toBe(true)
    expect(hit.before.endsWith('zehn ')).toBe(true)
    expect(hit.before.length).toBeLessThan(32)
    expect(hit.before[1]).not.toBe(' ')
    expect(hit.after.endsWith('…')).toBe(true)
    expect(hit.after.length).toBeLessThanOrEqual(91)
  })

  it('never cuts a character in two', () => {
    const line = `${'😀'.repeat(40)}Haus${'😀'.repeat(80)}`
    const hit = first(line, 'Haus')
    // No half of a pair is left at a cut.
    const whole = (text: string): boolean =>
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)
    expect(whole(hit.before)).toBe(true)
    expect(whole(hit.after)).toBe(true)
  })

  it('shows a match over several lines on one', () => {
    const text = 'a\nEnde.\n\nAnfang\nb'
    const [match] = findMatches(text, opts('Ende\\.\\s+Anfang', { regexp: true })).matches
    expect(excerpt(text, match!)).toMatchObject({ before: '', match: 'Ende. Anfang', after: '' })
  })
})

describe('searchSheet', () => {
  it('counts every match and lists the first', () => {
    const found = searchSheet('a.typ', 'x '.repeat(30), opts('x'), 5)!
    expect(found.count).toBe(30)
    expect(found.hits).toHaveLength(5)
    expect(found.truncated).toBe(false)
  })

  it('is null for an empty or invalid query', () => {
    expect(searchSheet('a.typ', 'text', opts(''))).toBeNull()
    expect(searchSheet('a.typ', 'text', opts('(', { regexp: true }))).toBeNull()
  })
})

describe('replaceInText', () => {
  it('replaces every match, also beyond what a list would show', () => {
    const text = 'Haus '.repeat(6000)
    const done = replaceInText(text, opts('haus'), 'Hof')
    expect(done.count).toBe(6000)
    expect(done.text).toBe('Hof '.repeat(6000))
  })

  it('fills groups of a regular expression', () => {
    expect(
      replaceInText('Abb. 3 und Abb. 12', opts('Abb\\. (\\d+)', { regexp: true }), 'Bild $1'),
    ).toEqual({ text: 'Bild 3 und Bild 12', count: 2, skipped: 0 })
  })

  it('leaves a text without a match as it is', () => {
    expect(replaceInText('nichts', opts('Haus'), 'Hof')).toEqual({
      text: 'nichts',
      count: 0,
      skipped: 0,
    })
  })
})

describe('neighbour', () => {
  const order = ['a', 'b', 'c', 'd']
  const sheets = [
    { path: 'a', count: 2 },
    { path: 'c', count: 1 },
  ]

  it('leads forward to the first match of the next sheet that has one', () => {
    expect(neighbour(order, sheets, 'a', true)).toEqual({ path: 'c', index: 0 })
    expect(neighbour(order, sheets, 'b', true)).toEqual({ path: 'c', index: 0 })
  })

  it('leads back to the last match of the sheet before', () => {
    expect(neighbour(order, sheets, 'c', false)).toEqual({ path: 'a', index: -1 })
  })

  it('goes around the ends', () => {
    expect(neighbour(order, sheets, 'c', true)).toEqual({ path: 'a', index: 0 })
    expect(neighbour(order, sheets, 'a', false)).toEqual({ path: 'c', index: -1 })
    expect(neighbour(order, sheets, 'd', true)).toEqual({ path: 'a', index: 0 })
  })

  it('starts at an end when the open sheet is not among those looked at', () => {
    expect(neighbour(order, sheets, null, true)).toEqual({ path: 'a', index: 0 })
    expect(neighbour(order, sheets, 'x', false)).toEqual({ path: 'c', index: -1 })
  })

  it('is null when no other sheet has a match', () => {
    expect(neighbour(order, [{ path: 'a', count: 2 }], 'a', true)).toBeNull()
    expect(neighbour(order, [], 'a', true)).toBeNull()
  })
})

describe('the text as it is read', () => {
  const options = { query: 'Beleg', caseSensitive: false, wholeWord: false, regexp: false }
  const sheet = [
    '= Belege und mehr <sec-belege>',
    '',
    'Ein *Beleg* mit \\@ und `Beleg.json`, siehe @beleg2020.',
    '',
    '#figure(image("assets/beleg.png", width: 50%), caption: [Der Beleg hier]) <fig-beleg>',
  ].join('\n')
  const lines = (asRead: boolean) =>
    searchSheet('a.typ', sheet, { ...options, asRead })!.hits.map(
      (h) => `${h.before}|${h.match}|${h.after}`,
    )

  it('lists the lines without the signs of the markup, and no match inside a label', () => {
    expect(lines(true)).toEqual([
      '|Beleg|e und mehr',
      'Ein |Beleg| mit @ und Beleg.json, siehe @beleg2020.',
      'Ein Beleg mit @ und |Beleg|.json, siehe @beleg2020.',
      '…@ und Beleg.json, siehe @|beleg|2020.',
      // What is not read at all has its line as it is written.
      '#figure(image("assets/|beleg|.png", width: 50%), caption: [Der Beleg hier]) <fig-beleg>',
      'Der |Beleg| hier',
    ])
  })

  it('parts the words of a note from the sentence they are in', () => {
    const { hits } = searchSheet('a.typ', 'Ein Satz.#footnote[Der Beleg dazu.] Weiter.', {
      ...options,
      asRead: true,
    })!
    const [hit] = hits
    expect(`${hit!.before}${hit!.match}${hit!.after}`).toBe('Ein Satz. Der Beleg dazu. Weiter.')
    expect(hit!.match).toBe('Beleg')
  })

  it('finds and lists the source while that is shown', () => {
    expect(lines(false)).toHaveLength(8)
    expect(lines(false)[0]).toBe('= |Beleg|e und mehr <sec-belege>')
  })

  it('leaves the places of the matches those of the source', () => {
    const { hits } = searchSheet('a.typ', sheet, { ...options, asRead: true })!
    for (const hit of hits) expect(sheet.slice(hit.from, hit.to).toLowerCase()).toBe('beleg')
  })

  it('takes a tag in code for what it is', () => {
    const found = searchSheet('a.typ', 'Ein `<beleg>` im Code.', { ...options, asRead: true })
    expect(found!.count).toBe(1)
  })
})
