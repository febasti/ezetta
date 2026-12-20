import { describe, expect, it } from 'vitest'
import {
  ELEMENTS,
  GROUPS,
  PART_SWITCH,
  PROPS,
  RELATIVE_LENGTHS,
  SETUP_ELEMENTS,
  SUB_ELEMENTS,
  defaultWord,
  elementById,
  groupOf,
  isListed,
  isShown,
  mayBeRelative,
} from './elements'
import { elementFont } from './fonts'
import { checkValue, paletteColors, parseStyle, resolveStyle, styleToTypst } from './style'
import { checkBinding } from './profile'

describe('the element registry', () => {
  it('has unique ids, known parents and properties of known types', () => {
    const ids = new Set<string>()
    for (const def of ELEMENTS) {
      expect(ids.has(def.id), `duplicate ${def.id}`).toBe(false)
      ids.add(def.id)
      for (const key of def.props) expect(PROPS[key], `${def.id}.${key}`).toBeDefined()
      for (const key of Object.keys(def.defaults))
        expect(def.props, `${def.id} default ${key}`).toContain(key)
    }
    for (const def of ELEMENTS) if (def.parent) expect(ids.has(def.parent)).toBe(true)
  })

  it('lists parents before their children, so no element depends on a later one', () => {
    const seen = new Set<string>()
    for (const def of ELEMENTS) {
      if (def.parent) expect(seen.has(def.parent), def.id).toBe(true)
      seen.add(def.id)
    }
  })

  it('gives every default a value its property accepts', () => {
    for (const def of ELEMENTS)
      for (const [key, value] of Object.entries(def.defaults))
        if (value !== null)
          expect(checkValue(PROPS[key]!, value, def.id), `${def.id}.${key}`).toBe(value)
  })
})

describe('checkValue', () => {
  it('accepts lengths, colours, fonts, booleans and enum values', () => {
    expect(checkValue(PROPS['size']!, '1.2em', 'body')).toBe('1.2em')
    expect(checkValue(PROPS['size']!, '.5em', 'body')).toBe('.5em')
    expect(checkValue(PROPS['width']!, '60%', 'epigraph')).toBe('60%')
    expect(checkValue(PROPS['color']!, '#AABBCC', 'body')).toBe('#aabbcc')
    expect(checkValue(PROPS['font']!, 'Libertinus Serif', 'body')).toBe('Libertinus Serif')
    expect(checkValue(PROPS['italic']!, true, 'body')).toBe(true)
    expect(checkValue(PROPS['weight']!, 'bold', 'body')).toBe('bold')
  })

  it('rejects anything that could be code', () => {
    expect(checkValue(PROPS['size']!, '1em); #panic("x"', 'body')).toBeNull()
    expect(checkValue(PROPS['size']!, '12', 'body')).toBeNull()
    expect(checkValue(PROPS['color']!, 'red', 'body')).toBeNull()
    expect(checkValue(PROPS['font']!, 'A") + eval("1', 'body')).toBeNull()
    expect(checkValue(PROPS['italic']!, 'true', 'body')).toBeNull()
    expect(checkValue(PROPS['weight']!, 'heavy', 'body')).toBeNull()
    expect(checkValue(PROPS['size']!, '', 'body')).toBeNull()
  })
})

