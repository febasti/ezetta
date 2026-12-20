import { PART_SWITCH, SUB_ELEMENTS, elementById, isShown, partName } from '@core/export/elements'
import { GROUP_ICONS, PALETTE_ICON } from '../export/groupIcons'
import type { IconName } from '../../ui/Icon.svelte'
import { panelLayout } from './schematics'
import type { PanelGroup } from './schematics'

/**
 * How the elements of a template are listed, and what the column of one element holds.
 *
 * The list has one row for what the writer sees as one thing (a table, the title page) and keeps
 * what belongs to it folded under it: the levels of the headings, the rows of a table, the parts of
 * the title page. The column of an element has all of those one under the other.
 */

type Lang = 'de' | 'en'
type Values = Readonly<Record<string, unknown>>

/** A row of the list: an element, with the elements that are listed under it. */
export interface TreeRow {
  id: string
  under?: readonly string[]
}

/** The rows in their groups; a little space parts one group from the next. */
export const TREE: readonly (readonly TreeRow[])[] = [
  [{ id: 'page' }, { id: 'palette' }, { id: 'header' }, { id: 'footer' }, { id: 'page_number' }],
  [{ id: 'title_page' }, { id: 'title_head' }],
  [{ id: 'body' }, { id: 'initial' }, { id: 'divider' }, { id: 'highlight' }],
  [
    { id: 'heading', under: ['heading_1', 'heading_2', 'heading_3', 'heading_4'] },
    { id: 'list' },
    { id: 'terms' },
  ],
  [{ id: 'quote', under: ['translation', 'quote_inline'] }, { id: 'epigraph' }],
  [{ id: 'references' }, { id: 'citations' }, { id: 'footnote' }, { id: 'link' }],
  [
    { id: 'contents', under: ['list_of_figures', 'list_of_tables', 'list_of_listings'] },
    { id: 'bibliography', under: ['list_of_short_forms'] },
  ],
  [{ id: 'table' }, { id: 'figure' }, { id: 'equation' }, { id: 'code' }],
]

const ICONS: Readonly<Record<string, IconName>> = {
  page: 'box-margin',
  palette: PALETTE_ICON,
  header: 'layout-navbar',
  footer: 'layout-bottombar',
  page_number: 'number-sign',
  title_page: 'page',
  title_head: 'article',
  body: 'align-justify',
  initial: 'letter-a',
  divider: 'separator',
  highlight: 'highlighter',
  heading_1: 'heading-1',
  heading_2: 'heading-2',
  heading_3: 'heading-3',
  heading_4: 'heading-4',
  terms: 'list-details',
  translation: 'language',
  epigraph: 'blockquote',
  references: 'tag',
  citations: 'citation',
  footnote: 'asterisk',
  contents: 'list-tree',
  bibliography: 'books',
  list_of_short_forms: 'vocabulary',
}
export const elementIcon = (id: string): IconName =>
  ICONS[id] ?? GROUP_ICONS[elementById(id)?.group ?? ''] ?? 'file'

/** The element a part belongs to: a caption's figure, the table of `table/head`; itself for any other. */
export function ownerOf(key: string): string {
  if (key.includes('/')) return key.split('/')[0]!
  return Object.entries(SUB_ELEMENTS).find(([, parts]) => parts.includes(key))?.[0] ?? key
}

/** A section of a part: its values, or a line with the switch that turns it on. */
export interface PartSection {
  id: string
  name: string
  ids: string[]
  line?: { toggle: string; fields: readonly string[] }
}
/** A part of an element's column, under a name of its own that stays in sight. */
export interface Part {
  /** Its own name in the column: the key, or the section that stands in the place of a part. */
  id: string
  /** What it is found by on the pages (`figure_caption`, `table/head`); the element itself, for its own values. */
  key: string
  element: string
  name: string
  sections: PartSection[]
}

/** Values that come first in their section: the choices about the whole, before the distances. */
const FIRST: Readonly<Record<string, readonly string[]>> = {
  arrangement: ['heading_place', 'break_before', 'align', 'above', 'below'],
  table: ['border_style', 'cell_align'],
  list: ['marker', 'enum_format', 'above', 'below', 'list_indent', 'marker_gap', 'level_indent'],
}
const leading = (group: PanelGroup): string[] => {
  const first = (FIRST[group.id] ?? []).filter((id) => group.ids.includes(id))
  return [...first, ...group.ids.filter((id) => !first.includes(id))]
}

