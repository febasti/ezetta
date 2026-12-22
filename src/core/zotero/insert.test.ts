import { describe, expect, it } from 'vitest'
import { libraryMark } from '../testing/fakeMarks'
import { parseTypst } from '../typst/parser'
import { scanQuotes } from '../typst/quotes'
import { insertMark, insertPicture, placeOfMark, withoutDigits } from './insert'

/** Inserts at the `|` of the text, and gives the text with a `|` where the caret is then. */
function put(source: string, mark: Partial<Parameters<typeof insertMark>[1]>): string {
  const at = source.indexOf('|')
  const doc = source.slice(0, at) + source.slice(at + 1)
  const tree = parseTypst(doc)
  const around = scanQuotes(tree, doc).find((q) => q.block && at >= q.openTo && at <= q.closeFrom)
  const { changes, anchor } = insertMark(
    { doc, tree, from: at, to: at },
    { words: 'Ein Satz.', work: 'muster2001', place: 'S. 12', kind: 'quote', around, ...mark },
  )
  const [change] = changes
  const out = change ? doc.slice(0, change.from) + change.insert + doc.slice(change.to) : doc
  return `${out.slice(0, anchor)}|${out.slice(anchor)}`
}

describe('putting a mark into the text', () => {
  it('writes a quotation with its citation, and a citation alone', () => {
    expect(put('Er sagt|', {})).toBe('Er sagt "Ein Satz." @muster2001[S. 12]|')
    expect(put('Er sagt (|)', { kind: 'cite' })).toBe('Er sagt (@muster2001[S. 12]|)')
    expect(put('Er sagt |', { place: null })).toBe('Er sagt "Ein Satz." @muster2001|')
    // Text right behind the citation is not joined to its key.
    expect(put('|und', { kind: 'cite', place: null })).toBe('@muster2001| und')
  })

  it('escapes what would be markup, and writes the marks inside as single ones', () => {
    expect(put('|', { words: 'a * b_c #x @y [z] $ „so“ nie' })).toBe(
      `"a \\* b\\_c \\#x \\@y \\[z\\] \\$ 'so' nie" @muster2001[S. 12]|`,
    )
    expect(put('|', { words: 'nie „so' })).toContain('"nie „so"')
    expect(put('|', { words: 'zwei\n\nAbsätze' })).toContain('"zwei Absätze"')
  })

  it('writes a block quote behind the paragraph, with the citation as its source', () => {
    expect(put('Er| sagt.\n\nDanach.', { kind: 'block', words: '= Eins\n\nZwei „so“' })).toBe(
      'Er sagt.\n\n#quote(block: true, attribution: [@muster2001[S. 12]])[\\= Eins\n\nZwei „so“]|\n\nDanach.',
    )
    // No room for a block in a note or a cell.
    expect(put('Er sagt|', { kind: 'block', inline: true })).toContain('"Ein Satz." @muster2001')
  })

  it('cites into the source of the block quote the caret is in', () => {
    expect(put('#quote(block: true)[Ein| Satz.]', { kind: 'cite' })).toBe(
      '#quote(block: true, attribution: [@muster2001[S. 12]])[Ein| Satz.]',
    )
    expect(
      put('#quote(block: true, attribution: [@a[S. 1]])[Ein| Satz.]', { kind: 'cite' }),
    ).toContain('attribution: [@a[S. 1] @muster2001[S. 12]]')
  })

  it('writes nothing in code, or for a key that cannot be cited', () => {
    expect(put('```\nx|y\n```', {})).toBe('```\nx|y\n```')
    expect(put('a|', { work: 'http://x y' })).toBe('a|')
  })
})

it('names the page of a mark only when it is sure', () => {
  expect(placeOfMark(libraryMark('A', 'x', 12), 'de')).toBe('S. 12')
  const two = libraryMark('A', 'x', 12, { page: { state: 'printed', page: '12', to: '13' } })
  expect(placeOfMark(two, 'en')).toBe('p. 12–13')
  expect(placeOfMark(libraryMark('A', 'x', null), 'de')).toBeNull()
})

it('leaves out the numbers at the words when the writer wants it', () => {
  expect(withoutDigits(libraryMark('A', 'Die Stadt12 schläft nie.3 Nie'))).toBe(
    'Die Stadt schläft nie. Nie',
  )
})

it('leaves the words to be typed off, with the caret between the marks', () => {
  expect(put('Er sagt|', { kind: 'typed', words: '' })).toBe('Er sagt "|" @muster2001[S. 12]')
  expect(put('Er sagt |', { kind: 'typed', words: '', place: null })).toBe(
    'Er sagt "|" @muster2001',
  )
})

describe('putting a picture into the text', () => {
  const picture = (source: string, comment: string, place: string | null = 'S. 12') => {
    const at = source.indexOf('|')
    const doc = source.replace('|', '')
    const made = insertPicture(
      { doc, tree: parseTypst(doc), from: at, to: at },
      { path: 'assets/a.png', comment, work: 'muster2001', place },
      () => 0,
    )
    if (!made) return null
    const [change] = made.edit.changes
    const out = doc.slice(0, change!.from) + change!.insert + doc.slice(change!.to)
    return { out, caption: out.slice(made.caption.from, made.caption.to), at: made.caption }
  }

  it('makes a figure behind the paragraph, with the citation in its caption', () => {
    const made = picture('Erster| Absatz.\n\nZweiter.', 'Der [erste] Plan')!
    expect(made.out).toMatch(
      /^Erster Absatz\.\n\n#figure\(\n {2}image\("assets\/a\.png", width: 75%\),\n {2}caption: \[Der \\\[erste\\\] Plan @muster2001\[S\. 12\]\],\n\) <fig-\w+>\n\nZweiter\.$/,
    )
    expect(made.caption).toBe('Der \\[erste\\] Plan')
  })

  it('leaves the caption open where nothing was noted, and the page away where it is not known', () => {
    const made = picture('Absatz.|', '', null)!
    expect(made.out).toContain('caption: [ @muster2001],')
    expect(made.caption).toBe('')
    expect(made.out.slice(made.at.from)).toMatch(/^ @muster2001/)
  })

  it('has no place in a formula', () => expect(picture('$ a |b $', '')).toBeNull())
})
