import { describe, expect, it } from 'vitest'
import { documentStyle, lengthIn, pageGeometry, paperCm, titleBoxGeometry, withPage } from './page'
import { checkPageSize } from './paper'
import { parseStyle } from './style'

const styleOf = (toml: string) => parseStyle(toml).style

describe('the paper of a document', () => {
  const roman = styleOf(
    '[element.page]\npaper = "custom"\npage_width = "12.5cm"\npage_height = "20.5cm"\nfacing = "facing"',
  )

  it('is the one the template was drawn for until the setup names another', () => {
    expect(paperCm(withPage(roman, {})['page']!)).toEqual([12.5, 20.5])
    expect(withPage(roman, {})['page']!['facing']).toBe('facing')
  })

  it('is a named paper, upright unless the setup says across', () => {
    expect(paperCm(withPage(roman, { paper: 'a4' })['page']!)).toEqual([21, 29.7])
    expect(paperCm(withPage(roman, { paper: 'a4', orientation: 'landscape' })['page']!)).toEqual([
      29.7, 21,
    ])
    // A template drawn across does not turn a paper the setup names.
    const across = styleOf('[element.page]\npaper = "a4"\norientation = "landscape"')
    expect(paperCm(withPage(across, { paper: 'a5' })['page']!)).toEqual([14.8, 21])
  })

  it('is one of its own size only with a width and a height a page can have', () => {
    const own = withPage(roman, { paper: 'custom', pageWidth: '148mm', pageHeight: '8in' })
    expect(paperCm(own['page']!)[0]).toBeCloseTo(14.8)
    expect(paperCm(own['page']!)[1]).toBeCloseTo(20.32)
    for (const bad of [
      { paper: 'custom' },
      { paper: 'custom', pageWidth: '14cm' },
      { paper: 'custom', pageWidth: '14cm', pageHeight: '2cm' },
      { paper: 'custom', pageWidth: '14cm', pageHeight: '20em' },
      { paper: 'a7' },
    ])
      expect(paperCm(withPage(roman, bad)['page']!), JSON.stringify(bad)).toEqual([12.5, 20.5])
  })

  it('has single or facing pages as the setup says', () => {
    expect(withPage(roman, { facing: 'single' })['page']!['facing']).toBe('single')
    expect(withPage(roman, { paper: 'a4' })['page']!['facing']).toBe('facing')
  })

  it('leaves the template as it is', () => {
    withPage(roman, { paper: 'a4', facing: 'single' })
    expect(roman['page']!['paper']).toBe('custom')
    expect(roman['page']!['facing']).toBe('facing')
  })

  it("is set together with the document's own hyphenation", () => {
    const style = documentStyle(roman, { paper: 'a5', hyphenate: false })
    expect(style['page']!['paper']).toBe('a5')
    expect(style['body']!['hyphenate']).toBe(false)
    expect(documentStyle(roman, {})['body']!['hyphenate']).toBe(roman['body']!['hyphenate'])
  })

  it('reads a size as typed: a comma, a space, and only lengths from 5 cm to 1.2 m', () => {
    expect(checkPageSize('14,8 cm')).toBe('14.8cm')
    expect(checkPageSize('210mm')).toBe('210mm')
    expect(checkPageSize('8.5in')).toBe('8.5in')
    expect(checkPageSize('4.9cm')).toBeNull()
    expect(checkPageSize('121cm')).toBeNull()
    expect(checkPageSize('20em')).toBeNull()
    expect(checkPageSize('50%')).toBeNull()
    expect(checkPageSize('')).toBeNull()
  })
})

