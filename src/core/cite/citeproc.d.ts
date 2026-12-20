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
    /** The work without its author; a citation's `mode` says so of its first work only. */
    'suppress-author'?: boolean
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
    /** The citations it was given, by their id, each with its works in the style's order. */
    registry: {
      citationreg: {
        citationById: Record<string, { sortedItems: [unknown, CitationItem][] } | undefined>
      }
    }
    rebuildProcessorState(
      citations: CitationData[],
      mode?: string,
      uncited?: string[],
    ): [id: string, noteIndex: number, text: string][]
    updateUncitedItems(ids: string[]): void
    setOutputFormat(mode: string): void
    /**
     * The list of works; with `select`, only the works whose variable `field` is `value` (each
     * condition must hold), sorted and set by the style as a list of their own.
     */
    makeBibliography(bibsection?: {
      select?: { field: string; value: string }[]
    }): [BibliographyParams, string[]] | false
  }
  export const Output: { Formats: Record<string, Record<string, unknown>> }
  /** An element of a style as the processor reads it. */
  export interface XmlNode {
    name: string
    attrs: Record<string, string>
    children: (XmlNode | string)[]
  }
  /** A style that was read, and the processor's ways through it. */
  export class XmlJSON {
    constructor(style: XmlNode)
    dataObj: XmlNode
    /** Every element of that name in `node` and below it, in the style's order; with `value`, only those whose `name` attribute is it. */
    getNodesByName(
      node: XmlNode | undefined,
      name: string,
      value?: string,
      into?: XmlNode[],
    ): XmlNode[]
  }
  export function parseXml(text: string): XmlNode
  const CSL: {
    Engine: typeof Engine
    Output: typeof Output
    XmlJSON: typeof XmlJSON
    parseXml: typeof parseXml
  }
  export default CSL
}
