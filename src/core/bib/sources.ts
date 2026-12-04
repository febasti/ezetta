import type { CslItem, CslLibrary } from './csl'
import { cslLibrary } from './csl'
import { cslJsonToBib, isCslJsonPath, parseCslJson } from './cslJson'

/**
 * The literature files of a project are of two kinds: BibTeX (or BibLaTeX), and CSL data
 * (CSL-JSON). Here they are told apart and read as one library, in their order: a key that an
 * earlier file has is that file's work.
 */

export interface BibSource {
  text: string
  format: 'bibtex' | 'csl-json'
}

/** The kind of a literature file, by its name. */
export const formatOfPath = (path: string): BibSource['format'] =>
  isCslJsonPath(path) ? 'csl-json' : 'bibtex'

/** A literature file as BibTeX: itself, or its works written as BibTeX. */
export const bibTextOf = (source: BibSource): string =>
  source.format === 'csl-json' ? cslJsonToBib(parseCslJson(source.text).items) : source.text

/**
 * The works with these keys as CSL data, from all the files. A work of a CSL-JSON file is taken as
 * it is. BibTeX files that follow one another are read as one text, so that an entry can name its
 * parent (`crossref`) in the file beside it.
 * A classical work is CSL's `classic` unless `classic` is false (see `cslLibrary`).
 */
export function cslLibraryOf(
  sources: readonly BibSource[],
  keys: ReadonlySet<string>,
  language: string,
  options: { classic?: boolean } = {},
): CslLibrary {
  const items: CslItem[] = []
  const unlisted = new Set<string>()
  const seen = new Set<string>()
  const take = (item: CslItem): boolean => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    items.push(item)
    return true
  }
  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i]!
    if (source.format === 'csl-json') {
      for (const item of parseCslJson(source.text).items)
        if (keys.has(item.id))
          take(
            options.classic === false && item.type === 'classic' ? { ...item, type: 'book' } : item,
          )
      continue
    }
    const texts = [source.text]
    while (sources[i + 1]?.format === 'bibtex') texts.push(sources[(i += 1)]!.text)
    const library = cslLibrary(texts.join('\n\n'), keys, language, options)
    for (const item of library.items)
      if (take(item) && library.unlisted.has(item.id)) unlisted.add(item.id)
  }
  return { items, unlisted }
}
