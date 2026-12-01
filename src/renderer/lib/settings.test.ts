import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from '@shared/ipc'
import type { ViewValues } from '@shared/settings'
import {
  carriedOver,
  flushSettings,
  loadSettings,
  persist,
  SettingsRefused,
  startSettings,
  stored,
  storedTheme,
} from './settings'

/** The browser's storage, as far as the carrying over uses it. */
class FakeStorage implements Storage {
  private readonly items = new Map<string, string>()
  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.items.set(key, value)
  }
  get length(): number {
    return this.items.size
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }
  removeItem(key: string): void {
    this.items.delete(key)
  }
  clear(): void {
    this.items.clear()
  }
  all(): Record<string, string> {
    return Object.fromEntries(this.items)
  }
}

type Theme = 'light' | 'dark' | 'sepia' | 'system'

/** The main process, as far as the settings ask it: what it has, and every change it was sent. */
function mainProcess(has: { theme?: Theme | null; values: ViewValues }) {
  const sent: ViewValues[] = []
  let fail: 'io' | 'invalid_request' | null = null
  const ok = <T>(value: T): Result<T> => ({ ok: true, value })
  return {
    sent,
    failWith: (code: 'io' | 'invalid_request' | null) => (fail = code),
    api: {
      viewSettings: async () => ok({ theme: has.theme ?? null, values: has.values }),
      setViewSettings: async ({ values }: { values: ViewValues }) => {
        if (fail) return { ok: false as const, error: { code: fail, message: 'no' } }
        sent.push(values)
        return ok({})
      },
    },
  }
}

const quiet = (): void => void vi.spyOn(console, 'error').mockImplementation(() => undefined)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the settings the window keeps', () => {
  it('are there at once for every part that reads its own', () => {
    startSettings({ theme: 'dark', values: { locale: 'en', 'font-size': 19 } }, null)
    expect(stored('locale')).toBe('en')
    expect(stored('font-size')).toBe(19)
    expect(stored('ui.groupsWidth')).toBeUndefined()
    // A name every object has is not a value.
    expect(stored('constructor')).toBeUndefined()
    expect(storedTheme()).toBe('dark')
  })

  it('hold for this run only where there is no app around the page (the gallery)', async () => {
    await loadSettings(undefined, null)
    expect(storedTheme()).toBeNull()
    persist('font-size', 21)
    expect(stored('font-size')).toBe(21)
    await vi.runAllTimersAsync()
    await flushSettings()
    expect(stored('font-size')).toBe(21)
  })

  it('send changes a moment later, those of one moment together', async () => {
    const main = mainProcess({ values: {} })
    await loadSettings(main.api, null)
    // A column being dragged: many changes, one after the other.
    for (let width = 200; width <= 260; width += 10) persist('ui.groupsWidth', width)
    persist('ui.groupsVisible', false)
    expect(stored('ui.groupsWidth')).toBe(260)
    expect(main.sent).toEqual([])
    await vi.advanceTimersByTimeAsync(249)
    expect(main.sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(main.sent).toEqual([{ 'ui.groupsWidth': 260, 'ui.groupsVisible': false }])
    // Nothing more is sent while nothing changes.
    await vi.advanceTimersByTimeAsync(5000)
    expect(main.sent).toHaveLength(1)
  })

  it('take a value out with undefined, which is sent as null', async () => {
    const main = mainProcess({ values: { keybindings: { a: { key: 'j' } } } })
    await loadSettings(main.api, null)
    persist('keybindings', undefined)
    expect(stored('keybindings')).toBeUndefined()
    await flushSettings()
    expect(main.sent).toEqual([{ keybindings: null }])
  })

  it('send plain data, whatever a part hands over', async () => {
    const main = mainProcess({ values: {} })
    await loadSettings(main.api, null)
    // A piece of reactive state reads like its data and is no plain object.
    const state = new Proxy({ a: { key: 'j', alt: true } }, {})
    persist('keybindings', state)
    await flushSettings()
    expect(main.sent).toEqual([{ keybindings: { a: { key: 'j', alt: true } } }])
    expect(Object.getPrototypeOf(main.sent[0]!['keybindings'])).toBe(Object.prototype)
    // And what is kept is a copy: a later change of the state is not a change of the setting.
    state.a.key = 'k'
    expect(stored('keybindings')).toEqual({ a: { key: 'j', alt: true } })
    // What is no data at all is kept as little as nothing is.
    persist('keybindings', () => 'x')
    expect(stored('keybindings')).toBeUndefined()
    await flushSettings()
    expect(main.sent[1]).toEqual({ keybindings: null })
  })

  it('are all sent when the window closes, and the closing can wait for that', async () => {
    const main = mainProcess({ values: {} })
    await loadSettings(main.api, null)
    persist('ui.rightWidth', 320)
    const done = flushSettings()
    await done
    expect(main.sent).toEqual([{ 'ui.rightWidth': 320 }])
    // The timer of the change is gone with it.
    await vi.advanceTimersByTimeAsync(1000)
    expect(main.sent).toHaveLength(1)
    // With nothing to send, there is nothing to wait for.
    await flushSettings()
    expect(main.sent).toHaveLength(1)
  })

  it('go along with the next change when they could not be written', async () => {
    quiet()
    const main = mainProcess({ values: {} })
    await loadSettings(main.api, null)
    main.failWith('io')
    persist('locale', 'en')
    persist('font-size', 19)
    await flushSettings()
    expect(main.sent).toEqual([])
    // The disk is back. What changed since is the newer word.
    main.failWith(null)
    persist('font-size', 21)
    await flushSettings()
    expect(main.sent).toEqual([{ 'font-size': 21, locale: 'en' }])
  })

  it('give up a change the main process refuses, so that the next ones are saved', async () => {
    quiet()
    const main = mainProcess({ values: {} })
    await loadSettings(main.api, null)
    main.failWith('invalid_request')
    persist('ui.strange', 'x')
    await flushSettings()
    main.failWith(null)
    persist('locale', 'en')
    await flushSettings()
    expect(main.sent).toEqual([{ locale: 'en' }])
    expect(new SettingsRefused('x')).toBeInstanceOf(Error)
  })

  it('start in the defaults when the main process cannot be asked, and still save', async () => {
    quiet()
    const main = mainProcess({ values: { locale: 'en' } })
    const api = {
      ...main.api,
      viewSettings: async (): Promise<Result<never>> => ({
        ok: false,
        error: { code: 'internal', message: 'no' },
      }),
    }
    await loadSettings(api, new FakeStorage({ locale: 'en' }))
    expect(stored('locale')).toBeUndefined()
    persist('locale', 'de')
    await flushSettings()
    expect(main.sent).toEqual([{ locale: 'de' }])
  })
})

