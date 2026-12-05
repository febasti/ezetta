/**
 * What the export dialog's preview knows about its pages besides their pictures: the size of each
 * page, so the column has its full length before a picture is loaded and can be zoomed, and where
 * each heading of the contents stands, for the outline beside the pages.
 */

/** A page's size in points, as the compiler set it. */
export interface PageSize {
  width: number
  height: number
}

/** A heading of the document as the contents list it: on which page and how far down it stands. */
export interface OutlineEntry {
  level: number
  /** The number the template prints, null for a heading without one. */
  number: string | null
  text: string
  /** The page, counted from 1 as the pictures are. */
  page: number
  /** From the top of the page, in points. */
  y: number
}

/** The size of a page from the start of its SVG file: the `viewBox`, in points. */
export function svgPageSize(head: string): PageSize | null {
  const box = /<svg\b[^>]*?\bviewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(
    head,
  )
  if (!box) return null
  const width = Number(box[1])
  const height = Number(box[2])
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * Typst code that lists the headings of the compiled document, as `typst eval --in` gives it: the ones
 * the contents list (a heading with `outlined: false`, such as the contents' own title, is left
 * out), their number as the template prints it, their text without notes and citations, and where
 * they stand.
 */
export const OUTLINE_QUERY = `{
  let plain(it) = if it == none { "" } else if type(it) == str { it } else if type(it) != content { str(it) } else if it.func() in (footnote, cite, ref, metadata, label) { "" } else if it.func() == math.equation { "…" } else if it.func() == smartquote { if it.double { "\\"" } else { "'" } } else if it.func() == linebreak or it == [ ] { " " } else if it.has("text") { plain(it.text) } else if it.has("children") { it.children.fold("", (all, child) => all + plain(child)) } else if it.has("child") { plain(it.child) } else if it.has("body") { plain(it.body) } else { "" }
  query(heading).filter(h => h.outlined).map(h => {
    let at = h.location().position()
    let number = if h.numbering == none { none } else { numbering(h.numbering, ..counter(heading).at(h.location())) }
    (level: h.level, number: if number == none { none } else { plain(number) }, text: plain(h.body), page: at.page, y: at.y.pt())
  })
}`

/** Longest text kept of a heading: the outline shows one line. */
const MAX_TEXT = 300

const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json) as unknown
  } catch {
    return null
  }
}

/** The outline from what `typst eval` printed; entries on pages the preview does not have are dropped, and anything unreadable gives none. */
export function parseOutline(json: string, pages: number): OutlineEntry[] {
  return outlineOf(parsed(json), pages)
}

function outlineOf(value: unknown, pages: number): OutlineEntry[] {
  if (!Array.isArray(value)) return []
  const out: OutlineEntry[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const { level, number, text, page, y } = item as Record<string, unknown>
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) continue
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > pages) continue
    if (typeof y !== 'number' || !Number.isFinite(y)) continue
    if (typeof text !== 'string') continue
    const words = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
    const shown = typeof number === 'string' ? number.trim().slice(0, 40) : ''
    out.push({
      level: Math.min(level, 6),
      number: shown === '' ? null : shown,
      text: words,
      page,
      y: Math.max(0, y),
    })
  }
  return out
}

/**
 * Where an element of the template stands in the compiled document: the page (from 1) and the point
 * on it, in points from its top left corner. The point of something in a line (a footnote's mark, a
 * citation) is its start on the baseline; that of a block (a heading, a table) its top left corner.
 */
export interface Place {
  page: number
  x: number
  y: number
  inline: boolean
}

/**
 * The elements of a template whose places in the document are listed, so the template editor can
 * count them and lead to each: the ones a document has here and there. What is on every page (the
 * header, the page number), what there is once at a known place (the title page) and what is a part
 * of another (a caption) has none.
 */
export const PLACED_ELEMENTS = [
  'heading',
  'heading_1',
  'heading_2',
  'heading_3',
  'heading_4',
  'initial',
  'list',
  'terms',
  'quote_inline',
  'quote',
  'epigraph',
  'translation',
  'divider',
  'figure',
  'table',
  'references',
  'citations',
  'footnote',
  'contents',
  'list_of_short_forms',
  'bibliography',
  'code',
  'code_inline',
  'equation',
  'link',
  'highlight',
] as const

/**
 * Typst code that lists the places of those elements in the compiled document, as `typst eval --in`
 * gives it: for each element a list of `(page, x, y, inline)`, in the order of the text.
 *
 * - What the engine draws anew from an element (a table, a term list) is found twice at one point:
 *   `apart` keeps one of them. Not among the block quotes, where a translation has no room of its
 *   own and so stands at the point of what follows it.
 * - A list in a list is a part of it, and an image in a figure is the figure: `outer` leaves out
 *   what the one before holds. A list in a list is not an element of its own in what is written (its
 *   items stand in the item above), so `runs` counts the rows of items. A figure that the engine
 *   sets from edge to edge of the paper holds its image where it cannot be read (in a `context`,
 *   which asks for the side of the page): such a body counts as one image.
 * - A translation is set with its original, so it stands where the block quote before it does.
 * - A heading below the fourth level is set as the fourth; a link to a place in the text is a
 *   reference, as a reference with no element is a citation; the ground of code in the text is a
 *   highlight the engine makes, not one of the writer's.
 * - Citations the app formatted itself are marks in the text (`<ezetta-cite>`), and their list of
 *   works is one (`<ezetta-works>`), see `cite/marks.ts`.
 */
