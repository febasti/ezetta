import { keyNames } from '@shared/system'

/** A keyboard shortcut. "Mod" is Cmd on macOS and Ctrl elsewhere. `key` is lower case. */
export interface Shortcut {
  key: string
  shift?: boolean
  alt?: boolean
}

export const isMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform)

export const isWindows = (): boolean =>
  typeof navigator !== 'undefined' && /Win/.test(navigator.platform)

/**
 * A default that Windows cannot have. There Ctrl and Alt together are AltGr, and with some keys
 * they type a character (@ with Q, µ with M, ², ³ and } with 2, 3 and 0 on a German keyboard): such
 * a shortcut never arrives (see `shortcutOf`). The command comes with `windows` there and with
 * `shortcut` everywhere else.
 */
export const exceptOnWindows = (
  shortcut: Shortcut,
  windows: Shortcut,
  onWindows: boolean = isWindows(),
): Shortcut => (onWindows ? windows : shortcut)

/** A shortcut as it is shown: in the Mac's signs, or with the names of the keys (`keyNames`). */
export function shortcutLabel(
  shortcut: Shortcut,
  mac: boolean = isMac(),
  german: boolean = false,
): string {
  const key = shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key
  if (mac) return `${shortcut.alt ? '⌥' : ''}${shortcut.shift ? '⇧' : ''}⌘${key}`
  const names = keyNames(german)
  return `${names.ctrl}+${shortcut.alt ? `${names.alt}+` : ''}${shortcut.shift ? `${names.shift}+` : ''}${key}`
}

/**
 * A shortcut as a menu of Haiku shows it: the modifiers in the order and by the names they have on
 * Haiku, whose command key is Alt (what is Alt here is its Ctrl), and the key.
 */
export function shortcutCaps(shortcut: Shortcut): {
  caps: ('shift' | 'ctrl' | 'alt')[]
  key: string
} {
  return {
    caps: [
      ...(shortcut.shift ? ['shift' as const] : []),
      ...(shortcut.alt ? ['ctrl' as const] : []),
      'alt',
    ],
    key: shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key,
  }
}

/** Keys without Cmd or Ctrl, shown the same way (⇧↩ on a Mac, Shift+Enter elsewhere). */
export function keysLabel(keys: Shortcut, mac: boolean = isMac(), german: boolean = false): string {
  if (mac)
    return `${keys.alt ? '⌥' : ''}${keys.shift ? '⇧' : ''}${keys.key === 'Enter' ? '↩' : keys.key}`
  const names = keyNames(german)
  return `${keys.alt ? `${names.alt}+` : ''}${keys.shift ? `${names.shift}+` : ''}${keys.key}`
}

/** The keys that are not letters or digits, by their physical place (`KeyboardEvent.code`). */
const PUNCTUATION: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Minus: '-',
  Equal: '=',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
}

/** The key a physical key stands for, whatever Shift or Option turn the typed character into. */
function baseKey(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return letter[1]!.toLowerCase()
  const digit = /^Digit([0-9])$/.exec(code)
  if (digit) return digit[1]!
  return PUNCTUATION[code] ?? null
}

/** The keys that are not letters or digits, by the number a key event has for them (`keyCode`). */
const BY_NUMBER: Record<number, string> = {
  186: ';',
  187: '=',
  188: ',',
  189: '-',
  190: '.',
  191: '/',
  192: '`',
  219: '[',
  220: '\\',
  221: ']',
  222: "'",
}

/**
 * The key an event's number stands for: the letter the key has on the writer's layout, whatever
 * Shift or Option turn the typed character into. The editor reads its own shortcuts from the same
 * number, so a shortcut is the same key for the window's commands and the text's. By its place
 * alone (`baseKey`) a German keyboard's Z would be Y, and a French one's A would be Q.
 */
function layoutKey(keyCode: number | undefined): string | null {
  if (keyCode === undefined) return null
  if (keyCode >= 65 && keyCode <= 90) return String.fromCharCode(keyCode + 32)
  if (keyCode >= 48 && keyCode <= 57) return String.fromCharCode(keyCode)
  return BY_NUMBER[keyCode] ?? null
}