describe('a length as a percentage', () => {
  const check = (element: string, prop: string, value: string) =>
    checkValue(PROPS[prop]!, value, element)

  it('is a value where the engine reads it as a share: of the page, of the text’s width or height', () => {
    expect(check('page', 'margin_top', '10%')).toBe('10%')
    expect(check('title_page', 'margin_inside', '0%')).toBe('0%')
    expect(check('title_page', 'padding', '8%')).toBe('8%')
    expect(check('epigraph', 'width', '60%')).toBe('60%')
    expect(check('heading_1', 'line_below_width', '.5%')).toBe('.5%')
    expect(check('footnote', 'rule_length', '33.3%')).toBe('33.3%')
    expect(check('heading_1', 'above', '12.5%')).toBe('12.5%')
    expect(check('title_page_author', 'above', '30%')).toBe('30%')
    expect(check('header', 'distance', '30%')).toBe('30%')
    expect(check('page', 'margin_inside', '-2%')).toBe('-2%')
  })

  it('is no value for any other length: a size, a spacing, an indent, a rule’s weight', () => {
    expect(check('body', 'size', '120%')).toBeNull()
    expect(check('heading_1', 'size', '120%')).toBeNull()
    expect(check('body', 'paragraph_spacing', '5%')).toBeNull()
    expect(check('body', 'first_line_indent', '5%')).toBeNull()
    expect(check('heading', 'letter_spacing', '5%')).toBeNull()
    expect(check('quote', 'indent_left', '10%')).toBeNull()
    expect(check('list', 'list_indent', '10%')).toBeNull()
    expect(check('table', 'rule_width', '1%')).toBeNull()
    expect(check('heading_1', 'line_above_thickness', '1%')).toBeNull()
    expect(check('figure', 'frame_width', '1%')).toBeNull()
    // The same lengths in absolute units and in em are values as before.
    expect(check('body', 'size', '12pt')).toBe('12pt')
    expect(check('quote', 'indent_left', '1.2em')).toBe('1.2em')
    expect(check('table', 'rule_width', '0')).toBe('0')
  })

  it('depends on the element: the padding of the title page’s box is a share of the page, that of a quote is not', () => {
    expect(check('title_page', 'padding', '12%')).toBe('12%')
    expect(check('quote', 'padding', '12%')).toBeNull()
    expect(check('heading_1', 'below', '5%')).toBe('5%')
    expect(check('title_head', 'below', '5%')).toBeNull()
    expect(check('page', 'column_gap', '4%')).toBe('4%')
    expect(check('translation', 'column_gap', '4%')).toBeNull()
  })

  it('is one for exactly the lengths the registry names, each a length of its element', () => {
    for (const [prop, elements] of Object.entries(RELATIVE_LENGTHS)) {
      expect(PROPS[prop]?.type, prop).toBe('length')
      for (const id of elements) expect(elementById(id)?.props, `${id}.${prop}`).toContain(prop)
    }
    for (const def of ELEMENTS)
      for (const prop of def.props) {
        if (PROPS[prop]!.type !== 'length' || prop === 'page_width' || prop === 'page_height')
          continue
        const share = mayBeRelative(def.id, prop)
        expect(check(def.id, prop, '20%'), `${def.id}.${prop}`).toBe(share ? '20%' : null)
        expect(RELATIVE_LENGTHS[prop]?.includes(def.id) ?? false, `${def.id}.${prop}`).toBe(share)
      }
  })

  it('reaches no element that cannot take it: not from the element above, not from its group', () => {
    for (const def of ELEMENTS) {
      // An unset length without a default of its own is the parent's.
      const parent = def.parent ? elementById(def.parent)! : null
      for (const prop of def.props) {
        if (PROPS[prop]!.type !== 'length') continue
        if (parent?.props.includes(prop) && (def.defaults[prop] ?? null) === null)
          expect(mayBeRelative(parent.id, prop) && !mayBeRelative(def.id, prop), prop).toBe(false)
        // A value set for all headings is written to each level that sets its own.
        const group = groupOf(def.id)
        if (group && elementById(group)!.props.includes(prop))
          expect(mayBeRelative(group, prop), `${def.id}.${prop}`).toBe(mayBeRelative(def.id, prop))
      }
    }
  })

  it('is reported and left out of a style like any value that is none', () => {
    const { style, problems } = resolveStyle({
      element: {
        body: { size: '120%' },
        quote: { indent_left: '10%', above: '2em' },
        heading_1: { above: '12.5%' },
      },
    })
    expect(problems).toEqual([
      { where: 'body.size', message: 'not a valid value' },
      { where: 'quote.indent_left', message: 'not a valid value' },
    ])
    // The defaults stand in their place, and the document is still made.
    expect(style['body']!['size']).toBe('11pt')
    expect(style['quote']!['indent_left']).toBe('1.2em')
    expect(style['quote']!['above']).toBe('2em')
    expect(style['heading_1']!['above']).toBe('12.5%')
    expect(styleToTypst(style)).not.toContain('120%')
  })
})

describe('a text value', () => {
  const prefix = PROPS['number_prefix']!

  it('is kept as typed, with its spaces', () => {
    expect(checkValue(prefix, 'Kapitel ', 'heading')).toBe('Kapitel ')
    expect(checkValue(prefix, 'Teil §', 'heading')).toBeNull()
    expect(checkValue(prefix, 'Kap. (A)', 'heading')).toBe('Kap. (A)')
  })

  it('is refused when it could be markup or code', () => {
    for (const bad of ['#panic()', 'a"b', 'a\\b', '$x$', '[x]', 'x'.repeat(41), '   ', '']) {
      expect(checkValue(prefix, bad, 'heading'), bad).toBeNull()
    }
  })

  it('is written to the compiler as a string', () => {
    const typst = styleToTypst(parseStyle('[element.heading]\nnumber_prefix = "Kapitel "').style)
    expect(typst).toContain('number_prefix: "Kapitel "')
  })
})

describe('the palette', () => {
  it('lets a colour name a colour of the palette, and follows it', () => {
    const { style, problems } = resolveStyle({
      element: {
        palette: { accent: '#b00020' },
        link: { color: 'accent' },
        heading_1: { color: 'accent_secondary' },
      },
    })
    expect(problems).toEqual([])
    expect(style['link']!['color']).toBe('#b00020')
    expect(style['heading_1']!['color']).toBe('#666666')
    expect(style['heading_2']!['color']).toBe('#000000')
  })

  it('keeps the name where the editor asks for it', () => {
    const doc = { element: { link: { color: 'accent' } } }
    expect(resolveStyle(doc, { keepTokens: true }).style['link']!['color']).toBe('accent')
    expect(resolveStyle(doc).style['link']!['color']).toBe('#1a56b0')
  })

  it('does not take a name for the colour of the palette itself, nor an unknown name', () => {
    const { style, problems } = resolveStyle({
      element: { palette: { accent: 'accent_secondary' }, link: { color: 'blue' } },
    })
    expect(problems.map((p) => p.where).sort()).toEqual(['link.color', 'palette.accent'])
    expect(style['palette']!['accent']).toBe('#1a56b0')
  })

  it('has a colour that reads on the accent: white on a dark one, nearly black on a light one', () => {
    const on = (accent: string): unknown =>
      resolveStyle({
        element: { palette: { accent }, title_page_title: { color: 'accent_contrast' } },
      }).style['title_page_title']!['color']
    expect(on('#1a56b0')).toBe('#ffffff')
    expect(on('#000000')).toBe('#ffffff')
    expect(on('#f5d000')).toBe('#1a1a1a')
    expect(on('#ffffff')).toBe('#1a1a1a')
    expect(paletteColors({ accent: '#1a56b0', accent_secondary: '#666666' })).toEqual({
      accent: '#1a56b0',
      accent_secondary: '#666666',
      accent_contrast: '#ffffff',
    })
  })

  it('is part of the style that goes to the compiler as hex, never as a name', () => {
    const typst = styleToTypst(parseStyle('[element.link]\ncolor = "accent"').style)
    expect(typst).toContain('link: (color: rgb("#1a56b0")')
  })
})