describe('where the text stands on the page', () => {
  const page = (values: string, rest = '') =>
    styleOf(`[element.body]\nsize = "10pt"\n[element.page]\n${values}\n${rest}`)
  const EM = (10 * 2.54) / 72

  it('takes a margin as a length or as a share of the page', () => {
    const g = pageGeometry(
      page(
        'paper = "a4"\nmargin_top = "10%"\nmargin_bottom = "3cm"\nmargin_inside = "20%"\nmargin_outside = "10mm"',
      ),
    )
    expect(g.top).toBeCloseTo(2.97)
    expect(g.bottom).toBeCloseTo(3)
    expect(g.inside).toBeCloseTo(4.2)
    expect(g.outside).toBeCloseTo(1)
    expect(g.text).toBeCloseTo(21 - 4.2 - 1)
  })

  it('counts a margin in em from the size of the text', () => {
    const g = pageGeometry(page('margin_inside = "4em"\nmargin_outside = "0"'))
    expect(g.inside).toBeCloseTo(4 * EM)
    expect(g.outside).toBe(0)
  })

  it('keeps a margin that is a share on every paper, and a longest line of an earlier version is none', () => {
    const style = page(
      'paper = "a4"\nmargin_inside = "10%"\nmargin_outside = "20%"\nmeasure = "30em"',
    )
    const g = pageGeometry(style)
    expect(g.inside).toBeCloseTo(2.1)
    expect(g.outside).toBeCloseTo(4.2)
    expect(g.line).toBeCloseTo(21 * 0.7)
    const small = pageGeometry(withPage(style, { paper: 'a5' }))
    expect(small.inside).toBeCloseTo(1.48)
    expect(small.outside).toBeCloseTo(2.96)
    const large = pageGeometry(withPage(style, { paper: 'a3' }))
    expect(large.line).toBeCloseTo(29.7 * 0.7)
  })

  it('shares the text’s width among the columns, a gap between them', () => {
    const g = pageGeometry(
      page(
        'paper = "a4"\norientation = "landscape"\ncolumns = "2"\ncolumn_gap = "1cm"\nmargin_inside = "2cm"\nmargin_outside = "2cm"',
      ),
    )
    expect(g.columns).toBe(2)
    expect(g.text).toBeCloseTo(29.7 - 4)
    expect(g.line).toBeCloseTo((29.7 - 4 - 1) / 2)
  })

  it('leaves room for the binding and for notes beside the text', () => {
    const style = page(
      'paper = "a4"\nmargin_inside = "2cm"\nmargin_outside = "2cm"',
      '[element.footnote]\nplacement = "margin"\nmargin_width = "20%"\nmargin_gap = "5mm"',
    )
    const g = pageGeometry(style, '1cm')
    expect(g.binding).toBe(1)
    expect(g.notes).toBeCloseTo(4.2 + 0.5)
    expect(g.text).toBeCloseTo(21 - 2 - 2 - 1 - 4.7)
    // Notes stand beside the text only with one column.
    const columns = pageGeometry({ ...style, page: { ...style['page'], columns: '2' } })
    expect(columns.notes).toBe(0)
  })

  it('keeps a tenth of the page for the text: margins that would leave less give way in proportion', () => {
    // Two halves of the page in each direction leave no text area at all.
    const none = pageGeometry(
      page(
        'paper = "a4"\nmargin_top = "50%"\nmargin_bottom = "50%"\nmargin_inside = "50%"\nmargin_outside = "50%"',
      ),
    )
    expect(none.top).toBeCloseTo(29.7 * 0.45)
    expect(none.bottom).toBeCloseTo(29.7 * 0.45)
    expect(none.inside).toBeCloseTo(21 * 0.45)
    expect(none.outside).toBeCloseTo(21 * 0.45)
    expect(none.text).toBeCloseTo(2.1)
    // More than the page: each margin keeps its share of what the margins may take.
    const over = pageGeometry(
      page(
        'paper = "a4"\nmargin_top = "90%"\nmargin_bottom = "30%"\nmargin_inside = "12cm"\nmargin_outside = "24cm"',
      ),
    )
    expect(over.top).toBeCloseTo(29.7 * 0.9 * 0.75)
    expect(over.bottom).toBeCloseTo(29.7 * 0.9 * 0.25)
    expect(over.inside).toBeCloseTo((21 * 0.9) / 3)
    expect(over.outside).toBeCloseTo((21 * 0.9 * 2) / 3)
    expect(over.text).toBeCloseTo(2.1)
  })

  it('leaves margins alone that leave the text more than a tenth of the page', () => {
    const g = pageGeometry(
      page(
        'paper = "a4"\nmargin_top = "44%"\nmargin_bottom = "44%"\nmargin_inside = "58%"\nmargin_outside = "30%"',
      ),
    )
    expect(g.top).toBe(lengthIn('44%', 29.7, EM))
    expect(g.bottom).toBe(lengthIn('44%', 29.7, EM))
    expect(g.inside).toBe(lengthIn('58%', 21, EM))
    expect(g.outside).toBe(lengthIn('30%', 21, EM))
    expect(g.text).toBeCloseTo(21 * 0.12)
  })

  it("keeps half of the text's width for the columns: a gap that would take more is that half", () => {
    const sides = 'paper = "a4"\nmargin_inside = "2cm"\nmargin_outside = "2cm"\ncolumns = "2"'
    const whole = pageGeometry(page(`${sides}\ncolumn_gap = "100%"`))
    expect(whole.text).toBeCloseTo(17)
    expect(whole.gap).toBeCloseTo(8.5)
    expect(whole.line).toBeCloseTo(4.25)
    const three = pageGeometry(page(`${sides.replace('"2"', '"3"')}\ncolumn_gap = "12cm"`))
    expect(three.gap).toBeCloseTo(17 / 4)
    expect(three.line).toBeCloseTo(17 / 6)
    // A gap that leaves the columns more is as it is written.
    expect(pageGeometry(page(`${sides}\ncolumn_gap = "0.8cm"`)).gap).toBeCloseTo(0.8)
  })

  it('gives headings beside the text a column, outside in a book unless the notes stand there', () => {
    const sides = 'margin_inside = "10%"\nmargin_outside = "10%"'
    const beside =
      '\n[element.heading]\nheading_column = "20%"\nheading_column_gap = "1cm"\n[element.heading_2]\nheading_place = "beside"'
    const notes =
      '\n[element.footnote]\nplacement = "margin"\nmargin_width = "4cm"\nmargin_gap = "0"'
    const single = pageGeometry(page(`facing = "single"\n${sides}${beside}`))
    expect(single.headings).toBeCloseTo(5.2)
    expect(single.text).toBeCloseTo(21 * 0.8 - 5.2)
    expect(single.headingsOutside).toBe(false)
    expect(pageGeometry(page(`facing = "facing"\n${sides}${beside}`)).headingsOutside).toBe(true)
    const both = pageGeometry(page(`facing = "facing"\n${sides}${beside}${notes}`))
    expect(both.headingsOutside).toBe(false)
    expect(both.text).toBeCloseTo(21 * 0.8 - 5.2 - 4)
    // Columns of text have no room beside them, and headings above the text need none.
    expect(pageGeometry(page(`columns = "2"\n${sides}${beside}`)).headings).toBe(0)
    expect(pageGeometry(page(sides)).headings).toBe(0)
  })

  it('counts the notes beside the text with the margins that give way, and keeps the binding', () => {
    const g = pageGeometry(
      page(
        'paper = "a4"\nmargin_inside = "30%"\nmargin_outside = "30%"',
        '[element.footnote]\nplacement = "margin"\nmargin_width = "50%"\nmargin_gap = "10%"',
      ),
      '2.1cm',
    )
    // The margins and the notes ask for 120 % of the page; they may take 80 %, the binding 10 %.
    expect(g.binding).toBe(2.1)
    expect(g.inside).toBeCloseTo((21 * 0.3 * 2) / 3)
    expect(g.outside).toBeCloseTo((21 * 0.3 * 2) / 3)
    expect(g.notes).toBeCloseTo((21 * 0.6 * 2) / 3)
    expect(g.text).toBeCloseTo(2.1)
  })
})

