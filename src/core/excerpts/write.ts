import { nameKey, validateName } from '../project/paths'
import { citationSource } from '../typst/citations'
import { typstString } from '../typst/args'
import { escapeMarkup } from '../typst/paste'
import type { Passage } from '../zotero/around'
import type { Excerpt } from './read'

/** Zotero's own colours, by the names they have in a file. Another colour is written as it is. */
export const MARK_COLORS: Readonly<Record<string, string>> = {
  yellow: '#ffd400',
  red: '#ff6666',
  green: '#5fb236',
  blue: '#2ea8e5',
  purple: '#a28ae5',
  magenta: '#e56eee',
  orange: '#f19837',
  gray: '#aaaaaa',
}

/** Stands in a file in the place of a colour, at words that were typed in by hand. */
export const HAND = 'hand'

const HEX = /^#[0-9a-f]{6}$/i

/** How a colour is written; one that is none is Zotero's first. */
export function colorName(hex: string): string {
  const known = Object.entries(MARK_COLORS).find(([, value]) => value === hex.toLowerCase())
  return known?.[0] ?? (HEX.test(hex) ? hex.toLowerCase() : 'yellow')
}

/** The colour a name in a file stands for; an unknown name is shown as Zotero's first colour. */
export function colorOf(name: string): string {
  if (HEX.test(name)) return name.toLowerCase()
  if (name === HAND) return MARK_COLORS['gray']!
  return (Object.hasOwn(MARK_COLORS, name) ? MARK_COLORS[name] : undefined) ?? MARK_COLORS.yellow!
}

export interface NewPart {
  text: string
  around?: boolean
  mark?: { color: string; keys: readonly string[] }
  /** The file of a picture, relative to the project, in place of a text. */
  picture?: string
  /** Words out of a file, as they are written there: they are not written anew. */
  source?: string
}

export interface NewPassage {
  /** The place its citation names, or null when it is not known. */
  place: string | null
  parts: readonly NewPart[]
  /** What the writer noted at it in Zotero: its first description. */
  note?: string
}

/** Stands in an address while a text is escaped, so that it is not taken for one. */
const APART = '\u0001'

/**
 * Words of a source as markup that prints them as they are. An address is no link here: one would
 * run on into the sign behind it.
 */
function escaped(text: string, atLineStart: boolean): string {
  return text
    .replace(/:\/\//g, `:${APART}//`)
    .split(/\n\s*\n\s*/)
    .map((paragraph, i) => escapeMarkup(paragraph.replace(/\s*\n\s*/g, ' '), i > 0 || atLineStart))
    .join('\n\n')
    .replaceAll(APART, '')
}

/** The words of a passage with their signs, as they stand between its brackets. */
export function wordsSource(parts: readonly NewPart[]): string {
  let words = ''
  for (const part of parts) {
    const text = part.picture
      ? `#image(${typstString(`/${part.picture}`)})`
      : (part.source ?? escaped(part.text, words === '' || /\n\s*$/.test(words)))
    if (text === '') continue
    if (part.mark)
      words += `/*#${['marked', part.mark.color, ...part.mark.keys].join(' ')}*/${text}/*#end*/`
    else words += part.around ? `/*#around*/${text}/*#end*/` : text
  }
  return words
}

export function passageSource(work: string, { place, parts, note }: NewPassage): string {
  const cited = citationSource({ key: work, supplement: place, following: ']' })
  const quote = `#quote(block: true, attribution: [${cited}])[${wordsSource(parts)}]`
  // One paragraph right above it, whatever empty lines it has in Zotero.
  const own = note?.trim().replace(/\n\s*\n\s*/g, '\n') ?? ''
  return own === '' ? quote : `${ownNote(own)}\n${quote}`
}

/** A note from Zotero as text of the writer's: its paragraphs and lines stay. */
export const ownNote = (note: string): string =>
  note
    .trim()
    .split(/\n\s*\n\s*/)
    .map((paragraph) =>
      paragraph
        .split(/\n/)
        .map((line) => escapeMarkup(line.trim(), true))
        .join(' \\\n'),
    )
    .join('\n\n')

/** What the file says of itself: whose excerpt it is, and which marks stand in no passage. */
export const headSource = (work: string, without: readonly string[] = []): string =>
  `/*#excerpt ${work}*/${without.length > 0 ? `\n/*#without ${without.join(' ')}*/` : ''}`

/** A new excerpt. After its first line an empty paragraph waits for a word about the whole. */
export const excerptSource = (
  work: string,
  blocks: readonly string[],
  without: readonly string[] = [],
): string => [headSource(work, without), ...blocks].join('\n\n') + '\n'

/**
 * The parts of what was read around some marks (`zotero/around.ts`): the marked words, the rest of
 * their sentences, and what stands around these. Where two marks lie over one another the first
 * keeps the words, and one that has none left is named with it, so it is not taken for a new one.
 */
export function partsOfPassage(
  { text, sentences, marks }: Passage,
  colorOfMark: (key: string) => string,
): NewPart[] {
  const own: { from: number; to: number; keys: string[] }[] = []
  for (const mark of [...marks].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = own.at(-1)
    const from = Math.max(mark.from, last?.to ?? 0)
    if (last && from >= mark.to) last.keys.push(mark.key)
    else own.push({ from, to: mark.to, keys: [mark.key] })
  }
  const parts: NewPart[] = []
  let at = 0
  const add = (to: number, kind: Omit<NewPart, 'text'>): void => {
    if (to > at) parts.push({ text: text.slice(at, to), ...kind })
    at = Math.max(at, to)
  }
  let around: { from: number; to: number } | null = null
  const closeAround = (): void => {
    if (!around) return
    add(around.from, {})
    add(around.to, { around: true })
    around = null
  }
  let next = 0
  for (const sentence of sentences) {
    const isMarked = own.some((mark) => mark.from < sentence.to && mark.to > sentence.from)
    if (!isMarked) {
      around = { from: around ? (around as { from: number }).from : sentence.from, to: sentence.to }
      continue
    }
    closeAround()
    for (; next < own.length && own[next]!.from < sentence.to; next += 1) {
      const mark = own[next]!
      add(mark.from, {})
      add(mark.to, { mark: { color: colorName(colorOfMark(mark.keys[0]!)), keys: mark.keys } })
    }
    add(sentence.to, {})
  }
  closeAround()
  add(text.length, {})
  return parts
}

/**
 * The name of a work's excerpt: its citation key without the signs a file's name may not have,
 * with a number when it is taken. It never changes; which work it is says the file's first line.
 */
export function excerptName(work: string, taken: ReadonlySet<string>): string {
  const plain = work.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '')
  const base = validateName(plain.slice(0, 80)) === null ? plain.slice(0, 80) : 'exzerpt'
  let name = base
  for (let n = 2; taken.has(nameKey(name)); n += 1) name = `${base}-${n}`
  return name
}

/** The change that names marks as taken out, so that they are not offered as new ones again. */
export function addWithout(
  { head, without }: Excerpt,
  keys: readonly string[],
): { from: number; to: number; insert: string } | null {
  const added = keys.filter((key) => !without.includes(key))
  if (!head || added.length === 0) return null
  return { from: head.to, to: head.to, insert: `\n/*#without ${added.join(' ')}*/` }
}
