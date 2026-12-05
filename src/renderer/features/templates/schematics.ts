import { DOCUMENT_PAGE_PROPS, LINE_SECTIONS, PROP_SECTIONS } from '@core/export/elements'
import type { ElementDef } from '@core/export/elements'
import type { PageGeometry } from '@core/export/page'

/**
 * What the pictures in the properties of the template editor are counted from, and how an element's
 * values are laid out in its panel. A picture (`PageSetup.svelte`, the `*Page.svelte` components) is
 * abstract on purpose (grey bars for text, never real text or the template's fonts), so it cannot be
 * taken for the page itself: that is the preview's job. It shows what a value means and follows the
 * choices, and a length only as far as it reads: a line is heavier or lighter, a margin wider or
 * narrower, within what a small picture can show.
 */

/** The values of an element, as the style resolves them. */
export type Values = Readonly<Record<string, unknown>>

/** Whether a length is more than nothing. */
const some = (v: unknown): boolean =>
  typeof v === 'string' && v.trim() !== '' && !/^[0.]*[a-z%]*$/i.test(v.trim())
/** A length in centimetres, or null. */
function cm(v: unknown): number | null {
  const m = typeof v === 'string' ? /^\s*([\d.]+)\s*(cm|mm|in|pt)\s*$/.exec(v) : null
  if (!m) return null
  const n = Number(m[1])
  return m[2] === 'mm' ? n / 10 : m[2] === 'in' ? n * 2.54 : m[2] === 'pt' ? n / 28.35 : n
}
/** The width of the text on a page in centimetres, as the page's geometry has it. */
export const measureCm = (page: PageGeometry): number => Math.max(2, page.text)
/** A length in centimetres, an `em` counted as `emCm`; null for anything else (a percentage). */
export function lengthCm(v: unknown, emCm: number): number | null {
  const m = typeof v === 'string' ? /^\s*([\d.]+)\s*em\s*$/.exec(v) : null
  return m ? Number(m[1]) * emCm : cm(v)
}
/** How much of the text's width a length takes, 0 to 1: a percentage, or centimetres over the measure. */
export function shareOf(v: unknown, measure: number, emCm: number): number {
  const percent = typeof v === 'string' ? /^\s*([\d.]+)\s*%\s*$/.exec(v) : null
  const share = percent ? Number(percent[1]) / 100 : (lengthCm(v, emCm) ?? measure) / measure
  return Math.min(1, Math.max(0.03, share))
}
/** The thickness of a line as drawn, in whole pixels from one to four: it shows heavier from lighter, not how heavy. */
export function thicknessPx(v: unknown, emCm: number): number {
  const points = (lengthCm(v, emCm) ?? 0.5 / 28.35) * 28.35
  return Math.min(4, Math.max(1, Math.round(points * 1.5)))
}

/**
 * The page as `PageSetup.svelte` draws it, in pixels: one page or two, in the paper's proportions, and
 * the margins in their proportion to the paper (never less than a few pixels, never more than a third,
 * so a margin of nothing is still to be seen and one of ten centimetres does not eat the page). The
 * margins are the ones the page has (`pageGeometry`): a share of the page counted out, and the sides
 * widened where the longest line allowed is shorter than the room. The binding offset of the
 * document (set in the document's own settings) is a strip at the inner edge, in its proportion to
 * the paper, that moves the text out.
 */
export interface PageBox {
  /** The pages drawn: two where they face each other. */
  count: 1 | 2
  pw: number
  ph: number
  top: number
  bottom: number
  inside: number
  outside: number
  /** The strip the binding takes at the inner edge of a page; 0 for none. */
  bind: number
  columns: number
  /** The space between two columns. */
  gap: number
}

export function pageBox(
  page: PageGeometry,
  facing: boolean,
  maxW: number,
  maxH: number,
  /** The margins as they are, down to nothing: the box of the title page may reach the page's edge. */
  exact = false,
): PageBox {
  const count = facing ? 2 : 1
  const r = Math.min(2.5, Math.max(0.4, page.width / page.height))
  const ph = Math.round(Math.min(maxH, maxW / (count * r)))
  const pw = Math.round(ph * r)
  /** A margin of `value` out of `total` centimetres on a side of `size` pixels. */
  const side = (value: number, total: number, size: number): number => {
    const share = Math.round((value / total) * size)
    if (exact) return Math.min(Math.round(size * 0.8), Math.max(0, share))
    const most = Math.round(size * 0.3)
    return Math.min(most, Math.max(Math.min(6, most), share))
  }
  return {
    count,
    pw,
    ph,
    top: side(page.top, page.height, ph),
    bottom: side(page.bottom, page.height, ph),
    inside: side(page.inside, page.width, pw),
    outside: side(page.outside, page.width, pw),
    bind:
      page.binding > 0
        ? Math.min(Math.round(pw * 0.2), Math.max(3, Math.round((pw * page.binding) / page.width)))
        : 0,
    columns: page.columns,
    gap: side(page.gap, page.width, pw),
  }
}

/** Whether a length is more than nothing (a border that has a weight). */
export const hasLength = (v: unknown): boolean => some(v)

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
