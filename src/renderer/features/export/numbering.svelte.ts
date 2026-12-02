import { DEFAULT_CAPTION_SEPARATORS, DEFAULT_HEADING_NUMBERING } from '@core/export/numbering'
import type {
  CaptionKind,
  CaptionSeparator,
  CaptionSeparators,
  HeadingNumbering,
  SupplementOverrides,
} from '@core/export/numbering'
import { supplementsFor } from '@core/typst/targets'

/**
 * What the export's template says about the words and numbers of references, for the chips and the
 * captions of figures, tables and listings in the text: they say what the PDF prints, so they follow
 * the template of the saved export profile: how headings are numbered, what things are called, and
 * the mark after the number of each kind of caption. Read again when a project opens, after an export (which saves
 * the profile) and after the template editor closes.
 */
class HeadingNumberingStore {
  current = $state.raw<HeadingNumbering>(DEFAULT_HEADING_NUMBERING)
  supplements = $state.raw<SupplementOverrides>({})
  captionSeparators = $state.raw<CaptionSeparators>(DEFAULT_CAPTION_SEPARATORS)
  /** The paper of the document in centimetres: a picture over a whole page is drawn in its shape. */
  page = $state.raw<{ width: number; height: number }>(A4)

  async refresh(): Promise<void> {
    // Not through `call`: a failure here must not show an error for something the writer did not ask for.
    const result = await window.api.export.numbering({})
    if (!result.ok) return this.reset()
    const { formats, depth, separator, supplements, captionSeparators, page } = result.value
    this.current = { formats, depth, separator }
    this.supplements = supplements
    this.captionSeparators = captionSeparators
    if (page.width !== this.page.width || page.height !== this.page.height) this.page = page
  }

  reset(): void {
    this.current = DEFAULT_HEADING_NUMBERING
    this.supplements = {}
    this.captionSeparators = DEFAULT_CAPTION_SEPARATORS
    this.page = A4
  }

  /** The word before the number of a caption in the text: the template's, else the language's own. */
  captionSupplement(kind: 'fig' | 'tbl', language: string): string {
    return this.supplements[kind] ?? supplementsFor(language)[kind]
  }

  /** The visible mark after the number of a caption in the text: the colon of "Abbildung 1:". */
  captionMark(kind: CaptionKind): string {
    return CAPTION_MARKS[this.captionSeparators[kind]]
  }
}

/** The paper every template of the app is drawn for. */
const A4 = { width: 21, height: 29.7 }

export const headingNumbering = new HeadingNumberingStore()

const CAPTION_MARKS: Record<CaptionSeparator, string> = {
  colon: ':',
  period: '.',
  dash: ' –',
  space: '',
}