export const PLACES_QUERY = `{
  let at(it) = { let p = it.location().position(); (p.page, p.x.pt(), p.y.pt()) }
  let apart(found) = { let out = (); for it in found { if out.len() == 0 or at(out.last()) != at(it) { out.push(it) } }; out }
  let items = (list.item, enum.item)
  let gaps = ([ ].func(), parbreak)
  let runs(it) = if type(it) != content { 0 } else if it.func() in items { 1 + runs(it.body) } else if it.func() in (list, enum) { 1 + it.children.map(c => if type(c) == content and c.has("body") { runs(c.body) } else { runs(c) }).sum(default: 0) } else if it.has("children") { let n = 0; let last = none; for c in it.children { if type(c) == content and c.func() in items { if c.func() != last { n += 1 }; last = c.func(); n += runs(c.body) } else if type(c) != content or c.func() not in gaps { last = none; n += runs(c) } }; n } else if it.has("body") { runs(it.body) } else if it.has("child") { runs(it.child) } else if it.has("description") { runs(it.description) } else { 0 }
  let contextual = (context none).func()
  let images(it) = if type(it) != content { 0 } else if it.func() == image or it.func() == contextual { 1 } else if it.has("children") { it.children.map(images).sum(default: 0) } else if it.has("body") { images(it.body) } else if it.has("child") { images(it.child) } else { 0 }
  let outer(found, kinds, holds) = { let out = (); let skip = 0; for it in apart(found) { if skip > 0 and it.func() in kinds { skip -= 1 } else { out.push(it); skip += holds(it) } }; out }
  let block(found) = apart(found).map(it => at(it) + (false,))
  let inline(found) = apart(found).map(it => at(it) + (true,))
  let marked(it) = it.at("label", default: none)
  let quotes = query(quote.where(block: true))
  (
    heading: block(query(heading)),
    heading_1: block(query(heading.where(level: 1))),
    heading_2: block(query(heading.where(level: 2))),
    heading_3: block(query(heading.where(level: 3))),
    heading_4: block(query(heading).filter(h => h.level >= 4)),
    initial: block(query(<ezetta-initial>)),
    list: block(outer(query(selector(list).or(enum)), (list, enum), it => runs(it) - 1)),
    terms: block(query(terms)),
    quote_inline: inline(query(quote.where(block: false))),
    quote: block(quotes.filter(q => marked(q) not in (<epigraph>, <translation>))),
    epigraph: block(quotes.filter(q => marked(q) == <epigraph>)),
    translation: block(quotes.enumerate().filter(((i, q)) => marked(q) == <translation>).map(((i, q)) => quotes.at(calc.max(i - 1, 0)))),
    divider: block(query(<divider>)),
    figure: block(outer(query(selector(figure.where(kind: image)).or(image)), (image,), it => if it.func() == figure { images(it.body) } else { 0 })),
    table: block(query(table)),
    references: inline(query(selector(ref).or(link)).filter(r => if r.func() == ref { r.element != none } else { type(r.dest) == label })),
    citations: inline(query(selector(cite).or(<ezetta-cite>))),
    footnote: inline(query(footnote)),
    contents: block(query(outline)),
    list_of_short_forms: block(query(<ezetta-short-forms>)),
    bibliography: block(query(selector(bibliography).or(<ezetta-works>))),
    code: block(query(raw.where(block: true))),
    code_inline: inline(query(raw.where(block: false))),
    equation: apart(query(math.equation)).map(e => at(e) + (not e.block,)),
    link: inline(query(link).filter(l => type(l.dest) == str)),
    highlight: inline(query(highlight).filter(h => not (type(h.body) == content and h.body.func() == raw))),
  )
}`

/** Both at once, so the document is laid out once for them: `(outline: …, places: …)`. */
export const PAGES_QUERY = `(outline: ${OUTLINE_QUERY}, places: ${PLACES_QUERY})`

/** Most places kept of one element: more than a long book has footnotes. */
const MAX_PLACES = 5000

/** The places of one element from the list `typst eval` printed; what is not a place on a page the preview has is dropped. */
function placesOf(value: unknown, sizes: readonly PageSize[]): Place[] {
  if (!Array.isArray(value)) return []
  const out: Place[] = []
  for (const item of value as unknown[]) {
    if (out.length >= MAX_PLACES) break
    if (!Array.isArray(item)) continue
    const [page, x, y, inline] = item as unknown[]
    if (typeof page !== 'number' || !Number.isInteger(page)) continue
    const size = sizes[page - 1]
    if (!size) continue
    if (typeof x !== 'number' || !Number.isFinite(x)) continue
    if (typeof y !== 'number' || !Number.isFinite(y)) continue
    out.push({
      page,
      x: Math.min(Math.max(0, x), size.width),
      y: Math.min(Math.max(0, y), size.height),
      inline: inline === true,
    })
  }
  return out
}

/** The elements' places by element, for the ones that are listed. */
export type Places = Partial<Record<(typeof PLACED_ELEMENTS)[number], Place[]>>

/**
 * The outline and the elements' places from what `typst eval` printed for `PAGES_QUERY`. Anything
 * unreadable gives no outline and no places at all, so an element that was not counted is told from
 * one the document does not have.
 */
export function parsePages(
  json: string,
  sizes: readonly PageSize[],
): { outline: OutlineEntry[]; places: Places } {
  const value = parsed(json)
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { outline: [], places: {} }
  const { outline, places: listed } = value as Record<string, unknown>
  const places: Places = {}
  if (typeof listed === 'object' && listed !== null && !Array.isArray(listed))
    for (const id of PLACED_ELEMENTS)
      if (Object.hasOwn(listed, id))
        places[id] = placesOf((listed as Record<string, unknown>)[id], sizes)
  return { outline: outlineOf(outline, sizes.length), places }
}
