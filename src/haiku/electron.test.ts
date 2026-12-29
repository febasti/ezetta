import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as haiku from './electron'

/** The sources of the main process: what they use of Electron must be there on Haiku as well. */
const sources = readdirSync('src/main', { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => readFileSync(join('src/main', name), 'utf8'))
  // Not what a comment mentions.
  .map((source) => source.replace(/\/\*[^]*?\*\/|\/\/ .*$/gm, ''))

describe('the part of Electron that Haiku has', () => {
  it('has every import of the main process', () => {
    const names = sources.flatMap((source) =>
      [...source.matchAll(/^import \{([^}]*)\} from 'electron'/gm)].flatMap((match) =>
        match[1]!.split(',').map((name) => name.trim()),
      ),
    )
    expect(names).toContain('app')
    for (const name of names) expect(haiku, name).toHaveProperty(name)
  })

  it('has every function the main process calls on them', () => {
    const { app, clipboard, dialog, ipcMain, nativeTheme, net, protocol, screen, shell } = haiku
    const parts = { app, clipboard, dialog, ipcMain, nativeTheme, net, protocol, screen, shell }
    const used = sources
      .filter((source) => source.includes("from 'electron'"))
      .flatMap((source) =>
        Object.keys(parts).flatMap((part) =>
          [...source.matchAll(new RegExp(`(?<![\\w.])${part}\\s*\\.(\\w+)`, 'g'))].map(
            (match) => [part, match[1]!] as const,
          ),
        ),
      )
    expect(used.length).toBeGreaterThan(30)
    for (const [part, name] of used)
      expect(name in parts[part as keyof typeof parts], `${part}.${name}`).toBe(true)
  })

  it('has every function the main process calls on a window', () => {
    const window = new haiku.BrowserWindow({ width: 800, height: 600 })
    for (const source of sources.filter((text) => text.includes('BrowserWindow')))
      for (const [, name] of source.matchAll(/(?:\bwindow|mainWindow!?)\.(\w+)/g))
        expect(name! in window, `window.${name}`).toBe(true)
    window.destroy()
  })

  it('makes bytes of what the page marked as bytes', () => {
    const made = haiku.madeOfBytes({ name: 'a.png', data: { $bytes: 'AAH/' }, list: [1, null] })
    expect(made).toEqual({ name: 'a.png', data: new Uint8Array([0, 1, 255]), list: [1, null] })
  })

  it('describes a menu to the window, and knows the item that was chosen', () => {
    const chosen: (() => void)[] = []
    let clicked = ''
    const fields = haiku.menuFields(
      [
        { role: 'copy', label: 'Kopieren', enabled: false },
        { type: 'separator' },
        {
          label: 'Mehr',
          submenu: [{ label: 'Eins', checked: true, click: () => (clicked = '1') }],
        },
      ],
      chosen,
    )
    expect(fields.length % 5).toBe(0)
    expect(fields.slice(0, 5)).toEqual(['role', 'copy', 'Kopieren', '', ''])
    expect(fields.slice(-10)).toEqual(['item', '0', 'Eins', '', 'ec', 'end', '', '', '', ''])
    chosen[0]!()
    expect(clicked).toBe('1')
  })

  it('describes the menu bar, and finds the item that was chosen by its id', () => {
    const clicked: string[] = []
    const item = (id: string) => ({ id, label: `${id} …`, click: () => clicked.push(id) })
    const items = [
      {
        label: 'Format',
        submenu: [
          { ...item('strong'), accelerator: 'CmdOrCtrl+B', checked: true },
          { role: 'copy', label: 'Kopieren' },
          { label: 'Absatz', submenu: [{ ...item('text'), enabled: false }] },
        ],
      },
    ]
    expect(haiku.menuBarFields(items)).toEqual([
      ...['menu', '', 'Format', '', 'e'],
      ...['item', 'strong', 'strong…', 'CmdOrCtrl+B', 'ec'],
      ...['role', 'copy', 'Kopieren', '', 'e'],
      ...['menu', '', 'Absatz', '', 'e'],
      ...['item', 'text', 'text…', '', ''],
      ...['end', '', '', '', ''],
      ...['end', '', '', '', ''],
    ])
    haiku.Menu.chosen('text', items)
    expect(clicked).toEqual(['text'])
  })
})
