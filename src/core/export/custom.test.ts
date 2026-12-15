import { describe, expect, it } from 'vitest'
import {
  INHERIT,
  applyChanges,
  applyOptionOverrides,
  changesBetween,
  cleanName,
  fontFileName,
  customToToml,
  mergeSets,
  newTemplateId,
  optionAccepts,
  parseCustom,
  parseSets,
  setOptionOverride,
  setValue,
  setsToToml,
  setValueForAll,
} from './custom'
import type { Sets } from './custom'
import { resolveOptions } from './template'
import type { TemplateOption } from './template'
import { parseStyle } from './style'

describe('sets', () => {
  it('reads only the values that are valid for their property', () => {
    const sets = parseSets(
      '[element.body]\nfont = "A"\nsize = "big"\n[element.nope]\nx = "1"\n[element.heading_2]\nsize = "2em"',
    )
    expect(sets).toEqual({ body: { font: 'A' }, heading_2: { size: '2em' } })
  })

  it('reads the old break before a heading as the new one', () => {
    expect(parseSets('[element.heading_1]\npage_break_before = false')).toEqual({
      heading_1: { break_before: 'none' },
    })
  })

  it('treats text that is not TOML as setting nothing', () => {
    expect(parseSets('[[[')).toEqual({})
  })

  it('merges property by property, the later on top', () => {
    const merged = mergeSets(
      { body: { font: 'A', size: '10pt' }, code: { size: '1em' } },
      { body: { size: '12pt' }, quote: { italic: true } },
    )
    expect(merged).toEqual({
      body: { font: 'A', size: '12pt' },
      code: { size: '1em' },
      quote: { italic: true },
    })
  })

  it('writes TOML that reads back to the same values', () => {
    const sets = { body: { font: 'A B', justify: false }, heading_1: { size: '2em' } }
    expect(parseSets(setsToToml(sets))).toEqual(sets)
    expect(setsToToml({})).toContain('engine = 3')
  })

  it('reads the number a chapter or section had in a header before it was part of the place', () => {
    // Written before: `chapter` printed its number unless `show_number = false` said not to.
    const old = (header: string) => parseSets(`engine = 2\n[element.header]\n${header}`)['header']
    expect(old('slot_left = "chapter"\nslot_right = "section"')).toEqual({
      slot_left: 'chapter_number',
      slot_right: 'section_number',
    })
    expect(old('slot_left = "chapter"\nshow_number = false')).toEqual({ slot_left: 'chapter' })
    expect(old('slot_center = "page"\nshow_number = true')).toEqual({ slot_center: 'page' })
    // A style of today keeps what it says.
    expect(parseSets('engine = 3\n[element.footer]\nslot_left = "chapter"')['footer']).toEqual({
      slot_left: 'chapter',
    })
  })

  it('resolves a written style like a bundled one', () => {
    const { style, problems } = parseStyle(setsToToml({ body: { size: '9pt' } }))
    expect(problems).toEqual([])
    expect(style['body']!['size']).toBe('9pt')
  })
})

describe('a value of all headings', () => {
  const base = { heading_1: { color: '#333333', size: '2em' }, heading: { weight: 'bold' } }

  it('reaches every level that sets it itself, in the base or in the changes', () => {
    const result = setValueForAll(
      base,
      { heading_3: { color: '#666666' } },
      'heading',
      'color',
      '#b00020',
    )
    expect(result).toEqual({
      ok: true,
      sets: {
        heading: { color: '#b00020' },
        heading_1: { color: '#b00020' },
        heading_3: { color: '#b00020' },
      },
    })
  })

  it('sets a modifier on every level, since a level does not inherit one', () => {
    const result = setValueForAll(base, {}, 'heading', 'text_case', 'upper')
    expect(result).toEqual({
      ok: true,
      sets: {
        heading: { text_case: 'upper' },
        heading_1: { text_case: 'upper' },
        heading_2: { text_case: 'upper' },
        heading_3: { text_case: 'upper' },
        heading_4: { text_case: 'upper' },
      },
    })
  })

  it('leaves the levels alone when taken back, and other elements always', () => {
    const changes = { heading: { color: '#b00020' }, heading_1: { color: '#b00020' } }
    expect(setValueForAll(base, changes, 'heading', 'color', null)).toEqual({
      ok: true,
      sets: { heading_1: { color: '#b00020' } },
    })
    expect(setValueForAll(base, {}, 'body', 'size', '12pt')).toEqual({
      ok: true,
      sets: { body: { size: '12pt' } },
    })
  })
})

