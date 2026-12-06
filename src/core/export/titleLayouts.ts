import { INHERIT } from './custom'
import type { Sets, ValueChange } from './custom'
import { elementById } from './elements'

/**
 * Layouts of the title page to start from: not templates, only values of the title page. A layout
 * says where the parts stand (at the top, in the middle or at the bottom of the box, flush left or
 * centred, how far apart), the box (its distances to the page's edges, a ground, lines), the rule at
 * the title and the mark under it. The type (font, size, weight, letter case) stays the template's,
 * so a layout takes the template's character. On a ground the text is in the colour that reads on
 * the accent. What a layout does not say is what the registry says, whatever the template's base
 * sets, so a layout looks the same on every template and two layouts never mix.
 */

export interface TitleLayout {
  id: string
  de: string
  en: string
  /** The values the layout sets, by element. */
  sets: Sets
}

/** The layout that is no layout: every value a layout decides back to what the base says. */
export const TEMPLATE_LAYOUT = 'template'

/** What a layout decides, by element. The colour of the text parts is apart (`TEXT_PARTS`). */
const LAYOUT_PROPS: Readonly<Record<string, readonly string[]>> = {
  title_page: elementById('title_page')!.props,
  title_page_image: ['width', 'align', 'zone', 'above'],
  title_page_head: ['align', 'zone', 'above'],
  title_page_title: [
    'align',
    'zone',
    'above',
    ...elementById('title_page_title')!.props.filter((id) => id.startsWith('line_')),
  ],
  title_page_subtitle: ['align', 'zone', 'above'],
  title_page_mark: [
    'divider_mark',
    'divider_text',
    'size',
    'color',
    'width',
    'rule_style',
    'rule_width',
    'align',
    'zone',
    'above',
  ],
  title_page_author: ['align', 'zone', 'above'],
  title_page_date: ['align', 'zone', 'above'],
  title_page_foot: ['align', 'zone', 'above'],
}

/** The parts with words: on a ground, a layout gives them the colour that reads on the accent. */
const TEXT_PARTS = [
  'title_page_head',
  'title_page_title',
  'title_page_subtitle',
  'title_page_author',
  'title_page_date',
  'title_page_foot',
]
const ON_GROUND = 'accent_contrast'

type Part = 'image' | 'head' | 'title' | 'subtitle' | 'mark' | 'author' | 'date' | 'foot'
type Values = Record<string, string | boolean>

/** A layout's values: the box, then each part, flush left or centred as all are. */
function layout(box: Values, parts: Partial<Record<Part, Values>>, align: 'left' | 'center'): Sets {
  const sets: Sets = { title_page: { space_above: '0pt', space_below: '0pt', ...box } }
  const ground = typeof box['fill'] === 'string'
  for (const part of ['image', 'head', 'title', 'subtitle', 'mark', 'author', 'date', 'foot']) {
    const id = `title_page_${part}`
    const own: Values = { align, ...parts[part as Part] }
    if (ground && TEXT_PARTS.includes(id)) own['color'] = ON_GROUND
    sets[id] = own
  }
  return sets
}

/** Picture, lines above the title, title and subtitle, author, date and the lines at the foot: where most layouts put them. */
const CLASSIC: Partial<Record<Part, Values>> = {
  image: { zone: 'top', above: '0pt', width: '14%' },
  head: { zone: 'top', above: '1em' },
  title: { zone: 'middle', above: '0pt' },
  subtitle: { zone: 'middle', above: '1.2em' },
  author: { zone: 'bottom', above: '0pt' },
  date: { zone: 'bottom', above: '1em' },
  foot: { zone: 'bottom', above: '2em' },
}

const ALL_SIDES = { border_top: true, border_bottom: true, border_left: true, border_right: true }
const EDGE_TO_EDGE = {
  margin_top: '0%',
  margin_bottom: '0%',
  margin_inside: '0%',
  margin_outside: '0%',
}

