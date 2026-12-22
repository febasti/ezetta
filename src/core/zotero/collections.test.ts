import { describe, expect, it } from 'vitest'
import { markedWork } from '../testing/fakeMarks'
import {
  collectionRows,
  collectionTree,
  findCollection,
  partsOf,
  pathTo,
  placesOf,
  worksBelow,
} from './collections'

const collection = (key: string, name: string, parent: string | null = null) => ({
  key,
  name,
  parent,
})
const library = {
  collections: [
    collection('SAMM0003', 'Lektüre'),
    collection('SAMM0002', 'Theorie', 'SAMM0001'),
    collection('SAMM0001', 'Dissertation'),
    collection('SAMM0004', 'Kapitel 10', 'SAMM0001'),
    collection('SAMM0005', 'Kapitel 2', 'SAMM0001'),
  ],
  works: [
    markedWork('simmel1903', [], 100, ['SAMM0002']),
    markedWork('weber1919', [], 100, ['SAMM0002', 'SAMM0003']),
    markedWork('kant1784', [], 100, ['SAMM0001']),
    markedWork('lose2000', [], 100, []),
    markedWork('weg2001', [], 100, ['WEGGEWES']),
  ],
}
const shape = (list: ReturnType<typeof collectionTree>): unknown[] =>
  list.map((node) => [node.name, node.works, shape(node.children)])

describe('the collections', () => {
  it('stand as in Zotero, each with its own, and those works that are in none last', () => {
    expect(shape(collectionTree(library, 'Ohne Sammlung'))).toEqual([
      [
        'Dissertation',
        ['kant1784'],
        [
          ['Kapitel 2', [], []],
          ['Kapitel 10', [], []],
          ['Theorie', ['simmel1903', 'weber1919'], []],
        ],
      ],
      ['Lektüre', ['weber1919'], []],
      ['Ohne Sammlung', ['lose2000', 'weg2001'], []],
    ])
  })

  it('count a work once, however many collections below have it', () => {
    const tree = collectionTree(library, '')
    expect([...worksBelow(tree[0]!)].sort()).toEqual(['kant1784', 'simmel1903', 'weber1919'])
    expect(findCollection(tree, 'SAMM0002')?.name).toBe('Theorie')
    expect(findCollection(tree, 'NICHTDA0')).toBeNull()
  })

  it('say where a work is kept', () => {
    const places = placesOf(collectionTree(library, 'Ohne Sammlung'))
    expect(places.get('weber1919')).toEqual([['Dissertation', 'Theorie'], ['Lektüre']])
    expect(places.get('lose2000')).toBeUndefined()
  })

  it('stand at the top where one is said to be in itself', () => {
    const round = {
      collections: [
        collection('SAMM0001', 'A', 'SAMM0002'),
        collection('SAMM0002', 'B', 'SAMM0001'),
      ],
      works: [],
    }
    expect(shape(collectionTree(round, ''))).toEqual([
      ['A', [], []],
      ['B', [], []],
    ])
  })
})

describe('one collection, chosen', () => {
  const tree = collectionTree(library, 'Ohne Sammlung')
  const parts = (key: string | null) =>
    partsOf(tree, key === null ? null : findCollection(tree, key)).map(({ collection, path }) => [
      collection.name,
      path.join(' › '),
    ])

  it('is the collection, then each below it with the way to it', () => {
    expect(parts('SAMM0001')).toEqual([
      ['Dissertation', ''],
      ['Kapitel 2', 'Kapitel 2'],
      ['Kapitel 10', 'Kapitel 10'],
      ['Theorie', 'Theorie'],
    ])
    expect(parts(null)).toEqual([
      ['Dissertation', 'Dissertation'],
      ['Kapitel 2', 'Dissertation › Kapitel 2'],
      ['Kapitel 10', 'Dissertation › Kapitel 10'],
      ['Theorie', 'Dissertation › Theorie'],
      ['Lektüre', 'Lektüre'],
      ['Ohne Sammlung', 'Ohne Sammlung'],
    ])
  })

  it('is named by its way from the top, and stands in the menu at its depth', () => {
    expect(pathTo(tree, 'SAMM0002')).toEqual(['Dissertation', 'Theorie'])
    expect(pathTo(tree, 'NICHTDA0')).toEqual([])
    expect(collectionRows(tree).map(({ collection, depth }) => [collection.name, depth])).toEqual([
      ['Dissertation', 0],
      ['Kapitel 2', 1],
      ['Kapitel 10', 1],
      ['Theorie', 1],
      ['Lektüre', 0],
      ['Ohne Sammlung', 0],
    ])
  })
})
