/**
 * Citation styles the export offers. The id is what `project.toml` stores; `typst` is the
 * name of the bundled CSL style that Typst knows.
 */
export interface CitationStyle {
  id: string
  typst: string
  /** Shown in the picker. */
  label: string
  /** The style puts its citations in footnotes. */
  notes?: boolean
  /**
   * For a style with footnotes: the file in `templates/` that sets a citation which already stands
   * in a footnote, as text. Without it the compiler makes a footnote in the footnote.
   */
  inFootnote?: string
}

export const CITATION_STYLES: readonly CitationStyle[] = [
  { id: 'apa-7', typst: 'apa', label: 'APA 7 (Autor, Jahr)' },
  { id: 'chicago-author-date', typst: 'chicago-author-date', label: 'Chicago (Autor, Jahr)' },
  {
    id: 'chicago-notes',
    typst: 'chicago-notes',
    label: 'Chicago (Fußnoten)',
    notes: true,
    inFootnote: 'chicago-notes-in-footnote.csl',
  },
  { id: 'harvard', typst: 'harvard-cite-them-right', label: 'Harvard' },
  { id: 'mla', typst: 'modern-language-association', label: 'MLA' },
  { id: 'ieee', typst: 'ieee', label: 'IEEE (Nummern)' },
  // Typst 0.15 calls it by the NLM name ("vancouver" still works, with a warning).
  { id: 'vancouver', typst: 'nlm-citation-sequence', label: 'Vancouver (Nummern)' },
  { id: 'nature', typst: 'nature', label: 'Nature (Nummern)' },
]

/**
 * In place of a style's id: the citation style is the one the template sets. Only a Typst template
 * sets one; with a template of the app it is read as an id the app does not know.
 */
export const TEMPLATE_STYLE = 'template'

/** The Typst style for a stored id; an id the app does not know falls back to APA. */
export const typstStyleFor = (id: string): string =>
  CITATION_STYLES.find((style) => style.id === id)?.typst ?? 'apa'

/** Whether the style for a stored id puts its citations in footnotes. */
export const isNoteStyle = (id: string): boolean =>
  CITATION_STYLES.find((style) => style.id === id)?.notes === true

/** The file for citations inside a footnote of a stored id, or null for a style that needs none. */
export const inFootnoteStyleOf = (id: string): string | null =>
  CITATION_STYLES.find((style) => style.id === id)?.inFootnote ?? null

/** All such files, which go along with the templates. */
export const IN_FOOTNOTE_STYLES: readonly string[] = CITATION_STYLES.flatMap((style) =>
  style.inFootnote ? [style.inFootnote] : [],
)

/**
 * The CSL file of a stored id in `templates/csl/`, for the trial in which the app formats the
 * citations itself (`core/cite/`): the compiler's name of the style, but for Chicago's notes.
 */
export const CSL_DIR = 'csl'
export const cslFileOf = (id: string): string => {
  const name = typstStyleFor(id)
  return `${name === 'chicago-notes' ? 'chicago-notes-bibliography' : name}.csl`
}
/** The language files of CSL that go along (`locales-de-DE.xml`). */
export const CSL_LOCALES: readonly string[] = ['de-DE', 'en-US', 'en-GB']

/**
 * A citation style of the project's own: a CSL file in the project's folder `styles/`, chosen by
 * the writer (from Zotero's styles, or the CSL repository). The profile names it by its path
 * there, where a style of the app's is named by its id. Such a style is formatted by the app
 * (`core/cite/`), never by the compiler.
 */
export const STYLES_DIR = 'styles'
export const styleFileOf = (id: string): string | null =>
  /^styles\/[^/\\]+\.csl$/i.test(id) && !id.includes('..') ? id : null

/** The largest style there is has a quarter of this. */
export const MAX_STYLE_BYTES = 2 * 1024 * 1024

const entities = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/**
 * Whether a text is a citation style the app can format with: a CSL style with a layout of its
 * own. A style that only names another one (most journals' styles: "as Chicago") has none and is
 * `dependent`.
 */
export function checkCslStyle(
  text: string,
): { ok: true; title: string } | { ok: false; problem: 'not_a_style' | 'dependent' } {
  if (!/<style\b[^>]*\bxmlns="http:\/\/purl\.org\/net\/xbiblio\/csl"/.test(text))
    return { ok: false, problem: 'not_a_style' }
  if (!/<citation\b/.test(text))
    return {
      ok: false,
      problem: /rel="independent-parent"/.test(text) ? 'dependent' : 'not_a_style',
    }
  const title = /<title>([^<]*)<\/title>/.exec(text)?.[1]?.trim() ?? ''
  return { ok: true, title: entities(title) }
}

/** A file name for a style in the project: the name it came with, kept to what every system takes. */
export function styleFileName(name: string, taken: readonly string[]): string {
  const base =
    name
      .replace(/\.csl$/i, '')
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 80) || 'style'
  const used = new Set(taken.map((entry) => entry.toLowerCase()))
  for (let n = 1; ; n += 1) {
    const file = `${base}${n === 1 ? '' : `-${n}`}.csl`
    if (!used.has(file.toLowerCase())) return file
  }
}
