/** The part of citeproc-js this app uses. The package has no types of its own. */
declare module 'citeproc' {
  export interface CiteprocSys {
    retrieveLocale(lang: string): string | false
    retrieveItem(id: string): unknown
  }
  export interface CitationItem {
    id: string
    locator?: string
    label?: string
    prefix?: string
    suffix?: string
  }
  export interface CitationData {
    citationID: string
    citationItems: CitationItem[]
    properties: {
      noteIndex: number
      mode?: 'composite' | 'author-only' | 'suppress-author'
      /** The works stay in the order they are given in; a style would sort them. */
      unsorted?: boolean
    }
  }
  export interface BibliographyParams {
    hangingindent?: number | boolean
    'second-field-align'?: string | false
    entryspacing?: number
    linespacing?: number
    maxoffset?: number
    entry_ids: string[][]
  }
  export class Engine {
    constructor(sys: CiteprocSys, style: string, lang?: string, forceLang?: boolean)
    opt: { development_extensions: Record<string, boolean> }
    rebuildProcessorState(
      citations: CitationData[],
      mode?: string,
      uncited?: string[],
    ): [id: string, noteIndex: number, text: string][]
    updateUncitedItems(ids: string[]): void
    setOutputFormat(mode: string): void
    makeBibliography(): [BibliographyParams, string[]] | false
  }
  export const Output: { Formats: Record<string, Record<string, unknown>> }
  const CSL: { Engine: typeof Engine; Output: typeof Output }
  export default CSL
}
