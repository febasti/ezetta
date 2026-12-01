import { describe, expect, it } from 'vitest'
import { documentStyle, pageGeometry, paperCm, withPage } from './page'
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
    expect(g.capped).toBe(false)
  })

  it('counts a margin in em from the size of the text', () => {
    const g = pageGeometry(page('margin_inside = "4em"\nmargin_outside = "0"'))
    expect(g.inside).toBeCloseTo(4 * EM)
    expect(g.outside).toBe(0)
  })

  it('gives the sides what a longest line leaves, each its share', () => {
    const style = page(
      'paper = "a4"\nmargin_inside = "10%"\nmargin_outside = "20%"\nmeasure = "30em"',
    )
    const g = pageGeometry(style)
    expect(g.capped).toBe(true)
    expect(g.line).toBeCloseTo(30 * EM)
    expect(g.inside + g.outside + g.text).toBeCloseTo(21)
    // The outside margin was twice the inside one, and still is.
    expect(g.outside / g.inside).toBeCloseTo(2)
    // On a paper that leaves less room than the longest line, the margins are the template's.
    const small = pageGeometry(withPage(style, { paper: 'a5' }))
    expect(small.capped).toBe(false)
    expect(small.inside).toBeCloseTo(1.48)
    expect(small.outside).toBeCloseTo(2.96)
  })

  it('holds every column to the longest line', () => {
    const g = pageGeometry(
      page(
        'paper = "a4"\norientation = "landscape"\ncolumns = "2"\ncolumn_gap = "1cm"\nmargin_inside = "2cm"\nmargin_outside = "2cm"\nmeasure = "20em"',
      ),
    )
    expect(g.columns).toBe(2)
    expect(g.line).toBeCloseTo(20 * EM)
    expect(g.text).toBeCloseTo(40 * EM + 1)
    expect(g.inside).toBeCloseTo(g.outside)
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
})
