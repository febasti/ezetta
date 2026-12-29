import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readable } from './readable'

describe('a folder of the computer that can only be read', () => {
  let base = ''
  let links = true

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'ezetta-readable-'))
    mkdirSync(join(base, 'project', 'Übersicht'), { recursive: true })
    writeFileSync(join(base, 'project', 'Übersicht', 'a.txt'), 'inside')
    writeFileSync(join(base, 'secret.txt'), 'outside')
    try {
      symlinkSync(join(base, 'secret.txt'), join(base, 'project', 'out.txt'))
      symlinkSync(base, join(base, 'project', 'up'))
      symlinkSync(join(base, 'project', 'Übersicht'), join(base, 'project', 'in'))
    } catch {
      // Windows lets only some accounts make links.
      links = false
    }
  })
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it('shows and reads what is in it', () => {
    const folder = readable(join(base, 'project'))
    expect(folder.look('')).toEqual({ kind: 'dir' })
    expect(folder.look('Übersicht/a.txt')).toEqual({ kind: 'file', size: 6 })
    expect(folder.list('Übersicht')).toEqual([{ name: 'a.txt', kind: 'file' }])
    expect(Buffer.from(folder.read('Übersicht/a.txt')).toString()).toBe('inside')
    expect(folder.look('missing')).toBeNull()
    expect(folder.list('missing')).toEqual([])
  })

  it('has nothing outside it, by a path or through a link', () => {
    const folder = readable(join(base, 'project'))
    expect(folder.look('../secret.txt')).toBeNull()
    expect(() => folder.read('../secret.txt')).toThrow('Not there')
    if (!links) return
    expect(folder.look('out.txt')).toBeNull()
    expect(folder.look('up/secret.txt')).toBeNull()
    expect(() => folder.read('up/secret.txt')).toThrow('Not there')
    expect(folder.look('in/a.txt')).toEqual({ kind: 'file', size: 6 })
    expect(folder.list('').map(({ name }) => name)).not.toContain('out.txt')
  })

  it('takes a single file, and nothing beside it', () => {
    const file = readable(join(base, 'secret.txt'))
    expect(file.look('')).toEqual({ kind: 'file', size: 7 })
    expect(Buffer.from(file.read('')).toString()).toBe('outside')
    expect(file.look('project')).toBeNull()
    expect(readable(join(base, 'gone')).look('')).toBeNull()
  })

  it('takes no drive and no second stream of a file on Windows', () => {
    const folder = readable(join(base, 'project'), 'win32')
    expect(folder.look('Übersicht/a.txt:x')).toBeNull()
    expect(folder.look('..\\secret.txt')).toBeNull()
    expect(folder.look('C:/Windows')).toBeNull()
  })
})