describe('resolveStyle', () => {
  it('inherits from the parent when an element sets nothing', () => {
    const { style, problems } = resolveStyle({
      element: { body: { font: 'New Computer Modern' }, heading_2: { size: '2em' } },
    })
    expect(problems).toEqual([])
    expect(style['heading']!['font']).toBe('New Computer Modern')
    expect(style['heading_2']!['size']).toBe('2em')
    expect(style['code']!['color']).toBe('#000000')
  })

  it('sets a term list as the lists are, but for what it says itself', () => {
    const lists = resolveStyle({
      element: { list: { list_indent: '1em', item_spacing: '0.8em', color: '#333355' } },
    }).style
    expect(lists['terms']!['list_indent']).toBe('1em')
    expect(lists['terms']!['item_spacing']).toBe('0.8em')
    expect(lists['terms']!['color']).toBe('#333355')
    // The rows after the first are indented by its own two ems, which no list has.
    expect(lists['terms']!['hanging_indent']).toBe('2em')
    const own = resolveStyle({
      element: {
        list: { list_indent: '1em' },
        terms: { list_indent: '3em', hanging_indent: '0pt' },
      },
    })
    expect(own.problems).toEqual([])
    expect(own.style['terms']!['list_indent']).toBe('3em')
    expect(own.style['terms']!['hanging_indent']).toBe('0pt')
    expect(own.style['list']!['list_indent']).toBe('1em')
  })

  it('sets the term of a term list bold in the type of its list, and the list as no box', () => {
    const { style } = resolveStyle({
      element: { terms: { font: 'Libertinus Serif', color: '#333333', size: '0.9em' } },
    })
    expect(style['terms_term']!['weight']).toBe('bold')
    expect(style['terms_term']!['font']).toBe('Libertinus Serif')
    expect(style['terms_term']!['color']).toBe('#333333')
    // Its size is a part of the list's, not the list's again.
    expect(style['terms_term']!['size']).toBe('1em')
    expect(style['terms']!['fill']).toBeNull()
    expect(style['terms']!['border_left']).toBe(false)
    expect(isShown('border_thickness', style['terms']!)).toBe(false)
    expect(isShown('border_thickness', { ...style['terms']!, border_left: true })).toBe(true)
  })

  it('lets a level of heading override what all headings set', () => {
    const { style } = resolveStyle({
      element: { heading: { weight: 'semibold' }, heading_4: { weight: 'regular' } },
    })
    expect(style['heading_1']!['weight']).toBe('semibold')
    expect(style['heading_4']!['weight']).toBe('regular')
  })

  it('prefers an element’s own default over its parent', () => {
    const { style } = resolveStyle({ element: { quote: { italic: false } } })
    expect(style['epigraph']!['italic']).toBe(true)
  })

  it('does not hand a modifier down: an element is italic only when it says so', () => {
    const { style } = resolveStyle({
      element: {
        body: { italic: true },
        quote: { italic: true },
        figure_caption: { label_style: 'normal' },
      },
    })
    expect(style['body']!['italic']).toBe(true)
    expect(style['footnote']!['italic']).toBe(false)
    expect(style['translation']!['italic']).toBe(false)
    expect(style['table_caption']!['label_style']).toBe('inherit')
  })

  it('takes a level’s modifier from all headings, which stand for the levels', () => {
    const { style } = resolveStyle({
      element: { heading: { text_case: 'upper' }, heading_3: { text_case: 'normal' } },
    })
    expect(style['heading_1']!['text_case']).toBe('upper')
    expect(style['heading_3']!['text_case']).toBe('normal')
    expect(style['heading_2']!['italic']).toBe(false)
  })

  it('leaves an unset modifier of an element in the text to the text around it', () => {
    const { style } = resolveStyle({ element: {} })
    expect(style['quote_inline']!['italic']).toBeNull()
  })

  it('reports and ignores unknown names and invalid values', () => {
    const { style, problems } = resolveStyle({
      element: {
        nope: { size: '1em' },
        body: { size: 'big', colour: '#000000', justify: true },
      },
    })
    expect(problems.map((p) => p.where).sort()).toEqual(['body.colour', 'body.size', 'nope'])
    expect(style['body']!['size']).toBe('11pt')
  })

  it('gives a style of defaults for text that is not TOML', () => {
    const { style, problems } = parseStyle('element = [')
    expect(problems[0]!.where).toBe('style.toml')
    expect(style['body']!['font']).toBe('Libertinus Serif')
  })

  it('knows each element by id', () => {
    expect(elementById('heading_1')?.parent).toBe('heading')
    expect(elementById('nothing')).toBeUndefined()
  })
})

