import { describe, expect, it } from 'vitest'
import { isWorkList, listOfFile, listsOfWorks } from './lists'

describe('the lists of works', () => {
  it('reads the list of a file, and nothing for a value it does not know', () => {
    const lists = { 'quellen.json': 'sources', 'archiv.bib': 'unprinted', 'neu.json': 'letters' }
    expect(listOfFile(lists, 'quellen.json')).toBe('sources')
    expect(listOfFile(lists, 'archiv.bib')).toBe('unprinted')
    expect(listOfFile(lists, 'neu.json')).toBeUndefined()
    expect(listOfFile(lists, 'library.json')).toBeUndefined()
    // A path is a name from outside: one like `constructor` is no list either.
    expect(listOfFile(lists, 'constructor')).toBeUndefined()
    expect(isWorkList('literature')).toBe(false)
  })

  it('puts a work into the list of a file in a list, before or after the library', () => {
    const library = { keys: ['kant', 'hdt', 'protokoll'] }
    const sources = { list: 'sources' as const, keys: ['hdt'] }
    expect([...listsOfWorks([library, sources])]).toEqual([['hdt', 'sources']])
    expect([...listsOfWorks([sources, library])]).toEqual([['hdt', 'sources']])
  })

  it('gives a work in two lists to the upper file', () => {
    const unprinted = { list: 'unprinted' as const, keys: ['protokoll', 'brief'] }
    const printed = { list: 'printed' as const, keys: ['brief', 'edition'] }
    expect(listsOfWorks([unprinted, printed])).toEqual(
      new Map([
        ['protokoll', 'unprinted'],
        ['brief', 'unprinted'],
        ['edition', 'printed'],
      ]),
    )
  })
})
