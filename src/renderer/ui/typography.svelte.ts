import {
  FONT_KINDS,
  FONT_OF,
  FONT_SIZE,
  LEGACY_FONT_SIZES,
  LEGACY_LINE_SPACINGS,
  LINE_SPACING,
  PARAGRAPH_GAP,
  TEXT_WIDTH,
  clampSetting,
} from './fonts'
import type { FontChoice, FontKind, NumberSetting } from './fonts'
import { persist, stored } from '../lib/settings'

/**
 * The look of the writing surface that the writer chooses: a serif, sans-serif or
 * monospace face, its size and the line spacing. Kept with the app's settings (`lib/settings.ts`),
 * applied as CSS custom properties on the page, which the editor's theme and every other writing
 * surface already read (`--font-writing`, `--text-writing`, `--line-writing`).
 */

function storedChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const value = stored(key)
  return allowed.find((candidate) => candidate === value) ?? fallback
}

const KIND_KEY = 'font-kind'
const SIZE_KEY = 'font-size'
const LINE_KEY = 'line-spacing'
const PARAGRAPH_KEY = 'paragraph-spacing'
const WIDTH_KEY = 'text-width'

let kind = $state<FontKind>(storedChoice(KIND_KEY, FONT_KINDS, 'serif'))
/**
 * A stored number. Earlier versions kept it as text, and before that as the name of one of a few
 * sizes: a text is read as the number it says, a name as the number it stood for.
 */
function storedNumber(
  key: string,
  setting: NumberSetting,
  legacy: Record<string, number> = {},
): number {
  const kept = stored(key)
  if (typeof kept === 'number') return clampSetting(setting, kept)
  if (typeof kept === 'string' && kept.trim() !== '')
    return clampSetting(setting, Object.hasOwn(legacy, kept) ? legacy[kept]! : Number(kept))
  return setting.default
}

let size = $state(storedNumber(SIZE_KEY, FONT_SIZE, LEGACY_FONT_SIZES))
let line = $state(storedNumber(LINE_KEY, LINE_SPACING, LEGACY_LINE_SPACINGS))
let paragraph = $state(storedNumber(PARAGRAPH_KEY, PARAGRAPH_GAP))
let width = $state(storedNumber(WIDTH_KEY, TEXT_WIDTH))

const root = document.documentElement

const current = (): FontChoice => FONT_OF[kind]

/** Puts the choice on the page. The editor measures its text again once the face is there. */
function apply(): void {
  const writing = current()
  root.style.setProperty('--font-writing', writing.stack)
  // Code, raw text and the source of a formula use the monospace face.
  root.style.setProperty('--font-mono', FONT_OF.mono.stack)
  root.style.setProperty('--text-writing', `${Math.round(size * writing.scale * 100) / 100}px`)
  root.style.setProperty('--line-writing', String(line))
  root.style.setProperty('--measure-writing', `${width}px`)
  root.style.setProperty('--paragraph-gap-writing', `calc(var(--text-writing) * ${paragraph})`)
  // CodeMirror measures its lines when the window changes size; a new face changes them as well.
  const measure = (): void => void window.dispatchEvent(new Event('resize'))
  const first = writing.stack.split(',')[0]!.trim()
  if (document.fonts?.load)
    void document.fonts
      .load(`1em ${first}`)
      .then(measure, measure)
      .catch(() => undefined)
  else measure()
}

apply()

export const typography = {
  get kind(): FontKind {
    return kind
  },
  set kind(next: FontKind) {
    kind = next
    persist(KIND_KEY, next)
    apply()
  },
  get size(): number {
    return size
  },
  set size(next: number) {
    size = clampSetting(FONT_SIZE, next)
    persist(SIZE_KEY, size)
    apply()
  },
  get lineSpacing(): number {
    return line
  },
  set lineSpacing(next: number) {
    line = clampSetting(LINE_SPACING, next)
    persist(LINE_KEY, line)
    apply()
  },
  get paragraphGap(): number {
    return paragraph
  },
  set paragraphGap(next: number) {
    paragraph = clampSetting(PARAGRAPH_GAP, next)
    persist(PARAGRAPH_KEY, paragraph)
    apply()
  },
  get width(): number {
    return width
  },
  set width(next: number) {
    width = clampSetting(TEXT_WIDTH, next)
    persist(WIDTH_KEY, width)
    apply()
  },
  /** The face the writing surface uses now. */
  get writingFont(): FontChoice {
    return current()
  },
}
