import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CITATION_STYLES, CSL_DIR, CSL_LOCALES, cslFileOf } from '@core/export/styles'
import { sampleCitation } from '@core/export/pandoc/sample'

const read = (file: string): string => readFileSync(join('templates', file), 'utf8')
const locales = Object.fromEntries(
  CSL_LOCALES.map((name) => [name, read(join(CSL_DIR, `locales-${name}.xml`))]),
)
const cited = (id: string, language = 'de') => {
  const { note, runs } = sampleCitation({
    style: read(join(CSL_DIR, cslFileOf(id))),
    locales,
    language,
  })
  return { note, text: runs.map((run) => run.t).join('') }
}

describe('sampleCitation', () => {
  it('cites the sample as the style does', () => {
    expect(cited('apa-7')).toEqual({ note: false, text: '(Flick, 2019, S. 42)' })
    expect(cited('apa-7', 'en')).toEqual({ note: false, text: '(Flick, 2019, p. 42)' })
    expect(cited('ieee').text).toMatch(/^\[1/)
    // A style with footnotes sets the whole work there.
    const note = cited('chicago-notes')
    expect(note.note).toBe(true)
    expect(note.text).toContain('Qualitative Sozialforschung')
  })

  it('has a citation for every style the app offers', () => {
    for (const { id } of CITATION_STYLES) expect(cited(id).text, id).not.toBe('')
  })
})