export const TITLE_LAYOUTS: readonly TitleLayout[] = [
  { id: TEMPLATE_LAYOUT, de: 'Wie die Vorlage', en: 'As the template', sets: {} },
  {
    id: 'thesis',
    de: 'Hochschule',
    en: 'Thesis',
    sets: layout(
      {},
      {
        ...CLASSIC,
        image: { zone: 'top', above: '0pt', width: '16%' },
        title: {
          zone: 'middle',
          above: '0pt',
          line_below: true,
          line_below_width: '18%',
          line_below_distance: '0.8em',
          line_below_color: 'accent',
        },
        foot: { zone: 'bottom', above: '2.5em' },
      },
      'center',
    ),
  },
  {
    id: 'book',
    de: 'Buchtitel',
    en: 'Book title',
    sets: layout(
      {},
      {
        ...CLASSIC,
        image: { zone: 'top', above: '0pt', width: '12%' },
        subtitle: { zone: 'middle', above: '1em' },
        mark: {
          zone: 'middle',
          above: '2em',
          divider_mark: 'asterism',
          size: '1.8em',
          color: 'accent',
        },
        author: { zone: 'middle', above: '2.5em' },
        date: { zone: 'bottom', above: '0pt' },
        foot: { zone: 'bottom', above: '1.5em' },
      },
      'center',
    ),
  },
  {
    id: 'frame',
    de: 'Rahmen',
    en: 'Frame',
    sets: layout(
      {
        margin_top: '7%',
        margin_bottom: '7%',
        margin_inside: '7%',
        margin_outside: '7%',
        padding: '8%',
        ...ALL_SIDES,
        border_color: 'accent',
        border_thickness: '1.2pt',
      },
      CLASSIC,
      'center',
    ),
  },
  {
    id: 'half',
    de: 'Farbfläche rechts',
    en: 'Colour on the right',
    sets: layout(
      { ...EDGE_TO_EDGE, margin_inside: '50%', fill: 'accent', padding: '7%' },
      {
        ...CLASSIC,
        image: { zone: 'top', above: '0pt', width: '28%' },
        head: { zone: 'top', above: '1.2em' },
        subtitle: { zone: 'middle', above: '1em' },
        date: { zone: 'bottom', above: '0.8em' },
      },
      'left',
    ),
  },
  {
    id: 'full',
    de: 'Farbseite',
    en: 'Coloured page',
    sets: layout(
      { ...EDGE_TO_EDGE, fill: 'accent', padding: '12%', text_block: 'center' },
      {
        ...CLASSIC,
        head: { zone: 'top', above: '1.2em' },
        subtitle: { zone: 'middle', above: '1em' },
        date: { zone: 'bottom', above: '0.8em' },
      },
      'left',
    ),
  },
  {
    id: 'band',
    de: 'Farbband oben',
    en: 'Band at the top',
    sets: layout(
      { ...EDGE_TO_EDGE, margin_bottom: '32%', fill: 'accent', padding: '9%' },
      {
        image: { zone: 'top', above: '0pt', width: '10%' },
        head: { zone: 'top', above: '1em' },
        title: { zone: 'bottom', above: '0pt' },
        subtitle: { zone: 'bottom', above: '0.8em' },
        author: { zone: 'bottom', above: '2em' },
        date: { zone: 'bottom', above: '0.6em' },
        foot: { zone: 'bottom', above: '1.5em' },
      },
      'left',
    ),
  },
  {
    id: 'rule',
    de: 'Linksbündig mit Linie',
    en: 'Flush left with a rule',
    sets: layout(
      {},
      {
        ...CLASSIC,
        image: { zone: 'top', above: '0pt', width: '12%' },
        title: {
          zone: 'top',
          above: '28%',
          line_above: true,
          line_above_width: '100%',
          line_above_thickness: '2.5pt',
          line_above_distance: '1em',
          line_above_color: 'accent',
        },
        subtitle: { zone: 'top', above: '1em' },
        date: { zone: 'bottom', above: '0.6em' },
      },
      'left',
    ),
  },
  {
    id: 'bar',
    de: 'Balken am Rand',
    en: 'Bar at the edge',
    sets: layout(
      { border_left: true, border_color: 'accent', border_thickness: '6pt', padding: '5%' },
      {
        ...CLASSIC,
        image: { zone: 'top', above: '0pt', width: '12%' },
        subtitle: { zone: 'middle', above: '1em' },
        date: { zone: 'bottom', above: '0.6em' },
      },
      'left',
    ),
  },
  {
    id: 'bottom',
    de: 'Unten links',
    en: 'Bottom left',
    sets: layout(
      {},
      {
        image: { zone: 'top', above: '0pt', width: '12%' },
        head: { zone: 'top', above: '1em' },
        title: { zone: 'bottom', above: '0pt' },
        subtitle: { zone: 'bottom', above: '0.8em' },
        author: { zone: 'bottom', above: '3em' },
        date: { zone: 'bottom', above: '0.5em' },
        foot: { zone: 'bottom', above: '2.5em' },
      },
      'left',
    ),
  },
]

/** Every value a layout decides about, with whether it is a text part's colour (left alone unless a layout set it). */
function* decided(): Generator<{ element: string; prop: string; colour: boolean }> {
  for (const [element, props] of Object.entries(LAYOUT_PROPS))
    for (const prop of props) yield { element, prop, colour: false }
  for (const element of TEXT_PARTS) yield { element, prop: 'color', colour: true }
}

/**
 * The changes that give a template of the writer's own the layout `id` (`base`: what the template's
 * base sets; `own`: the writer's changes). A value the layout sets is set; one it leaves to the
 * registry is taken back, and where the base sets it, made to inherit (`INHERIT`). A text part's
 * colour is the template's: only one a layout set (the colour on a ground) is taken back. "Wie die
 * Vorlage" takes every value a layout decides back to the base's.
 */
export function layoutChanges(id: string, base: Sets, own: Sets): ValueChange[] {
  const chosen = TITLE_LAYOUTS.find((l) => l.id === id)
  if (!chosen) return []
  const changes: ValueChange[] = []
  for (const { element, prop, colour } of decided()) {
    const value = chosen.sets[element]?.[prop]
    if (value !== undefined) changes.push({ element, prop, value })
    else if (colour) {
      if (own[element]?.[prop] === ON_GROUND) changes.push({ element, prop, value: null })
    } else if (id !== TEMPLATE_LAYOUT && base[element]?.[prop] !== undefined)
      changes.push({ element, prop, value: INHERIT })
    else changes.push({ element, prop, value: null })
  }
  return changes
}

/** The changes that bring the values a layout decides back to what `before` (the writer's changes then) had. */
export function restoreChanges(before: Sets): ValueChange[] {
  return [...decided()].map(({ element, prop }) => ({
    element,
    prop,
    value: before[element]?.[prop] ?? null,
  }))
}

/** The layout a template of the writer's own has now, or null when its values are no layout's. */
export function matchingLayout(base: Sets, own: Sets): string | null {
  const holds = ({ element, prop, value }: ValueChange): boolean =>
    value === null ? own[element]?.[prop] === undefined : own[element]?.[prop] === value
  return TITLE_LAYOUTS.find((l) => layoutChanges(l.id, base, own).every(holds))?.id ?? null
}

/** The writer's changes to the values a layout decides: what "Rückgängig" brings back. */
export function layoutValues(own: Sets): Sets {
  const out: Sets = {}
  for (const { element, prop } of decided()) {
    const value = own[element]?.[prop]
    if (value !== undefined) (out[element] ??= {})[prop] = value
  }
  return out
}