describe('the break before a heading', () => {
  it('is a new page for a chapter, and none for the other levels, unless the style says so', () => {
    const { style } = parseStyle('[element.heading_2]\nbreak_before = "odd"')
    expect(style['heading_1']!['break_before']).toBe('page')
    expect(style['heading_2']!['break_before']).toBe('odd')
    expect(style['heading_3']!['break_before']).toBe('none')
  })

  it('reads the old yes or no of a style written before', () => {
    const { style, problems } = parseStyle(
      '[element.heading_1]\npage_break_before = false\n[element.heading_2]\npage_break_before = true\n[element.heading_3]\npage_break_before = true\nbreak_before = "odd"',
    )
    expect(problems).toEqual([])
    expect(style['heading_1']!['break_before']).toBe('none')
    expect(style['heading_2']!['break_before']).toBe('page')
    expect(style['heading_3']!['break_before']).toBe('odd')
  })

  it('reads the old mark after a number as a text', () => {
    const { style, problems } = parseStyle(
      '[element.heading]\nnumber_suffix = "point"\n[element.heading_1]\nnumber_suffix = "paren"\n[element.heading_2]\nnumber_suffix = "none"\n[element.heading_3]\nnumber_suffix = " Teil"',
    )
    expect(problems).toEqual([])
    expect(style['heading']!['number_suffix']).toBe('.')
    expect(style['heading_1']!['number_suffix']).toBe(')')
    expect(style['heading_2']!['number_suffix']).toBe('.')
    expect(style['heading_3']!['number_suffix']).toBe(' Teil')
  })

  it('reads the old indent of a list as both the indent of the list and the one per level', () => {
    const { style, problems } = parseStyle('[element.list]\nindent_left = "0.8em"')
    expect(problems).toEqual([])
    expect(style['list']).toMatchObject({ list_indent: '0.8em', level_indent: '0.8em' })
  })

  it('reads the old bar of a block quote as the line at its left', () => {
    const { style, problems } = parseStyle(
      '[element.quote]\nbar = true\nbar_color = "#112233"\nbar_thickness = "3pt"\nbar_gap = "1em"',
    )
    expect(problems).toEqual([])
    expect(style['quote']).toMatchObject({
      border_left: true,
      border_top: false,
      border_color: '#112233',
      border_thickness: '3pt',
      border_gap: '1em',
    })
  })

  it('shows the width of the margin notes only with notes in the margin, and a column gap only with columns', () => {
    expect(isShown('margin_width', { placement: 'bottom' })).toBe(false)
    expect(isShown('margin_gap', { placement: 'margin' })).toBe(true)
    expect(isShown('column_gap', { columns: '1' })).toBe(false)
    expect(isShown('column_gap', { columns: '2' })).toBe(true)
  })

  it('shows the rest of the border of an image only once it has a width', () => {
    expect(isShown('frame_color', { frame_width: null })).toBe(false)
    expect(isShown('frame_color', { frame_width: '0pt' })).toBe(false)
    expect(isShown('frame_color', { frame_width: '0.5pt' })).toBe(true)
  })

  it('shows the look of the border of a code block only once it has one, and no corners for lines', () => {
    expect(isShown('border_color', { box_border: 'none' })).toBe(false)
    expect(isShown('border_thickness', { box_border: 'around' })).toBe(true)
    expect(isShown('border_color', { box_border: 'ends' })).toBe(true)
    expect(isShown('radius', { box_border: 'around' })).toBe(true)
    expect(isShown('radius', { box_border: 'ends' })).toBe(false)
    expect(isShown('radius', {})).toBe(true)
  })

  it('shows the look of the lines of a block quote only with a line on some side', () => {
    expect(isShown('border_color', { border_top: false, border_left: false })).toBe(false)
    expect(isShown('border_color', { border_right: true })).toBe(true)
  })
})

describe('styleToTypst', () => {
  it('writes every element as a dictionary of literals', () => {
    const typst = styleToTypst(parseStyle('[element.body]\nfont = "A B"\nsize = "10pt"').style)
    expect(typst).toContain('#let style = (')
    expect(typst).toContain('body: (font: "A B", size: 10pt,')
    expect(typst).toContain('heading_1: (size: 1.9em,')
    expect(typst).toContain('color: rgb("#000000")')
    expect(typst).toContain('first_line_indent: none')
    expect(typst).toContain('italic: false')
  })

  it('writes a length that starts with a dot as a number Typst reads', () => {
    expect(styleToTypst(parseStyle('[element.body]\nparagraph_spacing = ".5em"').style)).toContain(
      'paragraph_spacing: 0.5em',
    )
  })

  it('has a line for each element in the registry', () => {
    const typst = styleToTypst(parseStyle('').style)
    for (const def of ELEMENTS) expect(typst).toContain(`  ${def.id}: (`)
  })
})

/** The parts of the title page that are words in a type of their own, in the order they print. */
const WORDS = [
  'title_page_head',
  'title_page_title',
  'title_page_subtitle',
  'title_page_author',
  'title_page_date',
  'title_page_foot',
]

