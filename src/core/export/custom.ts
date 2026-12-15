import { currentTemplateId } from './legacy'
import { parse, stringify } from 'smol-toml'
import { isTable } from '../toml'
import { ALL_OF, ELEMENTS, PROPS, isModifier } from './elements'
import { checkValue, elementTables } from './style'
import { TITLE_PLACE, legacyTitlePlace, numberIn } from './template'
import type { TemplateOption } from './template'

/**
 * The writer's own templates. A custom template is a base template plus the values the
 * writer changed: `custom.toml` names it and its base, and its `style.toml` holds only those values,
 * in the format of every style (`[element.heading_2]`). What the writer did not change is read from
 * the base every time, so an improvement to the base reaches it, and "reset" is deleting the value.
 * A value the base sets that the writer wants inherited from the element above is written as
 * `inherit` (`INHERIT`): merged with the base, it takes the base's value away.
 */

/** In a custom template's changes: this property is not set here, whatever the base sets. */
export const INHERIT = 'inherit'

/** What a style sets: element id, then property id, then the value. Sparse. */
export type Sets = Record<string, Record<string, string | boolean>>

/** The valid values a style document sets; anything unknown or invalid is left out (see `resolveStyle` for reporting it). */
export function setsOf(doc: unknown): Sets {
  const given = elementTables(doc)
  const sets: Sets = {}
  for (const def of ELEMENTS) {
    const raw = given[def.id]
    if (!isTable(raw)) continue
    for (const key of def.props) {
      if (raw[key] === INHERIT) {
        ;(sets[def.id] ??= {})[key] = INHERIT
        continue
      }
      const checked = checkValue(PROPS[key]!, raw[key], def.id)
      if (checked !== null) (sets[def.id] ??= {})[key] = checked
    }
  }
  return sets
}

/** Reads the text of a `style.toml`; a file that is not TOML sets nothing. */
export function parseSets(text: string): Sets {
  try {
    return setsOf(parse(text))
  } catch {
    return {}
  }
}

/** `over` on top of `base`, property by property; an `INHERIT` of `over` takes the base's value away. */
export function mergeSets(base: Sets, over: Sets): Sets {
  const out: Sets = {}
  for (const [element, values] of Object.entries(base)) out[element] = { ...values }
  for (const [element, values] of Object.entries(over))
    out[element] = { ...out[element], ...values }
  for (const [element, values] of Object.entries(out)) {
    for (const [prop, value] of Object.entries(values)) if (value === INHERIT) delete values[prop]
    if (Object.keys(values).length === 0) delete out[element]
  }
  return out
}

/** The text of a `style.toml` for these values. */
export function setsToToml(sets: Sets): string {
  const element: Sets = {}
  for (const def of ELEMENTS) {
    const values = sets[def.id]
    if (values && Object.keys(values).length > 0) element[def.id] = values
  }
  return stringify({ engine: 3, element })
}

/** `sets` with one value set, or with it removed (`null`: back to what the base says). A value that does not fit is refused. */
export function setValue(
  sets: Sets,
  elementId: string,
  propId: string,
  value: string | boolean | null,
): { ok: true; sets: Sets } | { ok: false; message: string } {
  const def = ELEMENTS.find((e) => e.id === elementId)
  if (!def) return { ok: false, message: `unknown element ${elementId}` }
  const prop = PROPS[propId]
  if (!prop || !def.props.includes(propId))
    return { ok: false, message: `${elementId} has no property ${propId}` }
  const next: Sets = {}
  for (const [element, values] of Object.entries(sets)) next[element] = { ...values }
  if (value === null) {
    const own = next[elementId]
    if (own) {
      delete own[propId]
      if (Object.keys(own).length === 0) delete next[elementId]
    }
    return { ok: true, sets: next }
  }
  const checked = value === INHERIT ? INHERIT : checkValue(prop, value, elementId)
  if (checked === null) return { ok: false, message: `${value} is not a value for ${propId}` }
  ;(next[elementId] ??= {})[propId] = checked
  return { ok: true, sets: next }
}

