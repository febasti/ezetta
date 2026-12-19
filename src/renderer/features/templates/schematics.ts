import { DOCUMENT_PAGE_PROPS, LINE_SECTIONS, PROP_SECTIONS } from '@core/export/elements'
import type { ElementDef } from '@core/export/elements'

/** How an element's values are laid out in its column. */

/** A group of the panel and its rows. */
export interface PanelGroup {
  id: string
  de: string
  en: string
  ids: string[]
}

/**
 * The values of an element set before its sections, each a row: for a part of the title page, where
 * on the page it stands (at the top, in the middle or at the bottom of the box), the space above it
 * and where its lines stand.
 */
export const LEADS: Readonly<Record<string, readonly string[]>> = {
  title_page_image: ['zone', 'above', 'align'],
  title_page_head: ['zone', 'above', 'align'],
  title_page_title: ['zone', 'above', 'align'],
  title_page_subtitle: ['zone', 'above', 'align'],
  title_page_mark: ['zone', 'above', 'align'],
  title_page_author: ['zone', 'above', 'align'],
  title_page_date: ['zone', 'above', 'align'],
  title_page_foot: ['zone', 'above', 'align'],
  title_head_title: ['align'],
  title_head_subtitle: ['above', 'align'],
  title_head_author: ['above', 'align'],
  title_head_date: ['above', 'align'],
}

/** The sections of the title page in their order: the box, its lines, then the text in it. */
const TITLE_ORDER = ['title_box', 'border', 'title_text']

const LINE_IDS = new Set(LINE_SECTIONS.flatMap((section) => [section.toggle, ...section.fields]))

/**
 * The properties of an element in groups: the sections in their order, a last group for what no
 * section names, and the lines of a heading on their own. What a part of the title page sets
 * before its sections (`LEADS`) leaves the rows: every property is shown exactly once.
 */
export function panelLayout(el: ElementDef): {
  groups: PanelGroup[]
  lines: (typeof LINE_SECTIONS)[number][]
  titled: boolean
  /** The values set before the sections, in their order. */
  lead: readonly string[]
} {
  const lead = (LEADS[el.id] ?? []).filter((id) => el.props.includes(id))
  const placed = new Set(lead)
  // The paper is the document's: it is set in its setup, not in a template.
  const plain = el.props.filter(
    (id) => !LINE_IDS.has(id) && !(el.id === 'page' && DOCUMENT_PAGE_PROPS.includes(id)),
  )
  const used: string[] = []
  const groups: PanelGroup[] = []
  const sections = [
    ...PROP_SECTIONS.filter((section) => !section.only || section.only.includes(el.id)),
    { id: 'other', de: 'Weiteres', en: 'Other', props: plain },
  ]
  for (const section of sections) {
    // A property is in the first section that has it, so one used by two kinds of element (the
    // weight of a rule) is drawn once.
    const mine = plain.filter((id) => section.props.includes(id) && !used.includes(id))
    // The type is always set in the same order, whatever order an element lists its values in.
    if (section.id === 'type')
      mine.sort((a, b) => section.props.indexOf(a) - section.props.indexOf(b))
    used.push(...mine)
    const ids = mine.filter((id) => !placed.has(id))
    if (ids.length > 0) groups.push({ id: section.id, de: section.de, en: section.en, ids })
  }
  // What a header or footer holds is the main thing in its panel: it comes first.
  if (el.id === 'header' || el.id === 'footer')
    groups.sort((a, b) => Number(b.id === 'running') - Number(a.id === 'running'))
  // The look of a list's bullets follows the choice of them, which is in the list's group.
  if (el.id === 'list') groups.sort((a, b) => Number(a.id === 'marker') - Number(b.id === 'marker'))
  // The lines of the title page's box belong to the box: they follow it, before the text's values.
  if (el.id === 'title_page')
    groups.sort((a, b) => TITLE_ORDER.indexOf(a.id) - TITLE_ORDER.indexOf(b.id))
  // The space around a list is drawn in the list's own picture, with its other distances: one
  // section holds them all.
  const around = groups.findIndex((group) => group.id === 'arrangement')
  const lists = groups.find((group) => group.id === 'list')
  if (el.id === 'list' && around >= 0 && lists) {
    lists.ids = [...groups[around]!.ids, ...lists.ids]
    groups.splice(around, 1)
  }
  const lines = LINE_SECTIONS.filter((section) => el.props.includes(section.toggle))
  // Titles over the groups only help when there is more than one group.
  return { groups, lines, titled: groups.length + lines.length > 1, lead }
}
