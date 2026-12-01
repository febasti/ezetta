import { describe, expect, it } from 'vitest'
import { readableViewValues, viewValuesSchema } from './settings'

const takes = (values: unknown): boolean => viewValuesSchema.safeParse(values).success

describe('the values the window keeps', () => {
  it('are texts, numbers, yes or no, and lists or tables of these', () => {
    expect(
      takes({
        locale: 'de',
        'font-kind': 'serif',
        'font-size': 17,
        'line-spacing': 1.6,
        'ui.groupsVisible': true,
        'ui.groupsWidth': 220,
        'ui.previewZoom': 'width',
        keybindings: { 'editor-strong': { key: 'j', alt: true }, 'editor-emph': null },
        'ui.someList': ['a', 1, false],
      }),
    ).toBe(true)
    expect(takes({})).toBe(true)
    // In a change, null takes a value out.
    expect(takes({ locale: null })).toBe(true)
  })

  it('have plain names', () => {
    for (const name of ['', 'Locale', '1st', '_x', 'ui groups', 'ui/groups', 'a'.repeat(65)])
      expect(takes({ [name]: 1 }), name).toBe(false)
    // The one name that would change the table itself never gets into it.
    const read = viewValuesSchema.parse({ ['__proto__']: { locale: 'xx' }, locale: 'de' })
    expect(Object.keys(read)).toEqual(['locale'])
    expect(read.locale).toBe('de')
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype)
    // A name every object has is a name like any other.
    expect(takes({ constructor: 1, toString: 'x' })).toBe(true)
  })

  it('are never deep, long or many', () => {
    expect(takes({ a: { b: { c: 1 } } })).toBe(true)
    expect(takes({ a: { b: { c: { d: 1 } } } })).toBe(false)
    expect(takes({ a: [[['x']]] })).toBe(false)
    expect(takes({ a: 'x'.repeat(2001) })).toBe(false)
    expect(takes({ a: Number.NaN })).toBe(false)
    expect(takes({ a: Number.POSITIVE_INFINITY })).toBe(false)
    expect(takes({ a: () => 1 })).toBe(false)
    const many = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`k${i}`, i]))
    expect(takes(many)).toBe(false)
    const long = Object.fromEntries(
      Array.from({ length: 200 }, (_, i) => [`k${i}`, 'x'.repeat(2000)]),
    )
    expect(takes(long)).toBe(false)
  })
})

describe('readableViewValues', () => {
  it('leaves out what the page is not sent, and keeps the rest', () => {
    const read = readableViewValues({
      locale: 'de',
      'ui.groupsWidth': 220,
      keybindings: { 'editor-strong': { key: 'j' } },
      constructor: 'kept',
      Bad: 1,
      deep: { a: { b: { c: { d: 1 } } } },
      nothing: null,
      long: 'x'.repeat(5000),
    })
    expect(Object.keys(read).sort()).toEqual([
      'constructor',
      'keybindings',
      'locale',
      'ui.groupsWidth',
    ])
    expect(Object.hasOwn(read, 'constructor')).toBe(true)
    expect(takes(read)).toBe(true)
  })

  it('is nothing when the values are more than the contract takes in all', () => {
    const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, i]))
    expect(readableViewValues(many)).toEqual({})
  })
})