/** One value to set; null takes it back to what the base says. */
export interface ValueChange {
  element: string
  prop: string
  value: string | boolean | null
}

/** `sets` with the changes made, one after another. A change that does not fit is refused, and nothing is changed. */
export function applyChanges(
  sets: Sets,
  changes: readonly ValueChange[],
): { ok: true; sets: Sets } | { ok: false; message: string } {
  let next = sets
  for (const { element, prop, value } of changes) {
    const result = setValue(next, element, prop, value)
    if (!result.ok) return result
    next = result.sets
  }
  return { ok: true, sets: next }
}

/**
 * The changes that make `to` of `from`: every value that `to` sets otherwise, and `null` for one it
 * does not set. This is how the template editor steps back to the values before a change (undo),
 * whatever the change reached: a value for all headings, a layout of the title page.
 */
export function changesBetween(from: Sets, to: Sets): ValueChange[] {
  const changes: ValueChange[] = []
  for (const element of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const before = from[element] ?? {}
    const after = to[element] ?? {}
    for (const prop of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = Object.hasOwn(after, prop) ? after[prop]! : null
      const had = Object.hasOwn(before, prop) ? before[prop]! : null
      if (value !== had) changes.push({ element, prop, value })
    }
  }
  return changes
}

/**
 * A value set on an element that stands for others as a whole ("Alle Überschriften"): it is set
 * there, and on every one of them that sets the property itself (in the base or in the writer's
 * changes), so the choice reaches them all; one that inherits it follows anyway. `base` is what
 * the template's base sets, `sets` the writer's changes. Taking a value back (`null`) takes back
 * only the element's own. `INHERIT` makes the element itself take the value from above: written
 * only where the base sets one (else taking the writer's value back is enough). A modifier (italic,
 * the letter case, …) is not inherited, so it is set on every one of them.
 */
export function setValueForAll(
  base: Sets,
  sets: Sets,
  elementId: string,
  propId: string,
  value: string | boolean | null,
): { ok: true; sets: Sets } | { ok: false; message: string } {
  if (value === INHERIT && base[elementId]?.[propId] === undefined)
    return setValue(sets, elementId, propId, null)
  const first = setValue(sets, elementId, propId, value)
  if (!first.ok || value === null || value === INHERIT) return first
  let next = first.sets
  for (const member of ALL_OF[elementId] ?? []) {
    const own = sets[member]?.[propId] ?? base[member]?.[propId]
    if (own === undefined && !isModifier(propId)) continue
    const result = setValue(next, member, propId, value)
    if (result.ok) next = result.sets
  }
  return { ok: true, sets: next }
}

/** What the writer changed about an option of the base: its default, and whether the dialog offers it. */
export interface OptionOverride {
  default?: string | boolean
  hidden?: boolean
}

export interface CustomInfo {
  id: string
  name: string
  base: string
  /** By option id. */
  options: Record<string, OptionOverride>
}

const ID = /^[a-z][a-z0-9-]{0,59}$/

/** Reads `custom.toml`; null when it is not a custom template's. */
export function parseCustom(text: string): CustomInfo | null {
  let doc: unknown
  try {
    doc = parse(text)
  } catch {
    return null
  }
  if (!isTable(doc)) return null
  const { id, name, base } = doc
  if (typeof id !== 'string' || !ID.test(id)) return null
  if (typeof base !== 'string' || !ID.test(base)) return null
  if (typeof name !== 'string' || name.trim() === '') return null
  const options: Record<string, OptionOverride> = {}
  const given = isTable(doc['options']) ? doc['options'] : {}
  for (const [key, raw] of Object.entries(given)) {
    if (!/^[a-z][a-z0-9_]*$/.test(key) || !isTable(raw)) continue
    const value = raw['default']
    const override: OptionOverride = {}
    if (typeof value === 'string' || typeof value === 'boolean')
      override.default = typeof value === 'string' ? value.slice(0, 500) : value
    if (typeof raw['hidden'] === 'boolean') override.hidden = raw['hidden']
    if (Object.keys(override).length > 0) options[key] = override
  }
  // The switch "Titelseite" became the choice of where the title stands: a default and whether
  // the dialog offers it are carried over.
  const { title_page: page, title_head: head } = options
  if (page || head) {
    delete options['title_page']
    delete options['title_head']
    const place = legacyTitlePlace(page?.default, head?.default)
    const hidden = page?.hidden ?? head?.hidden
    if (options[TITLE_PLACE] === undefined && (place !== null || hidden !== undefined))
      options[TITLE_PLACE] = {
        ...(place !== null ? { default: place } : {}),
        ...(hidden !== undefined ? { hidden } : {}),
      }
  }
  return { id, name: name.trim().slice(0, MAX_NAME), base: currentTemplateId(base), options }
}