const LINE_NAMES: Readonly<Record<string, { de: string; en: string }>> = {
  line_above: { de: 'Linie darüber', en: 'Line above' },
  line_below: { de: 'Linie darunter', en: 'Line below' },
  divider: { de: 'Trennlinie zum Text', en: 'Line towards the text' },
}

function sectionsOf(element: string, lang: Lang): PartSection[] {
  const def = elementById(element)
  if (!def) return []
  const layout = panelLayout(def)
  const out: PartSection[] = layout.groups.map((group) => ({
    id: group.id,
    name: group[lang],
    ids: leading(group),
  }))
  // Where a part of the title page stands, and the space above it, belong to its place.
  if (layout.lead.length > 0) {
    const place = { de: 'Platz auf der Seite', en: 'Place on the page' }[lang]
    out.unshift({ id: 'place', name: place, ids: [...layout.lead] })
  }
  for (const line of layout.lines)
    out.push({
      id: line.toggle,
      name: LINE_NAMES[line.toggle]![lang],
      ids: [line.toggle, ...line.fields],
      line,
    })
  return out
}

const WHOLE: Readonly<Record<string, { de: string; en: string }>> = {
  table: { de: 'Ganze Tabelle', en: 'The whole table' },
  title_page: { de: 'Ganze Fläche', en: 'The whole area' },
  title_head: { de: 'Ganzer Titelkopf', en: 'The whole block' },
}

/**
 * The parts of an element's column. An element with parts of its own (a table, the title page) has
 * its own values first and then each part; one without has its sections in their place, so that
 * every column is read the same way.
 */
export function partsOf(element: string, values: Values, lang: Lang): Part[] {
  const all = sectionsOf(element, lang)
  const cut = all.filter((section) => section.id.includes('/'))
  const own = all.filter((section) => !section.id.includes('/'))
  const subs = (SUB_ELEMENTS[element] ?? []).filter(
    (id) => PART_SWITCH[id] === undefined || values[PART_SWITCH[id]] === true,
  )
  if (cut.length === 0 && subs.length === 0)
    return own.map((section) => ({
      id: `${element} ${section.id}`,
      key: element,
      element,
      name: section.name,
      sections: [section],
    }))
  return [
    {
      id: element,
      key: element,
      element,
      name: WHOLE[element]?.[lang] ?? elementById(element)?.[lang] ?? element,
      sections: own,
    },
    ...cut.map((section) => ({
      id: section.id,
      key: section.id,
      element,
      name: section.name,
      sections: [section],
    })),
    ...subs.map((id) => ({
      id,
      key: id,
      element: id,
      name: partName(id, lang),
      sections: sectionsOf(id, lang),
    })),
  ]
}

/** The values of a section that show for now. A header can be mirrored only where pages face each other. */
export const shownIds = (section: PartSection, values: Values, facing: boolean): string[] =>
  section.ids.filter(
    (id) =>
      isShown(id, values) &&
      (id !== 'mirror' || facing) &&
      (!section.line || id === section.line.toggle || values[section.line.toggle] === true),
  )

/** What stands under an element in the list: the elements it stands for, or its parts. */
export function underOf(row: TreeRow, values: Values, lang: Lang): { key: string; name: string }[] {
  if (row.under) return row.under.map((id) => ({ key: id, name: elementById(id)?.[lang] ?? id }))
  const parts = partsOf(row.id, values, lang)
  return parts.filter((p) => p.key !== row.id).map((p) => ({ key: p.key, name: p.name }))
}

/** What a thing on the page is called: a part with the element it is of. */
export function nameOf(key: string, lang: Lang): string {
  const owner = ownerOf(key)
  const whole = elementById(owner)?.[lang] ?? owner
  if (owner === key) return whole
  const part = key.includes('/')
    ? partsOf(owner, {}, lang).find((p) => p.key === key)?.name
    : partName(key, lang)
  // The parts of the title have names that say enough.
  return /^title_|_number$|_inline$/.test(key) ? (part ?? key) : `${whole}: ${part ?? key}`
}
