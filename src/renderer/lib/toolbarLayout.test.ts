import { describe, expect, it } from 'vitest'
import {
  canBeNamed,
  choose,
  hiddenTools,
  isFixed,
  isNamed,
  isShown,
  readChoices,
  TOOLBAR_GROUPS,
} from './toolbarLayout'

const ids = TOOLBAR_GROUPS.flatMap((group) => group.tools.map((tool) => tool.id))

describe('the toolbar without changes', () => {
  it('names every tool once', () => {
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('shows the tools it always had with the search and More, and keeps the other new ones out', () => {
    expect(ids.filter((id) => isShown({}, id))).toEqual([
      'groups',
      'sheets',
      'undo',
      'redo',
      'heading',
      'emphasis',
      'strong',
      'format',
      'link',
      'list',
      'quote',
      'citation',
      'crossRef',
      'footnote',
      'table',
      'image',
      'formula',
      'code',
      'highlight',
      'comment',
      'search',
      'more',
      'sidebar',
    ])
  })

  it('has names beside Beleg, Querverweis and Fußnote only', () => {
    expect(ids.filter((id) => isNamed({}, id))).toEqual(['citation', 'crossRef', 'footnote'])
  })

  it('gives symbols that say it all no name, whatever was saved', () => {
    expect(ids.filter((id) => !canBeNamed(id))).toEqual([
      'groups',
      'sheets',
      'undo',
      'redo',
      'sidebar',
    ])
    expect(isNamed({ undo: { named: true } }, 'undo')).toBe(false)
    expect(choose({}, 'sidebar', { named: true })).toEqual({})
  })

  it('always has the buttons of the side columns, whatever was saved', () => {
    expect(ids.filter(isFixed)).toEqual(['groups', 'sheets', 'sidebar'])
    const saved = { groups: { shown: false, named: true }, sidebar: { shown: false } }
    expect(isShown(saved, 'groups')).toBe(true)
    expect(isNamed(saved, 'groups')).toBe(false)
    expect(isShown(saved, 'sidebar')).toBe(true)
    expect(choose({}, 'sheets', { shown: false, named: true })).toEqual({})
  })

  it('offers everything that is out under More, but not More itself', () => {
    expect(hiddenTools({})).toEqual([
      { group: 'panels', tools: ['outline'] },
      { group: 'insert', tools: ['divider', 'lineBreak'] },
      { group: 'check', tools: ['proof'] },
      { group: 'view', tools: ['export'] },
    ])
  })
})

describe('what the writer changes', () => {
  it('shows, hides and names a tool', () => {
    let choices = choose({}, 'divider', { shown: true })
    choices = choose(choices, 'table', { shown: false })
    choices = choose(choices, 'table', { named: true })
    expect(isShown(choices, 'divider')).toBe(true)
    expect(isShown(choices, 'table')).toBe(false)
    expect(isNamed(choices, 'table')).toBe(true)
    expect(choices).toEqual({ divider: { shown: true }, table: { shown: false, named: true } })
  })

  it('keeps only what differs from the default', () => {
    const hidden = choose({}, 'link', { shown: false })
    expect(choose(hidden, 'link', { shown: true })).toEqual({})
    expect(choose({}, 'citation', { named: true })).toEqual({})
    expect(choose({}, 'citation', { named: false })).toEqual({ citation: { named: false } })
  })

  it('keeps a tool of a later version as it is', () => {
    const later = { dictate: { shown: false } }
    expect(choose(later, 'link', { shown: false })).toEqual({ ...later, link: { shown: false } })
  })
})

describe('reading the saved choices', () => {
  it('takes what is a choice and leaves the rest', () => {
    expect(
      readChoices({
        link: { shown: false, named: 'yes', other: 1 },
        list: 'off',
        quote: [true],
        code: {},
        image: { named: true },
      }),
    ).toEqual({ link: { shown: false }, image: { named: true } })
    for (const raw of [undefined, null, 'x', 3, []]) expect(readChoices(raw)).toEqual({})
  })

  it('is not misled by a name every object has', () => {
    const choices = readChoices(JSON.parse('{"constructor": {"shown": false}}'))
    expect(isShown(choices, 'link')).toBe(true)
    expect(Object.keys(choices)).toEqual(['constructor'])
  })
})
