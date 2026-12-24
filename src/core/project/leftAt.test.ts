import { describe, expect, it } from 'vitest'
import { MemoryFs } from '../testing/memoryFs'
import { readLeftAt } from './leftAt'

const MANIFEST = (bibliography = '"library.json"') =>
  `[project]\nversion = 1\ntitle = "Diss"\nlanguage = "de"\nbibliography = ${bibliography}\n`
const LIBRARY = JSON.stringify([
  {
    id: 'habermas1962',
    type: 'book',
    title: 'Strukturwandel der Öffentlichkeit',
    author: [{ family: 'Habermas', given: 'Jürgen' }],
    issued: { 'date-parts': [[1962]] },
  },
])
const SHEET = 'Ein Absatz.\n\nEr sagte "ja" @habermas1962[S. 9], siehe @fig-a und'

const project = (files: Record<string, string> = {}): MemoryFs =>
  new MemoryFs({
    'project.toml': MANIFEST(),
    'library.json': LIBRARY,
    'content/eins.typ': SHEET,
    ...files,
  })
const at = (sheet: string | null, caret: number | null = SHEET.length) => ({ sheet, caret })

describe('readLeftAt', () => {
  it('gives the last lines as the editor shows them', async () => {
    expect(await readLeftAt(project(), at('eins.typ'))).toEqual([
      { kind: 'text', text: 'Er sagte „ja“ ' },
      { kind: 'cite', text: '(Habermas 1962, S. 9)' },
      { kind: 'text', text: ', siehe ' },
      { kind: 'ref', text: 'Abbildung' },
      { kind: 'text', text: ' und' },
    ])
  })

  it('reads a literature file outside the project, and names a work it does not find by its key', async () => {
    const outside = project({ 'project.toml': MANIFEST('"/zotero/alle.json"') })
    outside.files.set('/zotero/alle.json', LIBRARY)
    expect((await readLeftAt(outside, at('eins.typ')))[1]).toMatchObject({
      text: '(Habermas 1962, S. 9)',
    })
    const none = project({ 'project.toml': MANIFEST('"weg.json"') })
    expect((await readLeftAt(none, at('eins.typ')))[1]).toMatchObject({
      text: '(habermas1962, S. 9)',
    })
  })

  it('gives of an excerpt what the writer wrote, not the passage above', async () => {
    const passage =
      '#quote(block: true, attribution: [@habermas1962[S. 1]])[/*#marked blue AAAA1111*/Ein Satz/*#end*/]'
    const text = `/*#excerpt habermas1962*/\n\nOben steht das.\n\n${passage}\n`
    const fs = project({ 'excerpts/habermas1962.typ': text })
    const lines = await readLeftAt(fs, at(':excerpts/habermas1962.typ', text.length))
    expect(lines).toEqual([{ kind: 'text', text: 'Oben steht das.' }])
  })

  it('reads the sheets of the Titelei and the material where they are', async () => {
    const fs = project({ 'titelei/abstract.typ': 'Kurz.', 'material/a/b.typ': 'Notiz.' })
    expect(await readLeftAt(fs, at(':titelei/abstract.typ'))).toEqual([
      { kind: 'text', text: 'Kurz.' },
    ])
    expect(await readLeftAt(fs, at(':material/a/b.typ'))).toEqual([
      { kind: 'text', text: 'Notiz.' },
    ])
  })

  it('has nothing without a sheet, and never leaves the project', async () => {
    expect(await readLeftAt(project(), at(null))).toEqual([])
    expect(await readLeftAt(project(), at('eins.typ', null))).toEqual([])
    expect(await readLeftAt(project(), at('../../geheim.typ'))).toEqual([])
    await expect(readLeftAt(project(), at('weg.typ'))).rejects.toThrow('ENOENT')
  })
})