describe('the box of the title page', () => {
  const PAGE =
    '[element.page]\npaper = "a4"\nmargin_top = "10%"\nmargin_bottom = "3cm"\nmargin_inside = "20%"\nmargin_outside = "10mm"\n'
  const box = (values = '', binding: string | null = null) =>
    titleBoxGeometry(styleOf(`${PAGE}[element.title_page]\n${values}`), binding)

  it('is the text area until the template says how far it is from the page’s edges', () => {
    const g = box()
    expect([g.top, g.bottom, g.inside, g.outside].map((n) => Number(n.toFixed(2)))).toEqual([
      2.97, 3, 4.2, 1,
    ])
    expect(g.text).toBeCloseTo(21 - 4.2 - 1)
  })

  it('takes each distance as a length or a share of the page, down to nothing', () => {
    const g = box(
      'margin_top = "0%"\nmargin_bottom = "5%"\nmargin_inside = "0"\nmargin_outside = "2cm"',
    )
    expect(g.top).toBe(0)
    expect(g.bottom).toBeCloseTo(1.485)
    expect(g.inside).toBe(0)
    expect(g.outside).toBe(2)
    // A distance below nothing is nothing.
    expect(box('margin_top = "-2cm"').top).toBe(0)
  })

  it('keeps clear of the binding, and has no column of notes and one column', () => {
    const style = styleOf(
      `${PAGE}columns = "2"\n[element.footnote]\nplacement = "margin"\nmargin_width = "20%"\n[element.title_page]\nmargin_inside = "0%"\nmargin_outside = "0%"`,
    )
    const g = titleBoxGeometry(style, '1cm')
    expect(g.binding).toBe(1)
    expect(g.notes).toBe(0)
    expect(g.columns).toBe(1)
    expect(g.text).toBeCloseTo(20)
  })

  it('is the text area in a direction where it would leave less than a fifth of the page', () => {
    const narrow = box('margin_inside = "50%"\nmargin_outside = "31%"\nmargin_top = "40%"')
    expect(narrow.inside).toBeCloseTo(4.2)
    expect(narrow.outside).toBeCloseTo(1)
    // Down, the box is still a good share of the page: it is kept.
    expect(narrow.top).toBeCloseTo(11.88)
    const low = box('margin_top = "45%"\nmargin_bottom = "45%"')
    expect(low.top).toBeCloseTo(2.97)
    expect(low.bottom).toBeCloseTo(3)
  })
})