describe('changesBetween', () => {
  it('names every value that differs, and null for one that is no longer set', () => {
    const from: Sets = { body: { size: '11pt', font: 'A' }, heading_1: { italic: true } }
    const to: Sets = { body: { size: '12pt', font: 'A' }, heading_2: { color: '#112233' } }
    const changes = changesBetween(from, to)
    expect(changes).toEqual(
      expect.arrayContaining([
        { element: 'body', prop: 'size', value: '12pt' },
        { element: 'heading_1', prop: 'italic', value: null },
        { element: 'heading_2', prop: 'color', value: '#112233' },
      ]),
    )
    expect(changes).toHaveLength(3)
    const made = applyChanges(from, changes)
    expect(made.ok && made.sets).toEqual(to)
  })

  it('names nothing for the same values', () => {
    const sets: Sets = { body: { size: '11pt' } }
    expect(changesBetween(sets, { body: { size: '11pt' } })).toEqual([])
  })
})

describe('a value made inherited', () => {
  const base = { heading_1: { size: '2em', weight: 'bold' }, heading: { weight: 'bold' } }

  it('is written as inherit where the base sets it, and takes the base value away when merged', () => {
    const result = setValueForAll(base, {}, 'heading_1', 'size', INHERIT)
    expect(result).toEqual({ ok: true, sets: { heading_1: { size: INHERIT } } })
    const merged = mergeSets(base, result.ok ? result.sets : {})
    expect(merged['heading_1']).toEqual({ weight: 'bold' })
    // The style the engine gets has no trace of it: heading_1 takes its size from above.
    expect(setsToToml(merged)).not.toContain('inherit')
  })

  it("only takes the writer's value back where the base sets nothing", () => {
    const changes = { heading_2: { size: '1.4em' } }
    expect(setValueForAll(base, changes, 'heading_2', 'size', INHERIT)).toEqual({
      ok: true,
      sets: {},
    })
  })

  it('reaches only the element itself, not the levels of all headings', () => {
    expect(setValueForAll(base, {}, 'heading', 'weight', INHERIT)).toEqual({
      ok: true,
      sets: { heading: { weight: INHERIT } },
    })
  })

  it('is kept in the file of the changes, and a new value replaces it', () => {
    const text = setsToToml({ heading_1: { size: INHERIT } })
    expect(parseSets(text)).toEqual({ heading_1: { size: INHERIT } })
    expect(setValue({ heading_1: { size: INHERIT } }, 'heading_1', 'size', '3em')).toEqual({
      ok: true,
      sets: { heading_1: { size: '3em' } },
    })
  })
})

