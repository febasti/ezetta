import { describe, expect, it } from 'vitest'
import { parseCslJson } from '../bib/cslJson'
import { cslLibrary } from '../bib/csl'
import type { CslItem } from '../bib/csl'
import { mergeWorks } from './works'

const kant: CslItem = { id: 'kant', type: 'book', title: 'Kritik der reinen Vernunft' }
const arendt: CslItem = { id: 'arendt', type: 'book', title: 'Vita activa' }

describe('mergeWorks', () => {
  it('adds the works to CSL data, keeping those that are there', () => {
    const before = JSON.stringify([{ id: 'weber', type: 'book', title: 'Wirtschaft' }])
    const merged = mergeWorks(before, 'csl-json', [kant, arendt], new Set())!
    expect(merged.added).toEqual(['kant', 'arendt'])
    expect(parseCslJson(merged.text!).items.map((item) => item.id)).toEqual([
      'weber',
      'kant',
      'arendt',
    ])
  })

  it('leaves out a key the project has, and says it', () => {
    const merged = mergeWorks('[]', 'csl-json', [kant, arendt], new Set(['kant']))!
    expect(merged.added).toEqual(['arendt'])
    expect(merged.taken).toEqual(['kant'])
  })

  it('writes nothing when nothing is new', () => {
    expect(mergeWorks('[]', 'csl-json', [kant], new Set(['kant']))).toEqual({
      text: null,
      added: [],
      taken: ['kant'],
    })
  })

  it('makes a list of an empty file', () => {
    const merged = mergeWorks('', 'csl-json', [kant], new Set())!
    expect(parseCslJson(merged.text!).items).toHaveLength(1)
  })

  it('does not write over CSL data that is no list', () => {
    expect(mergeWorks('{"a": 1}', 'csl-json', [kant], new Set())).toBeNull()
    expect(mergeWorks('[', 'csl-json', [kant], new Set())).toBeNull()
  })

  it('adds BibTeX entries at the end of a .bib file', () => {
    const before = '@book{weber,\n  title = {Wirtschaft},\n}\n'
    const merged = mergeWorks(before, 'bibtex', [kant], new Set())!
    expect(merged.text!.startsWith(before.trimEnd())).toBe(true)
    expect(cslLibrary(merged.text!, null, 'de').items.map((item) => item.id)).toEqual([
      'weber',
      'kant',
    ])
  })
})
