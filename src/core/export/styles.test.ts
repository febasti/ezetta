import { describe, expect, it } from 'vitest'
import { checkCslStyle, styleFileName, styleFileOf } from './styles'

const STYLE =
  '<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0"><info><title>Mein Stil &amp; Co.</title></info><citation><layout/></citation></style>'

describe('a citation style of the project’s own', () => {
  it('is named by its path in the project’s folder of styles', () => {
    expect(styleFileOf('styles/mein-stil.csl')).toBe('styles/mein-stil.csl')
    expect(styleFileOf('apa-7')).toBeNull()
    expect(styleFileOf('styles/../project.csl')).toBeNull()
    expect(styleFileOf('styles/a/b.csl')).toBeNull()
    expect(styleFileOf('/etc/x.csl')).toBeNull()
  })

  it('is a CSL style with a layout of its own', () => {
    expect(checkCslStyle(STYLE)).toEqual({ ok: true, title: 'Mein Stil & Co.' })
    expect(checkCslStyle('<html></html>')).toEqual({ ok: false, problem: 'not_a_style' })
    expect(
      checkCslStyle(
        '<style xmlns="http://purl.org/net/xbiblio/csl"><info><link href="x" rel="independent-parent"/></info></style>',
      ),
    ).toEqual({ ok: false, problem: 'dependent' })
  })

  it('gets a file name every system takes, and no name that is taken', () => {
    expect(styleFileName('Universität Freiburg (Geschichte).csl', [])).toBe(
      'Universitat-Freiburg-Geschichte.csl',
    )
    expect(styleFileName('apa.csl', ['APA.csl', 'apa-2.csl'])).toBe('apa-3.csl')
    expect(styleFileName('….csl', [])).toBe('style.csl')
  })
})
