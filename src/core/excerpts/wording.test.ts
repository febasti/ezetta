import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import type { LibraryMark, MarkedWork } from '../zotero/library'
import { markFinder } from '../zotero/used'
import { readExcerpt } from './read'
import { withWording, wordingIn } from './wording'

const passage = (inner: string, signs = ' /*#corrected*/') =>
  `#quote(block: true, attribution: [@simmel1903[S. 190]])[${inner}]${signs}`
const excerpt = (...sources: string[]) => {
  const doc = `/*#excerpt simmel1903*/\n\n${sources.join('\n\n')}\n`
  return readExcerpt(parseTypst(doc), doc)
}
const marked = (key: string, words: string) => `/*#marked blue ${key}*/${words}/*#end*/`
const wording = (...sources: string[]) => Object.fromEntries(wordingIn([excerpt(...sources)]))

const mark = (key: string, text: string, more: Partial<LibraryMark> = {}): LibraryMark => ({
  key,
  file: 'FILE0001',
  kind: 'highlight',
  text,
  joined: [],
  digits: [],
  comment: '',
  color: '#2ea8e5',
  page: { state: 'unknown', count: null },
  picture: null,
  at: 5,
  ...more,
})
const work = (key: string, marks: LibraryMark[]): MarkedWork => ({
  key,
  item: 'WORK0001',
  marks,
  files: [{ key: 'FILE0001', pages: 20 }],
  collections: [],
})

describe('the wording of a mark', () => {
  it('is what the writer put right, and only that', () => {
    expect(
      wording(
        passage(`Davor ${marked('AAAA1111', 'des Nervenlebens')}, ${marked('BBBB2222', 'rasch')}.`),
        passage(marked('CCCC3333', 'wie in Zotero'), ''),
      ),
    ).toEqual({ AAAA1111: 'des Nervenlebens', BBBB2222: 'rasch' })
  })

  it('is read without the backslashes', () => {
    expect(wording(passage(marked('AAAA1111', 'das \\*Versprechen\\*')))).toEqual({
      AAAA1111: 'das *Versprechen*',
    })
  })

  it('is not known of a mark that lies over another', () => {
    expect(
      wording(
        passage(
          `${marked('AAAA1111 DDDD4444', 'die ganze Minute')}${marked('BBBB2222', ' und mehr')}`,
        ),
      ),
    ).toEqual({ AAAA1111: 'die ganze Minute' })
  })

  it('is what was typed off a picture', () => {
    const picture = marked('EEEE5555', '#image("/assets/simmel.png")')
    expect(wording(passage(`${picture}\n\n${marked('EEEE5555', 'Abgetippt.')}`, ''))).toEqual({
      EEEE5555: 'Abgetippt.',
    })
    expect(wording(passage(picture, ''))).toEqual({})
  })

  it('stays when the passage was taken out, behind one that is there', () => {
    const out = passage(marked('AAAA1111', 'alt'), ' /*#corrected*/ /*#out*/')
    expect(wording(out)).toEqual({ AAAA1111: 'alt' })
    expect(wording(out, passage(marked('AAAA1111', 'neu')))).toEqual({ AAAA1111: 'neu' })
  })
})

describe('the marks of the library', () => {
  const wrong = mark('AAAA1111', 'Steigerung des Nerven-\nlehens3', {
    digits: [{ at: 29, length: 1 }],
    joined: ['Nervenlehens'],
  })
  const other = mark('BBBB2222', 'Sechs  Worte\nhier', { digits: [{ at: 0, length: 1 }] })
  const works = [work('simmel1903', [wrong, other]), work('weber1904', [mark('CCCC3333', 'x')])]

  it('have the wording that was put right, and are the same where nothing was', () => {
    const [simmel, weber] = withWording(
      works,
      new Map([
        ['AAAA1111', 'Steigerung des Nervenlebens'],
        ['BBBB2222', 'Sechs Worte hier'],
      ]),
    )
    expect(simmel?.marks[0]).toMatchObject({
      text: 'Steigerung des Nervenlebens',
      digits: [],
      joined: [],
    })
    // The same words with other spaces are not put right: the numbers in it are still asked about.
    expect(simmel?.marks[1]).toBe(other)
    expect(weber).toBe(works[1])
  })

  it('are used where either wording stands', () => {
    const text = (words: string) => `Er schreibt "${words}" @simmel1903.`
    const both = markFinder(
      [work('simmel1903', [mark('AAAA1111', 'Steigerung des Nervenlehens')])],
      new Map([['AAAA1111', 'Steigerung des Nervenlebens']]),
    )
    expect(both.find(text('Steigerung des Nervenlehens')).words).toEqual(['AAAA1111'])
    expect(both.find(text('Steigerung des Nervenlebens')).words).toEqual(['AAAA1111'])
    expect(both.find(text('Steigerung der Nerven')).words).toEqual([])
  })
})
