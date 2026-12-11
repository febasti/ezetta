import type { WorkList } from '../bib/lists'
import type { BibSource } from '../bib/sources'
import { shortFormOf } from '../bib/shortForm'
import { cslLibraryOf } from '../bib/sources'
import { collectCitations } from './collect'
import type { CiteRequest } from './format'
import { formatCitations, isNoteStyle, knowsType } from './format'
import type { DocumentCitations, SheetPlaces } from './marks'
import { passageForm } from './passage'

/**
 * The citations of a whole document, formatted by a citation style: what each sheet's copy for
 * the compiler gets in place of its citations, and the data the template sets them from.
 *
 * A citation style counts footnotes: "ebd." is said of the note before, "wie Anm. 3" names one.
 * So every footnote of the document has a number here, in the order of the text: those the writer
 * wrote, and those the style makes of the citations in the text.
 *
 * An export of some sheets is formatted as the whole document: the sheets that are left out count
 * for the first mention of a work, the footnotes, the numbers of a numbered style and the letters
 * after a year. Only the printed sheets get their citations, and the list has only their works.
 */

export interface CiteDocumentInput {
  /** The sheets of the document, in the order they are printed in. */
  sheets: readonly { path: string; text: string }[]
  /** The paths of the sheets that are printed, when not all are. */
  printed?: ReadonlySet<string>
  /** The literature files in their order; a text alone is BibTeX, one file or several. */
  bibliography: string | readonly BibSource[]
  /** The keys of the works the bibliography has. */
  works: ReadonlySet<string>
  style: string
  locales: Readonly<Record<string, string>>
  language: string
  /** The list of short forms is printed: its works are there, and not in the list of works. */
  shortFormsListed?: boolean
  /** The list of each work in a list of sources (`bib/lists.ts`): the list of works is in parts. */
  lists?: ReadonlyMap<string, WorkList>
}

export function citeDocument(input: CiteDocumentInput): DocumentCitations {
  const notes = isNoteStyle(input.style)
  const places = new Map<string, SheetPlaces>()
  const requests: CiteRequest[] = []
  const uncited: string[] = []
  const cited = new Set<string>()
  /** The works of the printed sheets, and the citations of the others. */
  const listed = new Set<string>()
  const leftOut = new Set<number>()
  // The citations first, to know the works: whether a citation makes a footnote depends on what
  // its works are (a passage in the sentence makes none).
  const collected = input.sheets.map((sheet) =>
    collectCitations(sheet.text, (key) => input.works.has(key)),
  )
  for (const found of collected)
    for (const cluster of found.clusters) for (const work of cluster.works) cited.add(work.key)
  const sources =
    typeof input.bibliography === 'string'
      ? [{ text: input.bibliography, format: 'bibtex' as const }]
      : input.bibliography
  const library = cslLibraryOf(sources, cited, input.language, {
    classic: knowsType(input.style, 'classic'),
  })
  const passages = new Set(
    library.items.filter((item) => shortFormOf(item) !== null).map((item) => item.id),
  )
  let unit = 0
  input.sheets.forEach((sheet, at) => {
    const printed = !input.printed || input.printed.has(sheet.path)
    const found = collected[at]!
    const here: SheetPlaces = { cites: [], notes: [], made: 0 }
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
        const cluster = found.clusters[event.cluster]!
        const { form, inText } = passageForm(
          cluster.form,
          cluster.works.map((work) => passages.has(work.key)),
        )
        // Only a name or a year, the work in full, a passage in the sentence, or nothing at all:
        // no note is made of it.
        const inline =
          inText || form === 'author' || form === 'year' || form === 'full' || form === 'none'
        unitOfCluster.set(event.cluster, notes && !inline ? (unit += 1) : 0)
        if (notes && !inline) here.made = (here.made ?? 0) + 1
      }
    }
    const labelled = new Set<number>()
    found.clusters.forEach((cluster, index) => {
      if (printed) for (const work of cluster.works) listed.add(work.key)
      if (cluster.form === 'none') {
        uncited.push(...cluster.works.map((work) => work.key))
        if (printed) here.cites.push({ from: cluster.from, to: cluster.to, index: null })
        return
      }
      const inNote = cluster.note !== null
      if (!printed) leftOut.add(requests.length)
      else if (inNote && !labelled.has(cluster.note!)) {
        labelled.add(cluster.note!)
        here.notes.push({
          at: found.notes[cluster.note!]!.to,
          unit: unitOfNote.get(cluster.note!)!,
        })
      }
      if (printed)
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
  })
  const formatted = formatCitations({
    style: input.style,
    locales: input.locales,
    language: input.language,
    items: library.items,
    cites: requests,
    uncited,
    unlisted: library.unlisted,
    ...(input.printed ? { listed } : {}),
    ...(input.shortFormsListed ? { shortFormsListed: true } : {}),
    ...(input.lists ? { lists: input.lists } : {}),
  })
  // A citation that is not printed has no text in the data.
  for (const index of leftOut) {
    const cite = formatted.cites[index]!
    formatted.cites[index] = { ...cite, lead: [], runs: [], work: null }
  }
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
