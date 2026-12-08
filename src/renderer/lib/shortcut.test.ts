import { describe, expect, it } from 'vitest'
import {
  exceptOnWindows,
  isReserved,
  parseShortcut,
  sameShortcut,
  keysLabel,
  shortcutLabel,
  shortcutOf,
  toAccelerator,
  toCodeMirrorKey,
} from './shortcut'
import type { KeyInput } from './shortcut'

const key = (init: Partial<KeyInput> & { key: string; code: string }): KeyInput => ({
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...init,
})

describe('shortcutOf', () => {
  it('reads Cmd plus a letter on a Mac, and Ctrl elsewhere', () => {
    expect(shortcutOf(key({ key: 'b', code: 'KeyB', metaKey: true }), true)).toEqual({ key: 'b' })
    expect(shortcutOf(key({ key: 'b', code: 'KeyB', ctrlKey: true }), true)).toBeNull()
    expect(shortcutOf(key({ key: 'b', code: 'KeyB', ctrlKey: true }), false)).toEqual({ key: 'b' })
  })

  it('lower-cases the key and turns Shift and Option into flags', () => {
    expect(
      shortcutOf(key({ key: 'R', code: 'KeyR', metaKey: true, shiftKey: true }), true),
    ).toEqual({ key: 'r', shift: true })
  })

  it('takes the physical key when Option or Shift change the typed character', () => {
    // Option P types "π" and Shift 7 types "/" on some layouts: the shortcut is still P and 7.
    expect(shortcutOf(key({ key: 'π', code: 'KeyP', metaKey: true, altKey: true }), true)).toEqual({
      key: 'p',
      alt: true,
    })
    expect(
      shortcutOf(key({ key: '/', code: 'Digit7', metaKey: true, shiftKey: true }), true),
    ).toEqual({ key: '7', shift: true })
    expect(shortcutOf(key({ key: '≤', code: 'Comma', metaKey: true, altKey: true }), true)).toEqual(
      {
        key: ',',
        alt: true,
      },
    )
  })

  it('leaves what AltGr types to the text on Windows and Linux', () => {
    // A German keyboard: AltGr Q is "@", AltGr 0 is "}", AltGr 2 is "²", AltGr M is "µ".
    const altGr = (typed: string, code: string) =>
      shortcutOf(key({ key: typed, code, ctrlKey: true, altKey: true }), false)
    expect(altGr('@', 'KeyQ')).toBeNull()
    expect(altGr('}', 'Digit0')).toBeNull()
    expect(altGr('²', 'Digit2')).toBeNull()
    expect(altGr('µ', 'KeyM')).toBeNull()
    // Ctrl Alt on a key that types nothing else stays a shortcut.
    expect(altGr('2', 'Digit2')).toEqual({ key: '2', alt: true })
    expect(altGr('f', 'KeyF')).toEqual({ key: 'f', alt: true })
  })

  it('gives a command another default on Windows, where AltGr would take its key', () => {
    const mac = { key: '2', alt: true }
    const windows = { key: '2', shift: true }
    expect(exceptOnWindows(mac, windows, false)).toEqual(mac)
    expect(exceptOnWindows(mac, windows, true)).toEqual(windows)
    // The key of the Windows default arrives: with Shift the place of the key decides.
    expect(
      shortcutOf(key({ key: '"', code: 'Digit2', ctrlKey: true, shiftKey: true }), false),
    ).toEqual(windows)
  })

  it('is no shortcut without Cmd, on a modifier alone, or on a named key', () => {
    expect(shortcutOf(key({ key: 'b', code: 'KeyB' }), true)).toBeNull()
    expect(shortcutOf(key({ key: 'Meta', code: 'MetaLeft', metaKey: true }), true)).toBeNull()
    expect(shortcutOf(key({ key: 'ArrowUp', code: 'ArrowUp', metaKey: true }), true)).toBeNull()
    expect(shortcutOf(key({ key: 'F5', code: 'F5', metaKey: true }), true)).toBeNull()
  })
})

