import { placeText } from '../cite/compose'
import { readSupplement } from '../cite/locator'
import { typstPieces } from '../cite/words'
import { citationOverview, scanCitations } from '../typst/citations'
import { parseTypst } from '../typst/parser'

/**
 * Where in a work the writer cites it: the pages (or verses, chapters, …) of its citations, as an
 * index of a book lists them. The sheets report only where a citation starts; what its brackets
 * say is read here, from the text, when the writer asks for it.
 */

/**
 * The place each citation names, for the citations of `doc` that start at `starts`, as it reads
 * ("S. 90–94"); empty for one that names none, and for one that is not there any more. `whole`
 * is for a passage, a work cited by a short form: all its brackets hold is its place.
 */
export function citedPlaces(doc: string, starts: readonly number[], whole: boolean): string[] {
  const ends = new Map(citationOverview(doc).spans.map(([, from, to]) => [from, to]))
  return starts.map((from) => {
    const to = ends.get(from)
    if (to === undefined) return ''
    const source = doc.slice(from, to)
    const supplement = scanCitations(parseTypst(source), source)[0]?.supplement ?? null
    return typstPieces(placeText(supplement, whole))
      .map((piece) => piece.t)
      .join('')
  })
}

/**
 * Places that follow each other as an index writes them: the word of their kind stands once, before
 * the first of them ("S. 42", "90–94", "Kap. 5"). An empty place ends the run.
 */
export function asIndex(places: readonly string[]): string[] {
  let before = ''
  return places.map((place) => {
    const { word = '', locator } = readSupplement(place)
    const follows = word !== '' && word === before && locator !== null
    before = place === '' ? '' : word
    return follows ? locator : place
  })
}