describe('setValue', () => {
  it('sets a value, and removes it again with null', () => {
    const a = setValue({}, 'heading_2', 'size', '1.5em')
    expect(a).toEqual({ ok: true, sets: { heading_2: { size: '1.5em' } } })
    const b = setValue(a.ok ? a.sets : {}, 'heading_2', 'size', null)
    expect(b).toEqual({ ok: true, sets: {} })
  })

  it('does not change the sets it was given', () => {
    const before = { body: { font: 'A' } }
    setValue(before, 'body', 'font', 'B')
    expect(before).toEqual({ body: { font: 'A' } })
  })

  it('takes a name of a palette colour for a colour, but not for the palette', () => {
    expect(setValue({}, 'link', 'color', 'accent').ok).toBe(true)
    expect(setValue({}, 'palette', 'accent', 'accent').ok).toBe(false)
    expect(parseSets('[element.link]\ncolor = "accent_secondary"')).toEqual({
      link: { color: 'accent_secondary' },
    })
    expect(parseSets('[element.palette]\naccent = "accent_secondary"')).toEqual({})
  })

  it('refuses unknown elements and properties and values that do not fit', () => {
    expect(setValue({}, 'nope', 'size', '1em').ok).toBe(false)
    expect(setValue({}, 'body', 'width', '1em').ok).toBe(false)
    expect(setValue({}, 'body', 'size', '1em); #x(').ok).toBe(false)
    // A percentage only where the engine reads a length as a share.
    expect(setValue({}, 'body', 'size', '120%').ok).toBe(false)
    expect(setValue({}, 'epigraph', 'width', '50%').ok).toBe(true)
    // A style that holds one elsewhere is read without it, like any value that does not fit.
    expect(
      parseSets(
        '[element.body]\nsize = "120%"\njustify = false\n[element.epigraph]\nwidth = "50%"',
      ),
    ).toEqual({ body: { justify: false }, epigraph: { width: '50%' } })
    expect(setValue({}, 'body', 'justify', 'yes').ok).toBe(false)
  })
})

describe('custom.toml', () => {
  it('reads and writes the name and the base', () => {
    const text = customToToml({
      id: 'meine',
      name: 'Meine "Vorlage"',
      base: 'essay',
      options: {},
    })
    expect(parseCustom(text)).toEqual({
      id: 'meine',
      name: 'Meine "Vorlage"',
      base: 'essay',
      options: {},
    })
  })

  it('is not read from a file without an id, a base or a name', () => {
    expect(parseCustom('name = "A"\nbase = "essay"')).toBeNull()
    expect(parseCustom('id = "a"\nname = "A"')).toBeNull()
    expect(parseCustom('id = "a"\nbase = "b"\nname = " "')).toBeNull()
    expect(parseCustom('id = "../x"\nbase = "b"\nname = "A"')).toBeNull()
    expect(parseCustom('[[[')).toBeNull()
  })
})

describe('names and ids', () => {
  it('tidies a name', () => {
    expect(cleanName('  Meine   Arbeit ')).toBe('Meine Arbeit')
    expect(cleanName('   ')).toBeNull()
    expect(cleanName('x'.repeat(200))).toHaveLength(80)
  })

  it('makes an id from the name that is not taken', () => {
    expect(newTemplateId('Meine Monographie', [])).toBe('meine-monographie')
    expect(newTemplateId('Größe & Maß', [])).toBe('grosse-mass')
    expect(newTemplateId('Essay', ['essay'])).toBe('essay-2')
    expect(newTemplateId('Essay', ['essay', 'essay-2'])).toBe('essay-3')
    expect(newTemplateId('2024', [])).toMatch(/^[a-z][a-z0-9-]*$/)
    expect(newTemplateId('???', [])).toMatch(/^[a-z][a-z0-9-]*$/)
  })
})

describe('fontFileName', () => {
  it('keeps font files by their plain name, whatever path they came with', () => {
    expect(fontFileName('/Users/a/Fonts/Garamond Pro.otf')).toBe('Garamond Pro.otf')
    expect(fontFileName('C:\\Fonts\\Lato-Regular.TTF')).toBe('Lato-Regular.ttf')
    expect(fontFileName('../../Mono.ttc')).toBe('Mono.ttc')
  })

  it('refuses what is not a font file, and makes odd names plain', () => {
    expect(fontFileName('notes.txt')).toBeNull()
    expect(fontFileName('font.woff2')).toBeNull()
    expect(fontFileName('.ttf')).toBeNull()
    expect(fontFileName('no-extension')).toBeNull()
    expect(fontFileName('a<b>:"c".ttf')).toBe('a_b___c_.ttf')
    expect(fontFileName('..hidden.ttf')).toBe('hidden.ttf')
  })
})