/** The part of a key event that makes a shortcut: a plain object, so it can be tested. */
export interface KeyInput {
  key: string
  code: string
  /** The key's number, which follows the layout for letters; an event built by hand may have none. */
  keyCode?: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Shift', 'Alt', 'AltGraph', 'OS', 'Hyper'])

export const isModifierKey = (event: Pick<KeyInput, 'key'>): boolean => MODIFIER_KEYS.has(event.key)

/**
 * The shortcut a key event is, or null when it is not one: no Cmd (Ctrl), a modifier on its own, or
 * a key that is not a single character (arrows, function keys). With Shift or Option held the typed
 * character is not the key ("Option P" types "π", "Shift 7" types "/" on some layouts), so the
 * key itself decides: the letter it has on the writer's layout (`layoutKey`), or its place where
 * the event says no more; otherwise the typed character does, as the writer's layout has it.
 * On Windows, AltGr arrives as Ctrl and Alt together: a key that Ctrl and Alt turn into another
 * character (@, {, ², € on a German keyboard) is typed text, not a shortcut, as CodeMirror has it.
 */
export function shortcutOf(event: KeyInput, mac: boolean = isMac()): Shortcut | null {
  if (isModifierKey(event)) return null
  if (!(mac ? event.metaKey : event.ctrlKey)) return null
  const held = layoutKey(event.keyCode) ?? baseKey(event.code)
  if (!mac && event.altKey && !event.shiftKey && event.key.length === 1) {
    if (held !== null && event.key.toLowerCase() !== held) return null
  }
  let key = event.key.toLowerCase()
  if (event.shiftKey || event.altKey) key = held ?? key
  if (key.length !== 1) return null
  return {
    key,
    ...(event.shiftKey ? { shift: true } : {}),
    ...(event.altKey ? { alt: true } : {}),
  }
}

export const sameShortcut = (a: Shortcut | null | undefined, b: Shortcut | null | undefined) =>
  !!a && !!b && a.key === b.key && !!a.shift === !!b.shift && !!a.alt === !!b.alt

export function matches(event: KeyboardEvent, shortcut: Shortcut): boolean {
  return sameShortcut(shortcutOf(event), shortcut)
}

/**
 * Shortcuts the system or the editor keep for themselves (quit, hide, minimise, close the window,
 * the clipboard, select all, undo and redo): the app's commands cannot take them.
 */
const RESERVED: readonly Shortcut[] = [
  { key: 'q' },
  { key: 'w' },
  { key: 'h' },
  { key: 'h', alt: true },
  { key: 'm' },
  { key: 'c' },
  { key: 'v' },
  { key: 'x' },
  { key: 'a' },
  { key: 'z' },
  { key: 'z', shift: true },
  { key: 'y' },
]

export const isReserved = (shortcut: Shortcut): boolean =>
  RESERVED.some((reserved) => sameShortcut(reserved, shortcut))

/** A stored shortcut, checked: anything else is dropped rather than trusted. */
export function parseShortcut(value: unknown): Shortcut | null {
  if (typeof value !== 'object' || value === null) return null
  const { key, shift, alt } = value as Record<string, unknown>
  if (typeof key !== 'string' || key.length !== 1 || key !== key.toLowerCase()) return null
  if (shift !== undefined && typeof shift !== 'boolean') return null
  if (alt !== undefined && typeof alt !== 'boolean') return null
  return { key, ...(shift ? { shift: true } : {}), ...(alt ? { alt: true } : {}) }
}

/** The same shortcut in Electron's format, which a native menu shows beside the item. */
export const toAccelerator = (shortcut: Shortcut): string =>
  `CmdOrCtrl+${shortcut.alt ? 'Alt+' : ''}${shortcut.shift ? 'Shift+' : ''}${shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key}`

/** The same shortcut as a CodeMirror key name. */
export const toCodeMirrorKey = (shortcut: Shortcut): string =>
  `Mod-${shortcut.alt ? 'Alt-' : ''}${shortcut.shift ? 'Shift-' : ''}${shortcut.key}`
