import { cslLibrary } from '../bib/csl'
import { collectCitations } from './collect'
import type { CiteRequest } from './format'
import { formatCitations, isNoteStyle } from './format'
import type { DocumentCitations, SheetPlaces } from './marks'

/**
 * The citations of a whole document, formatted by a citation style: what each sheet's copy for
 * the compiler gets in place of its citations, and the data the template sets them from.
 *
 * A citation style counts footnotes: "ebd." is said of the note before, "wie Anm. 3" names one.
 * So every footnote of the document has a number here, in the order of the text: those the writer
 * wrote, and those the style makes of the citations in the text.
 */

export interface CiteDocumentInput {
  /** The sheets that are printed, in the order they are printed in. */
  sheets: readonly { path: string; text: string }[]
  /** The literature files' text, one after the other. */
  bibliography: string
  /** The keys of the works the bibliography has. */
  works: ReadonlySet<string>
  style: string
  locales: Readonly<Record<string, string>>
  language: string
}

export function citeDocument(input: CiteDocumentInput): DocumentCitations {
  const notes = isNoteStyle(input.style)
  const places = new Map<string, SheetPlaces>()
  const requests: CiteRequest[] = []
  const uncited: string[] = []
  const cited = new Set<string>()
  let unit = 0
  for (const sheet of input.sheets) {
    const found = collectCitations(sheet.text, (key) => input.works.has(key))
    const here: SheetPlaces = { cites: [], notes: [] }
    // The writer's notes and the citations in the text, in the order of the text: each note, and
    // each citation the style makes a note of, is the next footnote.
    const unitOfNote = new Map<number, number>()
    const events = [
      ...found.notes.map((note, index) => ({ at: note.from, note: index, cluster: -1 })),
      ...found.clusters.flatMap((cluster, index) =>
        cluster.note === null ? [{ at: cluster.from, note: -1, cluster: index }] : [],
      ),
    ].sort((a, b) => a.at - b.at)
    const unitOfCluster = new Map<number, number>()
    for (const event of events) {
      if (event.note >= 0) unitOfNote.set(event.note, (unit += 1))
      else {
        const { form } = found.clusters[event.cluster]!
        // Only a name or a year, or nothing at all: no note is made of it.
        const inline = form === 'author' || form === 'year' || form === 'none'
        unitOfCluster.set(event.cluster, notes && !inline ? (unit += 1) : 0)
      }
    }
    const labelled = new Set<number>()
    found.clusters.forEach((cluster, index) => {
      for (const work of cluster.works) cited.add(work.key)
      if (cluster.form === 'none') {
        uncited.push(...cluster.works.map((work) => work.key))
        here.cites.push({ from: cluster.from, to: cluster.to, index: null })
        return
      }
      const inNote = cluster.note !== null
      if (inNote && !labelled.has(cluster.note!)) {
        labelled.add(cluster.note!)
        here.notes.push({
          at: found.notes[cluster.note!]!.to,
          unit: unitOfNote.get(cluster.note!)!,
        })
      }
      here.cites.push({
        from: cluster.from,
        to: cluster.to,
        index: requests.length,
        ...(cluster.label ? { label: cluster.works[0]!.key } : {}),
      })
      requests.push({
        works: cluster.works,
        form: cluster.form,
        unit: inNote ? unitOfNote.get(cluster.note!)! : unitOfCluster.get(index)!,
        inNote,
        led: cluster.led,
      })
    })
    places.set(sheet.path, here)
  }
  const library = cslLibrary(input.bibliography, cited, input.language)
  const formatted = formatCitations({
    style: input.style,
    locales: input.locales,
    language: input.language,
    items: library.items,
    cites: requests,
    uncited,
    unlisted: library.unlisted,
  })
  // A citation that ends a sentence itself ("… Was ist Aufklärung?", "S. 5 f.") takes the writer's
  // full stop behind it, which would be a second one.
  for (const sheet of input.sheets)
    for (const cite of places.get(sheet.path)?.cites ?? []) {
      if (cite.index === null || sheet.text[cite.to] !== '.') continue
      const { runs, note } = formatted.cites[cite.index]!
      if (!note && /[.?!]$/.test(runs.at(-1)?.t ?? '')) cite.to += 1
    }
  return { places, formatted }
}