describe('options of a custom template', () => {
  const label = { de: 'x', en: 'x' }
  const base: TemplateOption[] = [
    { id: 'contents', type: 'bool', label, default: true },
    {
      id: 'paper',
      type: 'enum',
      label,
      default: 'a4',
      values: [
        { id: 'a4', label },
        { id: 'us-letter', label },
      ],
    },
    { id: 'author', type: 'text', label, default: '' },
  ]

  it('are read and written in custom.toml, as default and hidden', () => {
    const text = customToToml({
      id: 'a',
      name: 'A',
      base: 'essay',
      options: { contents: { default: false, hidden: true }, author: { default: 'Ich' } },
    })
    expect(parseCustom(text)?.options).toEqual({
      contents: { default: false, hidden: true },
      author: { default: 'Ich' },
    })
  })

  it('read the switch "Titelseite" of an earlier version as the choice of where the title stands', () => {
    const custom = (options: string) =>
      parseCustom(`id = "a"\nname = "A"\nbase = "essay"\n${options}`)?.options
    expect(custom('[options.title_page]\ndefault = true\nhidden = true')).toEqual({
      title_place: { default: 'page', hidden: true },
    })
    // Off, the title stands above the text, unless that was switched off too.
    expect(custom('[options.title_page]\ndefault = false')).toEqual({
      title_place: { default: 'head' },
    })
    expect(
      custom('[options.title_page]\ndefault = false\n[options.title_head]\ndefault = false'),
    ).toEqual({ title_place: { default: 'none' } })
    // A template that already says where the title stands keeps that.
    expect(
      custom('[options.title_page]\ndefault = true\n[options.title_place]\ndefault = "none"'),
    ).toEqual({ title_place: { default: 'none' } })
  })

  it('ignore what is not an option change', () => {
    const text =
      'id = "a"\nname = "A"\nbase = "b"\n[options.contents]\ndefault = 3\nhidden = "yes"\n[options."Bad Key"]\nhidden = true'
    expect(parseCustom(text)?.options).toEqual({})
  })

  it('change a default and hide an option, as far as the option takes the value', () => {
    const changed = applyOptionOverrides(base, {
      contents: { default: false, hidden: true },
      paper: { default: 'us-letter' },
      author: { default: 'x'.repeat(600) },
    })
    expect(changed[0]).toMatchObject({ default: false, hidden: true })
    expect(changed[1]).toMatchObject({ default: 'us-letter' })
    expect(changed[2]).toMatchObject({ default: '' })
    expect(base[0]).toMatchObject({ default: true })
  })

  it('are checked against the option', () => {
    expect(optionAccepts(base[0]!, false)).toBe(true)
    expect(optionAccepts(base[0]!, 'false')).toBe(false)
    expect(optionAccepts(base[1]!, 'a5')).toBe(false)
    expect(optionAccepts(base[2]!, 'a\nb')).toBe(false)
  })

  it('are set one field at a time, and taken back', () => {
    const one = setOptionOverride({}, base, 'paper', { default: 'us-letter' })
    expect(one).toEqual({ paper: { default: 'us-letter' } })
    const two = setOptionOverride(one!, base, 'paper', { hidden: true })
    expect(two).toEqual({ paper: { default: 'us-letter', hidden: true } })
    expect(setOptionOverride(two!, base, 'paper', { default: null, hidden: null })).toEqual({})
    expect(setOptionOverride({}, base, 'paper', { default: 'a5' })).toBeNull()
    expect(setOptionOverride({}, base, 'nope', { hidden: true })).toBeNull()
  })

  it('make an option that is not offered keep its default whatever a profile says', () => {
    const options = applyOptionOverrides(base, { contents: { default: false, hidden: true } })
    const info = { id: 'a', name: label, description: label, options }
    expect(resolveOptions(info, { contents: true })).toMatchObject({ contents: false })
    expect(resolveOptions(info, { paper: 'us-letter' })).toMatchObject({ paper: 'us-letter' })
  })
})
