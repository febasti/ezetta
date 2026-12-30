import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EDITOR, UI } from './iconNames'

const drawn = (name: string): boolean =>
  ['tool', 'list'].some((set) => existsSync(join(import.meta.dirname, 'icons', set, `${name}.svg`)))

describe("Haiku's icons", () => {
  it('names a drawing that is there for each icon', () => {
    expect(
      [...Object.entries(UI), ...Object.entries(EDITOR)].filter(([, name]) => !drawn(name)),
    ).toEqual([])
  })

  it('has a folder for each colour of a group', () => {
    const colours = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']
    expect(colours.filter((colour) => !drawn(`folder-${colour}`))).toEqual([])
  })

  it('has every symbol of a group, and which colour it has of its own', () => {
    // Read, not imported: the list comes with the components of the line icons.
    const list = readFileSync(join(import.meta.dirname, '../renderer/ui/folderIcons.ts'), 'utf8')
    const shown = list.slice(list.indexOf('TOPIC_ICONS'), list.indexOf('FOLDER_ICON_SECTIONS'))
    const symbols = [...shown.matchAll(/^ {2}'([a-z0-9-]+)',$/gm)].map(([, name]) => name!)
    expect(symbols.length).toBeGreaterThan(100)
    const tinted = (name: string): boolean => {
      const file = join(import.meta.dirname, 'icons/symbol', `${name}.svg`)
      return existsSync(file) && /data-tint="\w+"/.test(readFileSync(file, 'utf8'))
    }
    expect(symbols.filter((name) => name !== 'folder' && !tinted(name))).toEqual([])
  })
})
