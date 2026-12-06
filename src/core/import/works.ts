import { cslJsonToBib } from '../bib/cslJson'
import type { CslItem } from '../bib/csl'

/**
 * The works an imported document cites, added to the project's literature file. A key the project
 * has already keeps the project's work: the document's is left out and said. The file keeps what
 * it holds; CSL data is written again as a list (with the same works), a BibTeX file gets the new
 * entries at its end.
 */

export interface MergedWorks {
  /** The file's new text, or null when nothing is added. */
  text: string | null
  added: string[]
  /** Keys the project has already. */
  taken: string[]
}

/** A work's key, as the app reads it: `citation-key`, else `id`. */
const keyOf = (item: CslItem): string => {
  const key = item['citation-key']
  return typeof key === 'string' && key !== '' ? key : item.id
}

/**
 * The text of a literature file with `items` added. Null for CSL data that is not a list of works:
 * such a file is not written over.
 */
export function mergeWorks(
  text: string,
  format: 'csl-json' | 'bibtex',
  items: readonly CslItem[],
  known: ReadonlySet<string>,
): MergedWorks | null {
  const added: CslItem[] = []
  const taken: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const key = keyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    if (known.has(key)) taken.push(key)
    else added.push({ ...item, id: key })
  }
  if (added.length === 0) return { text: null, added: [], taken }
  if (format === 'bibtex') {
    const before = text.trimEnd()
    return {
      text: `${before}${before === '' ? '' : '\n\n'}${cslJsonToBib(added).trim()}\n`,
      added: added.map(keyOf),
      taken,
    }
  }
  let list: unknown = []
  if (text.replace(/^\uFEFF/, '').trim() !== '') {
    try {
      list = JSON.parse(text.replace(/^\uFEFF/, ''))
    } catch {
      return null
    }
  }
  if (!Array.isArray(list)) return null
  return {
    text: `${JSON.stringify([...(list as unknown[]), ...added], null, 2)}\n`,
    added: added.map(keyOf),
    taken,
  }
}