describe('the entries of the editor', () => {
  it('list every element once: on its own, below the element it belongs to, or in the setup panel', () => {
    const below = Object.values(SUB_ELEMENTS).flat()
    expect(new Set(below).size).toBe(below.length)
    for (const [parent, ids] of Object.entries(SUB_ELEMENTS)) {
      expect(elementById(parent), parent).toBeDefined()
      expect(isListed(parent)).toBe(true)
      for (const id of ids) {
        expect(elementById(id), id).toBeDefined()
        expect(isListed(id)).toBe(false)
      }
    }
    for (const id of SETUP_ELEMENTS) {
      expect(elementById(id), id).toBeDefined()
      expect(isListed(id)).toBe(false)
    }
    expect(
      ELEMENTS.filter((e) => isListed(e.id)).length + below.length + SETUP_ELEMENTS.length,
    ).toBe(ELEMENTS.length)
  })
  it('keep the captions, the epigraph source and the title page parts below their parents', () => {
    expect(SUB_ELEMENTS['epigraph']).toEqual(['epigraph_source'])
    expect(SUB_ELEMENTS['figure']).toEqual(['figure_caption'])
    expect(SUB_ELEMENTS['table']).toEqual(['table_caption'])
    expect(SUB_ELEMENTS['code']).toEqual(['code_inline', 'code_caption'])
    expect(SUB_ELEMENTS['terms']).toEqual(['terms_term'])
    expect(SUB_ELEMENTS['title_page']).toEqual([
      'title_page_image',
      'title_page_head',
      'title_page_title',
      'title_page_subtitle',
      'title_page_mark',
      'title_page_author',
      'title_page_affiliation',
      'title_page_date',
      'title_page_version',
      'title_page_foot',
    ])
    expect(SUB_ELEMENTS['title_head']).toEqual([
      'title_head_title',
      'title_head_subtitle',
      'title_head_author',
      'title_head_date',
      'title_head_abstract',
    ])
  })
  it('keep the number of a chapter below the chapter, there while it has a line of its own', () => {
    expect(SUB_ELEMENTS['heading_1']).toEqual(['heading_1_number'])
    expect(PART_SWITCH['heading_1_number']).toBe('number_line')
    expect(elementById('heading_1')!.props).toContain('number_line')
    // Only a chapter's number can: the other levels have no such line.
    for (const id of ['heading', 'heading_2', 'heading_3', 'heading_4'])
      expect(elementById(id)!.props, id).not.toContain('number_line')
    // The number looks as the chapter's heading does until it says otherwise.
    const { style } = resolveStyle({
      element: {
        heading: { font: 'Jost', color: '#112233' },
        heading_1: { weight: 'black', italic: true, text_case: 'upper' },
        heading_1_number: { size: '0.5em' },
      },
    })
    // Its typeface is the one the headings are set in, which the levels do not set themselves.
    expect(elementFont(style, 'heading_1_number')).toBe('Jost')
    expect(style['heading_1_number']).toMatchObject({
      color: '#112233',
      weight: 'black',
      size: '0.5em',
      // What is on or off is the number's own, not the heading's.
      italic: false,
      text_case: 'normal',
    })
  })
  it('have small letters as a letter case, and a letter case for each part of the title page', () => {
    expect(checkValue(PROPS['text_case']!, 'lower', 'heading')).toBe('lower')
    for (const id of WORDS) expect(elementById(id)!.props, id).toContain('text_case')
    const { style, problems } = resolveStyle({
      element: { title_page_title: { text_case: 'upper' }, heading_2: { text_case: 'lower' } },
    })
    expect(problems).toEqual([])
    expect(style['title_page_title']!['text_case']).toBe('upper')
    expect(style['title_page_author']!['text_case']).toBe('normal')
    expect(style['heading_2']!['text_case']).toBe('lower')
  })
  it('set the title page in a box: its distances are the page’s margins until it has its own', () => {
    const { style, problems } = resolveStyle({
      element: {
        page: { margin_top: '12%', margin_inside: '3cm' },
        title_page: { margin_inside: '0%', fill: '#102030', padding: '8%', border_left: true },
      },
    })
    expect(problems).toEqual([])
    expect(style['title_page']).toMatchObject({
      margin_top: '12%',
      margin_inside: '0%',
      fill: '#102030',
      padding: '8%',
      border_left: true,
      border_right: false,
      text_block: 'full',
      space_below: '0pt',
    })
    // The lines of the box have a look only while a side has one; the box has no gap to the text
    // beside the padding.
    const box = elementById('title_page')!
    expect(box.props).not.toContain('border_gap')
    expect(isShown('border_color', { ...style['title_page'] })).toBe(true)
    expect(isShown('border_color', { ...style['title_page'], border_left: false })).toBe(false)
  })
  it('give each part of the title page a place: at the top unless it says another', () => {
    // The affiliation stands with its author and the version with the date: no place of their own.
    const placed = SUB_ELEMENTS['title_page']!.filter(
      (id) => id !== 'title_page_affiliation' && id !== 'title_page_version',
    )
    for (const id of placed) expect(elementById(id)!.props, id).toContain('zone')
    const { style, problems } = resolveStyle({
      element: { title_page_title: { zone: 'middle' }, title_page_date: { zone: 'bottom' } },
    })
    expect(problems).toEqual([])
    expect(WORDS.slice(1, 5).map((id) => style[id]!['zone'])).toEqual([
      'middle',
      'top',
      'top',
      'bottom',
    ])
    // The lines at the foot stand at the bottom until the template says otherwise.
    expect(style['title_page_foot']!['zone']).toBe('bottom')
    expect(checkValue(PROPS['zone']!, 'side', 'title_page_title')).toBeNull()
    expect(checkValue(PROPS['text_block']!, 'center', 'title_page')).toBe('center')
  })
  it('print nothing new on a title page until the template or the document asks for it', () => {
    const { style } = resolveStyle({})
    // No mark, no rule at the title, the date in digits, the authors one to a line.
    expect(style['title_page_mark']!['divider_mark']).toBe('space')
    expect(style['title_page_title']).toMatchObject({ line_above: false, line_below: false })
    expect(style['title_page_date']!['date_format']).toBe('numeric')
    expect(style['title_page_author']!['author_layout']).toBe('lines')
    // The affiliation and the version look as the author and the date do, the affiliation smaller.
    const own = resolveStyle({
      element: {
        title_page_author: { font: 'Jost', color: '#112233', weight: 'medium' },
        title_page_date: { size: '0.8em', color: '#445566' },
        title_page_version: { color: '#778899' },
      },
    }).style
    expect(own['title_page_affiliation']).toMatchObject({
      font: 'Jost',
      color: '#112233',
      weight: 'medium',
      size: '0.85em',
    })
    expect(own['title_page_version']).toMatchObject({ size: '0.8em', color: '#778899' })
  })
  it('set the title above the text in the look of the title page, in sizes of its own', () => {
    const { style, problems } = resolveStyle({
      element: {
        title_page_title: { font: 'Jost', color: '#112233', size: '3em', align: 'left' },
        title_page_date: { date_format: 'long' },
        title_head_author: { author_layout: 'lines' },
      },
    })
    expect(problems).toEqual([])
    expect(style['title_head_title']).toMatchObject({
      font: 'Jost',
      color: '#112233',
      align: 'left',
      size: '1.8em',
    })
    expect(style['title_head_date']!['date_format']).toBe('long')
    expect(style['title_head_author']!['author_layout']).toBe('lines')
    expect(resolveStyle({}).style['title_head_author']!['author_layout']).toBe('row')
    expect(style['title_head']).toMatchObject({ span_columns: true, below: '2em' })
    expect(defaultWord('title_head_abstract', 'title_text', 'de')).toBe('Abstract')
  })
  it('give each level of heading a ground, and its padding only with one', () => {
    for (const id of ['heading_1', 'heading_2', 'heading_3', 'heading_4']) {
      expect(elementById(id)!.props, id).toEqual(expect.arrayContaining(['fill', 'padding']))
      const { style } = resolveStyle({ element: { [id]: { fill: '#000000' } } })
      expect(isShown('padding', style[id]!)).toBe(true)
    }
    // A level's ground is its own: "all headings" has none to hand down.
    expect(elementById('heading')!.props).not.toContain('fill')
    const { style } = resolveStyle({})
    expect(style['heading_1']!['fill']).toBeNull()
    expect(isShown('padding', style['heading_1']!)).toBe(false)
    // Elsewhere the padding is always there (a block quote's, a code block's).
    expect(isShown('padding', style['quote']!)).toBe(true)
  })
  it('have an initial that is off until a template gives it lines', () => {
    const { style, problems } = resolveStyle({
      element: { body: { font: 'Cardo' }, initial: { initial_lines: '3', color: '#aa2200' } },
    })
    expect(problems).toEqual([])
    expect(style['initial']).toMatchObject({ initial_lines: '3', font: 'Cardo', color: '#aa2200' })
    expect(resolveStyle({}).style['initial']!['initial_lines']).toBe('none')
    expect(checkValue(PROPS['initial_lines']!, '7', 'initial')).toBeNull()
  })
  it("have a divider mark of the template's own: an ornament or a few signs, never markup", () => {
    const own = PROPS['divider_text']!
    for (const mark of ['❦', '❧ ❧ ❧', '* * *', '§', '~', '¶', '#[x]', '\\"'])
      expect(checkValue(own, mark, 'divider'), mark).toBe(mark)
    // Nothing, a line break, or more than twelve signs is not a mark.
    expect(checkValue(own, '   ', 'divider')).toBeNull()
    expect(checkValue(own, 'a\nb', 'divider')).toBeNull()
    expect(checkValue(own, '1234567890123', 'divider')).toBeNull()
    // It is written for the compiler as a string, so signs that are markup elsewhere stay signs.
    const { style } = resolveStyle({
      element: { divider: { divider_mark: 'custom', divider_text: '#"\\' } },
    })
    expect(styleToTypst(style)).toContain('divider_text: "#\\"\\\\"')
    // The field is there with the choice, and the rule's kind with a rule.
    expect(isShown('divider_text', style['divider']!)).toBe(true)
    expect(isShown('rule_style', style['divider']!)).toBe(false)
    const ruled = resolveStyle({ element: { divider: { divider_mark: 'line' } } }).style
    expect(isShown('divider_text', ruled['divider']!)).toBe(false)
    expect(isShown('rule_style', ruled['divider']!)).toBe(true)
    // Other texts keep their narrower rule.
    expect(checkValue(PROPS['number_prefix']!, '❦', 'heading')).toBeNull()
  })
  it('let a rule be two lines: over and under a heading, at a header or footer, as a divider', () => {
    const kinds = ['single', 'double', 'thick_thin', 'thin_thick']
    for (const id of ['line_above_style', 'line_below_style', 'divider_style', 'rule_style'])
      expect(PROPS[id]!.values, id).toEqual(kinds)
    const { style, problems } = resolveStyle({
      element: {
        heading: { line_below_style: 'double' },
        heading_1: { line_above_style: 'thick_thin' },
        header: { divider_style: 'thin_thick' },
      },
    })
    expect(problems).toEqual([])
    // A level takes the kind from "all headings" unless it has its own; one line is the default.
    expect(style['heading_2']!['line_below_style']).toBe('double')
    expect(style['heading_1']!['line_above_style']).toBe('thick_thin')
    expect(style['heading_2']!['line_above_style']).toBe('single')
    expect(style['header']!['divider_style']).toBe('thin_thick')
    expect(style['footer']!['divider_style']).toBe('single')
    expect(style['divider']!['rule_style']).toBe('single')
  })
  it('put every element in a group that exists', () => {
    const groups = new Set(GROUPS.map((g) => g.id))
    for (const e of ELEMENTS) expect(groups.has(e.group), e.id).toBe(true)
  })
  it('have no group without an entry', () => {
    for (const group of GROUPS)
      expect(
        ELEMENTS.some((e) => e.group === group.id && isListed(e.id)),
        group.id,
      ).toBe(true)
  })
})