describe('what an earlier version kept in the browser storage', () => {
  const OLD = {
    locale: 'en',
    theme: 'dark',
    'font-kind': 'sans',
    'font-size': '19',
    'line-spacing': 'wide',
    'ui.groupsVisible': 'false',
    'ui.groupsWidth': '240',
    'ui.rightTab': '"proof"',
    'ui.previewZoom': '1.5',
    keybindings: '{"editor-strong":{"key":"j","alt":true},"editor-emph":null}',
  }
  const CARRIED = {
    locale: 'en',
    'font-kind': 'sans',
    // Texts stay texts: the part that keeps them still reads what it once wrote.
    'font-size': '19',
    'line-spacing': 'wide',
    'ui.groupsVisible': false,
    'ui.groupsWidth': 240,
    'ui.rightTab': 'proof',
    'ui.previewZoom': 1.5,
    keybindings: { 'editor-strong': { key: 'j', alt: true }, 'editor-emph': null },
  }

  it('is read as the values of now, the theme left to the main process', () => {
    expect(carriedOver(new FakeStorage(OLD))).toEqual(CARRIED)
    expect(carriedOver(new FakeStorage())).toEqual({})
  })

  it('leaves out what the app did not write, or not so that it can be read', () => {
    const old = new FakeStorage({
      locale: 'de',
      'ui.groupsWidth': '{not json',
      'ui.nothing': 'null',
      'ui.with space': '1',
      keybindings: 'x'.repeat(30_000),
      'some-library': 'its own',
      debug: '*',
    })
    expect(carriedOver(old)).toEqual({ locale: 'de' })
  })

  it('is carried over, saved in one piece, and then taken out of the storage', async () => {
    const main = mainProcess({ theme: 'dark', values: {} })
    const old = new FakeStorage({ ...OLD, 'some-library': 'its own' })
    await loadSettings(main.api, old)
    // There at once, before anything is saved.
    expect(stored('locale')).toBe('en')
    expect(stored('ui.groupsWidth')).toBe(240)
    expect(storedTheme()).toBe('dark')
    await vi.runAllTimersAsync()
    expect(main.sent).toEqual([CARRIED])
    // What is the app's is gone from the storage, and nothing else.
    expect(old.all()).toEqual({ 'some-library': 'its own' })
  })

  it('asks nothing of the main process when the storage holds nothing of the app', async () => {
    const main = mainProcess({ values: { locale: 'de' } })
    const old = new FakeStorage({ 'some-library': 'its own' })
    await loadSettings(main.api, old)
    await vi.runAllTimersAsync()
    expect(main.sent).toEqual([])
    expect(stored('locale')).toBe('de')
    expect(old.all()).toEqual({ 'some-library': 'its own' })
    await loadSettings(main.api, null)
    await vi.runAllTimersAsync()
    expect(main.sent).toEqual([])
  })

  it('is carried over also when the settings file has values already', async () => {
    // The file is one for the app, the storage one for each way the app is run: a development
    // build ran this version first and left its values, then the installed app starts, with the
    // storage the writer's own choices are in.
    const main = mainProcess({ values: { locale: 'de', 'font-size': 17, 'ui.sheetsWidth': 300 } })
    const old = new FakeStorage(OLD)
    await loadSettings(main.api, old)
    // What this storage holds counts; what only the file has stays.
    expect(stored('locale')).toBe('en')
    expect(stored('font-size')).toBe('19')
    expect(stored('ui.sheetsWidth')).toBe(300)
    await vi.runAllTimersAsync()
    expect(main.sent).toEqual([CARRIED])
    expect(old.all()).toEqual({})
  })

  it('takes a theme alone out of the storage without a word to the main process', async () => {
    const main = mainProcess({ theme: 'light', values: {} })
    const old = new FakeStorage({ theme: 'dark' })
    await loadSettings(main.api, old)
    await vi.runAllTimersAsync()
    expect(storedTheme()).toBe('light')
    expect(main.sent).toEqual([])
    expect(old.all()).toEqual({})
  })

  it('stays in the storage until it is saved, and goes along with the next change', async () => {
    quiet()
    const main = mainProcess({ values: {} })
    main.failWith('io')
    const old = new FakeStorage(OLD)
    await loadSettings(main.api, old)
    await vi.runAllTimersAsync()
    expect(stored('locale')).toBe('en')
    expect(old.all()).toEqual(OLD)
    expect(main.sent).toEqual([])
    // The writer changes a size while the disk is still full, and another setting after it.
    persist('font-size', 21)
    await vi.runAllTimersAsync()
    expect(old.all()).toEqual(OLD)
    main.failWith(null)
    persist('ui.typewriter', true)
    await vi.runAllTimersAsync()
    // All of it in one piece, the size as the writer set it, and only now the storage is cleared.
    expect(main.sent).toEqual([{ ...CARRIED, 'font-size': 21, 'ui.typewriter': true }])
    expect(old.all()).toEqual({})
  })

  it('does not clear the storage for a later change while its own values wait', async () => {
    quiet()
    const main = mainProcess({ values: {} })
    const old = new FakeStorage({ locale: 'en' })
    main.failWith('io')
    await loadSettings(main.api, old)
    // A change is sent while the carried values could not be written and wait for the next one.
    await vi.runAllTimersAsync()
    main.failWith(null)
    expect(old.all()).toEqual({ locale: 'en' })
    persist('ui.typewriter', true)
    await flushSettings()
    expect(main.sent).toEqual([{ locale: 'en', 'ui.typewriter': true }])
    expect(old.all()).toEqual({})
  })

  it('carries over only what the settings file takes, so that the rest is saved', async () => {
    const main = mainProcess({ values: {} })
    const old = new FakeStorage({
      locale: 'en',
      'ui.deep': '{"a":{"b":{"c":{"d":1}}}}',
      'ui.groupsWidth': '240',
    })
    await loadSettings(main.api, old)
    await vi.runAllTimersAsync()
    expect(main.sent).toEqual([{ locale: 'en', 'ui.groupsWidth': 240 }])
    expect(stored('ui.deep')).toBeUndefined()
    // What could not be carried over is not kept in the storage for ever either.
    expect(old.all()).toEqual({})
  })

  it('does not stop the start when the storage cannot be read', async () => {
    const main = mainProcess({ values: { locale: 'de' } })
    const broken = new FakeStorage(OLD)
    broken.key = () => {
      throw new Error('SecurityError')
    }
    await loadSettings(main.api, broken)
    await vi.runAllTimersAsync()
    expect(stored('locale')).toBe('de')
    expect(main.sent).toEqual([])
  })
})
