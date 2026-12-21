import type { CslItem } from '../../bib/csl'
import { formatCitations, isNoteStyle } from '../../cite/format'
import type { Run } from '../../cite/format'

/**
 * The citation in the export dialog's sample, as a citation style sets it: the sample shows what a
 * file will hold, so its citation is the style's own and not a drawing of one. The sentence around
 * it, and its forms as keys and commands, are the dialog's (`features/pandoc/PandocSample.svelte`).
 */

/** The work the sample cites, at this page. */
export const SAMPLE_KEY = 'flick2019'
export const SAMPLE_PAGE = '42'

const WORK: CslItem = {
  id: SAMPLE_KEY,
  type: 'book',
  title: 'Qualitative Sozialforschung',
  author: [{ family: 'Flick', given: 'Uwe' }],
  issued: { 'date-parts': [[2019]] },
  publisher: 'Rowohlt',
  'publisher-place': 'Reinbek',
}

export interface SampleCitation {
  /** The style sets it in a footnote. */
  note: boolean
  runs: Run[]
}

export function sampleCitation(options: {
  /** The citation style, a CSL file's text. */
  style: string
  locales: Readonly<Record<string, string>>
  language: string
}): SampleCitation {
  const place = `${options.language.startsWith('de') ? 'S.' : 'p.'} ${SAMPLE_PAGE}`
  const formatted = formatCitations({
    ...options,
    items: [WORK],
    cites: [
      {
        works: [{ key: SAMPLE_KEY, supplement: place, prefix: '' }],
        form: null,
        unit: isNoteStyle(options.style) ? 1 : 0,
        inNote: false,
        led: false,
      },
    ],
  })
  const cite = formatted.cites[0]
  return { note: cite?.note === true, runs: [...(cite?.lead ?? []), ...(cite?.runs ?? [])] }
}