export const customToToml = (info: CustomInfo): string =>
  stringify({
    id: info.id,
    name: info.name,
    base: info.base,
    ...(Object.keys(info.options).length > 0 ? { options: info.options } : {}),
  })

/** Whether `value` is one the option can have. */
export function optionAccepts(option: TemplateOption, value: unknown): value is string | boolean {
  if (option.type === 'bool') return typeof value === 'boolean'
  if (typeof value !== 'string') return false
  if (option.type === 'enum') return option.values.some((v) => v.id === value)
  // A number as the app writes it (a point, no spaces), within its bounds.
  if (option.type === 'number') return numberIn(value, option.min, option.max) === value
  return value.length <= 500 && !/[\r\n]/.test(value)
}

/** The base's options with the writer's changes: another default, or not offered. A change that does not fit its option is left out. */
export function applyOptionOverrides(
  options: readonly TemplateOption[],
  overrides: Readonly<Record<string, OptionOverride>>,
): TemplateOption[] {
  return options.map((option) => {
    const change = overrides[option.id]
    if (!change) return option
    const next = { ...option } as TemplateOption
    if (change.default !== undefined && optionAccepts(option, change.default))
      (next as { default: string | boolean }).default = change.default
    if (change.hidden === true) next.hidden = true
    return next
  })
}

/** `options` with one option's change set (`null` takes a field back to the base's). Null when the option is unknown or the value does not fit. */
export function setOptionOverride(
  options: Readonly<Record<string, OptionOverride>>,
  base: readonly TemplateOption[],
  optionId: string,
  patch: { default?: string | boolean | null; hidden?: boolean | null },
): Record<string, OptionOverride> | null {
  const option = base.find((o) => o.id === optionId)
  if (!option) return null
  const next: OptionOverride = { ...options[optionId] }
  if (patch.default !== undefined) {
    if (patch.default === null) delete next.default
    else if (optionAccepts(option, patch.default)) next.default = patch.default
    else return null
  }
  if (patch.hidden !== undefined) {
    if (patch.hidden === null || patch.hidden === false) delete next.hidden
    else next.hidden = true
  }
  const out = { ...options }
  if (Object.keys(next).length === 0) delete out[optionId]
  else out[optionId] = next
  return out
}

export const MAX_NAME = 80

/** A name the writer typed, tidied; null when nothing is left. */
export function cleanName(name: string): string | null {
  const tidy = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
  return tidy === '' ? null : tidy
}

/** An id from a name that is not in `taken`: `meine-vorlage`, then `meine-vorlage-2`. */
export function newTemplateId(name: string, taken: readonly string[]): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const stem = /^[a-z]/.test(slug) ? slug : `vorlage-${slug}`.replace(/-+$/, '')
  if (!taken.includes(stem)) return stem
  for (let n = 2; ; n++) if (!taken.includes(`${stem}-${n}`)) return `${stem}-${n}`
}

/** The font files Typst reads. */
export const FONT_EXTENSIONS: readonly string[] = ['.ttf', '.otf', '.ttc', '.otc']

/** A file name for a font copied into a template: the name without any path, in plain characters; null when it is not a font file. */
export function fontFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  const extension = base.slice(dot).toLowerCase()
  if (!FONT_EXTENSIONS.includes(extension)) return null
  const stem = base
    .slice(0, dot)
    .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
    .replace(/^\.+/, '')
    .slice(0, 80)
  return stem === '' ? null : `${stem}${extension}`
}