describe('a letter under Shift or Option, on a keyboard that is not an English one', () => {
  it('is the letter the key has: Z on a German keyboard, where an English one has Y', () => {
    // Shift+Cmd and the key labelled Z, which sits where an English keyboard has its Y.
    const shifted = key({ key: 'Z', code: 'KeyY', keyCode: 90, metaKey: true, shiftKey: true })
    expect(shortcutOf(shifted, true)).toEqual({ key: 'z', shift: true })
    // Option turns the typed character into another; the key is still Z.
    const option = key({ key: 'Ω', code: 'KeyY', keyCode: 90, metaKey: true, altKey: true })
    expect(shortcutOf(option, true)).toEqual({ key: 'z', alt: true })
    // A on a French keyboard, in the place of Q.
    const french = key({ key: 'A', code: 'KeyQ', keyCode: 65, ctrlKey: true, shiftKey: true })
    expect(shortcutOf(french, false)).toEqual({ key: 'a', shift: true })
  })

  it('is no AltGr character on Windows only because the key sits elsewhere', () => {
    const event = key({ key: 'z', code: 'KeyY', keyCode: 90, ctrlKey: true, altKey: true })
    expect(shortcutOf(event, false)).toEqual({ key: 'z', alt: true })
    // A character AltGr types is still text: @ on the German Q.
    const at = key({ key: '@', code: 'KeyQ', keyCode: 81, ctrlKey: true, altKey: true })
    expect(shortcutOf(at, false)).toBeNull()
  })

  it('goes by the place of the key where an event has no number for it', () => {
    const event = key({ key: 'π', code: 'KeyP', metaKey: true, altKey: true })
    expect(shortcutOf(event, true)).toEqual({ key: 'p', alt: true })
  })
})

describe('shortcuts as text', () => {
  it('labels them for the Mac and for the other systems', () => {
    expect(shortcutLabel({ key: 'p', alt: true, shift: true }, true)).toBe('⌥⇧⌘P')
    expect(shortcutLabel({ key: ',' }, true)).toBe('⌘,')
    expect(shortcutLabel({ key: 'k', shift: true }, false)).toBe('Ctrl+Shift+K')
  })

  it('names the keys as a German keyboard does, where the system has no signs for them', () => {
    expect(shortcutLabel({ key: 'k', shift: true }, false, true)).toBe('Strg+Umschalt+K')
    expect(shortcutLabel({ key: 'j', alt: true }, false, true)).toBe('Strg+Alt+J')
    expect(shortcutLabel({ key: 'k', shift: true }, true, true)).toBe('⇧⌘K')
    expect(keysLabel({ key: 'Enter', shift: true }, false, true)).toBe('Umschalt+Enter')
    expect(keysLabel({ key: 'Enter', shift: true }, false)).toBe('Shift+Enter')
    expect(keysLabel({ key: 'Enter', shift: true }, true, true)).toBe('⇧↩')
  })

  it('writes them as an accelerator and as a CodeMirror key', () => {
    expect(toAccelerator({ key: 'f', alt: true })).toBe('CmdOrCtrl+Alt+F')
    expect(toCodeMirrorKey({ key: '7', shift: true })).toBe('Mod-Shift-7')
    expect(toCodeMirrorKey({ key: ',' })).toBe('Mod-,')
  })
})

describe('keeping the system its own', () => {
  it('reserves quit, hide, the clipboard, select all, undo and redo', () => {
    for (const reserved of ['q', 'w', 'h', 'm', 'c', 'v', 'x', 'a', 'z'])
      expect(isReserved({ key: reserved })).toBe(true)
    expect(isReserved({ key: 'z', shift: true })).toBe(true)
    expect(isReserved({ key: 'b' })).toBe(false)
    expect(isReserved({ key: 'c', alt: true })).toBe(false)
  })

  it('compares shortcuts by what they are, not by how they were written', () => {
    expect(sameShortcut({ key: 'a', shift: false }, { key: 'a' })).toBe(true)
    expect(sameShortcut({ key: 'a', shift: true }, { key: 'a' })).toBe(false)
    expect(sameShortcut(null, { key: 'a' })).toBe(false)
  })
})

describe('parseShortcut', () => {
  it('accepts what was stored and drops anything else', () => {
    expect(parseShortcut({ key: 'b', shift: true })).toEqual({ key: 'b', shift: true })
    expect(parseShortcut({ key: 'b', shift: false })).toEqual({ key: 'b' })
    expect(parseShortcut({ key: 'B' })).toBeNull()
    expect(parseShortcut({ key: 'bb' })).toBeNull()
    expect(parseShortcut({ key: 'b', alt: 'yes' })).toBeNull()
    expect(parseShortcut(null)).toBeNull()
    expect(parseShortcut('b')).toBeNull()
  })
})