describe('the contents, the lists and the citations', () => {
  const resolved = (sets: Record<string, Record<string, string | boolean>>) =>
    resolveStyle({ element: sets }).style
  it('give a list of figures the text of the contents, but not its title', () => {
    const style = resolved({
      contents: { font: 'DejaVu Sans Mono', title_text: 'Inhalt', leader: 'none' },
    })
    expect(style['list_of_figures']!['font']).toBe('DejaVu Sans Mono')
    expect(style['list_of_tables']!['leader']).toBe('none')
    expect(style['list_of_figures']!['list_title']).toBeNull()
    expect(
      resolved({ list_of_figures: { list_title: 'Bilder' } })['list_of_figures']!['list_title'],
    ).toBe('Bilder')
  })
  it('hand the title of a list to the engine', () => {
    const typst = styleToTypst(resolved({ list_of_tables: { list_title: 'Tabellen' } }))
    expect(typst).toMatch(/list_of_tables: \(.*list_title: "Tabellen"/s)
  })
  it('keep the citations and the references to what is around them unless they say otherwise', () => {
    const style = resolved({ body: { color: '#112233' } })
    expect(style['citations']!['color']).toBeNull()
    expect(style['citations']!['underline']).toBe(false)
    expect(style['references']!['color']).toBeNull()
  })
  it('have the entries in the groups of the list', () => {
    const entries = (group: string) =>
      ELEMENTS.filter((e) => e.group === group && isListed(e.id)).map((e) => e.id)
    expect(entries('indexes')).toEqual([
      'contents',
      'list_of_figures',
      'list_of_tables',
      'list_of_listings',
      'bibliography',
      'list_of_short_forms',
    ])
    expect(entries('references')).toEqual(['references', 'citations', 'footnote', 'link'])
    expect(entries('code')).toEqual(['code'])
    // The colours are set in the setup panel, not in the list.
    expect(entries('page')).not.toContain('palette')
    expect(entries('lists')).toEqual(['list', 'terms'])
  })
})

describe('the footnotes in the margin', () => {
  it('are off by default, with a column of 4.5 cm and a distance of 0.7 cm', () => {
    const style = resolveStyle({ element: {} }).style
    expect(style['footnote']).toMatchObject({
      placement: 'bottom',
      margin_width: '4.5cm',
      margin_gap: '0.7cm',
    })
  })
  it('accept the two places and refuse another', () => {
    const def = PROPS['placement']!
    expect(checkValue(def, 'margin', 'footnote')).toBe('margin')
    expect(checkValue(def, 'bottom', 'footnote')).toBe('bottom')
    expect(checkValue(def, 'top', 'footnote')).toBeNull()
    expect(checkValue(PROPS['margin_width']!, '5cm', 'footnote')).toBe('5cm')
  })
})

describe('facing pages or single pages', () => {
  it('are facing pages by default, as the templates were before', () => {
    expect(resolveStyle({ element: {} }).style['page']!['facing']).toBe('facing')
  })
  it('accept the two layouts and refuse another', () => {
    const def = PROPS['facing']!
    expect(checkValue(def, 'single', 'page')).toBe('single')
    expect(checkValue(def, 'facing', 'page')).toBe('facing')
    expect(checkValue(def, 'spread', 'page')).toBeNull()
  })
})

describe('the size of the page', () => {
  it('takes a custom width and height from 5 cm to 1.2 m, in absolute units only', () => {
    const width = PROPS['page_width']!
    expect(checkValue(width, '12cm', 'page')).toBe('12cm')
    expect(checkValue(width, '170mm', 'page')).toBe('170mm')
    expect(checkValue(width, '8.5in', 'page')).toBe('8.5in')
    expect(checkValue(width, '595pt', 'page')).toBe('595pt')
    for (const bad of ['4cm', '121cm', '50%', '10em', '-20cm', '0', 'abc'])
      expect(checkValue(width, bad, 'page'), bad).toBeNull()
  })

  it('shows the width and height only for a custom size, and the orientation only for a named one', () => {
    expect(isShown('page_width', { paper: 'custom' })).toBe(true)
    expect(isShown('page_height', { paper: 'a4' })).toBe(false)
    expect(isShown('orientation', { paper: 'a4' })).toBe(true)
    expect(isShown('orientation', { paper: 'custom' })).toBe(false)
    expect(isShown('margin_top', { paper: 'custom' })).toBe(true)
  })

  it('writes a custom size and the orientation for the engine', () => {
    const { style, problems } = parseStyle(
      '[element.page]\npaper = "custom"\npage_width = "12cm"\npage_height = "19cm"\norientation = "landscape"',
    )
    expect(problems).toEqual([])
    expect(styleToTypst(style)).toMatch(
      /page: \(.*paper: "custom".*page_width: 12cm, page_height: 19cm/s,
    )
    expect(styleToTypst(style)).toMatch(/orientation: "landscape"/)
  })
})

describe('the binding offset', () => {
  it('is an absolute length from 0 to 3 cm, with a comma as decimal point', () => {
    expect(checkBinding('1cm')).toBe('1cm')
    expect(checkBinding(' 8 mm ')).toBe('8mm')
    expect(checkBinding('0,5cm')).toBe('0.5cm')
    expect(checkBinding('0mm')).toBe('0mm')
    expect(checkBinding('1in')).toBe('1in')
    for (const bad of ['4cm', '1em', '5%', '-1cm', 'abc', '', '1cm)'])
      expect(checkBinding(bad), bad).toBeNull()
  })
})

describe('the number and the rule of footnotes', () => {
  it('keep what Typst does by default', () => {
    const { style } = parseStyle('')
    const fn = style['footnote']!
    expect(fn['note_numbering']).toBe('arabic')
    expect(fn['marker_style']).toBe('super')
    expect(fn['entry_number']).toBe('same')
    expect(fn['number_color']).toBeNull()
    expect(fn['separator_style']).toBe('solid')
  })

  it('ask for the rule only where there is one', () => {
    for (const prop of ['separator_style', 'rule_width', 'rule_length', 'separator_color'])
      expect(isShown(prop, { placement: 'margin', separator_style: 'solid' }), prop).toBe(false)
    expect(isShown('separator_style', { placement: 'bottom', separator_style: 'none' })).toBe(true)
    expect(isShown('separator_color', { placement: 'bottom', separator_style: 'none' })).toBe(false)
    expect(isShown('rule_length', { placement: 'bottom', separator_style: 'dotted' })).toBe(true)
    // The weight of a table's rules has nothing to do with footnotes.
    expect(isShown('rule_width', { border_style: 'rows' })).toBe(true)
  })

  it('let the number colour name a colour of the palette', () => {
    const typst = styleToTypst(
      parseStyle('[element.footnote]\nnumber_color = "accent"\nmarker_style = "parens"').style,
    )
    expect(typst).toMatch(/footnote: \(.*marker_style: "parens"/s)
    expect(typst).toMatch(/footnote: \(.*number_color: rgb\(/s)
  })
})

describe('formulas', () => {
  it('keep what Typst does until a template says otherwise', () => {
    const eq = parseStyle('').style['equation']!
    expect(eq['math_font']).toBe('new_computer_modern')
    // The colour is the text's, as before.
    expect(eq['color']).toBe(parseStyle('').style['body']!['color'])
    expect(eq['number_color']).toBeNull()
    expect(eq['above']).toBeNull()
    expect(eq['below']).toBeNull()
  })

  it('take only the math fonts the app brings', () => {
    expect(PROPS['math_font']!.values).toEqual(['new_computer_modern', 'libertinus'])
    expect(parseStyle('[element.equation]\nmath_font = "Comic Sans"').problems).toHaveLength(1)
  })
})

describe('headings beside the text', () => {
  const of = (toml: string) => parseStyle(toml).style

  it('is said of each level, or of all of them at once', () => {
    const one = of('[element.heading_2]\nheading_place = "beside"')
    expect(one['heading_1']!['heading_place']).toBe('above')
    expect(one['heading_2']!['heading_place']).toBe('beside')
    const all = of(
      '[element.heading]\nheading_place = "beside"\n[element.heading_1]\nheading_place = "above"',
    )
    expect(all['heading_1']!['heading_place']).toBe('above')
    expect(all['heading_3']!['heading_place']).toBe('beside')
  })

  it('offers the column only once a level stands in it, and no space under a heading there', () => {
    expect(isShown('heading_column', { heading_place: 'above' })).toBe(false)
    expect(isShown('heading_column', { heading_place: 'beside' })).toBe(true)
    // For all headings the place is unset where the levels differ.
    expect(isShown('heading_column', { heading_place: null })).toBe(true)
    expect(isShown('below', { heading_place: 'beside' })).toBe(false)
    expect(isShown('below', { heading_place: 'above' })).toBe(true)
    expect(isShown('below', {})).toBe(true)
  })

  it('takes the column as a share of the page', () => {
    expect(checkValue(PROPS['heading_column']!, '20%', 'heading')).toBe('20%')
    expect(checkValue(PROPS['heading_place']!, 'below', 'heading_2')).toBeNull()
  })
})
