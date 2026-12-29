import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { pakIn, readPak, trimPak, writePak } from './trim-electron.mjs'

const sound = Buffer.from('fLaC and what is heard')
const packed = (text) =>
  Buffer.concat([Buffer.from([0x1e, 0x9b, 0, 0, 0, 0, 0, 0]), brotliCompressSync(text)])
const page = Buffer.from('<!doctype html>')
const protocol = packed('{ "version": { "major": "1" }, "domains": [] }')
const some = (from, count, data) =>
  Array.from({ length: count }, (_, i) => ({ id: from + i, data }))
const pak = (entries) => writePak({ encoding: 1, entries, aliases: Buffer.from([9, 0, 1, 0]) })

describe('the parts of Electron the app never asks for', () => {
  it('are emptied, and all others stay as they are', () => {
    const tools = [{ id: 500, data: protocol }, ...some(501, 150, page)]
    const before = pak([
      { id: 5, data: page },
      ...some(20, 3, sound),
      ...some(40, 2, page),
      ...tools,
    ])
    const { file, cut } = trimPak(before)
    expect(cut).toEqual({
      sounds: 3 * sound.length,
      developerTools: protocol.length + 150 * page.length,
    })
    const after = readPak(file)
    expect(after.entries.map((entry) => entry.id)).toEqual(
      readPak(before).entries.map((entry) => entry.id),
    )
    expect(after.aliases).toEqual(Buffer.from([9, 0, 1, 0]))
    const left = after.entries.filter((entry) => entry.data.length > 0)
    expect(left.map((entry) => entry.id)).toEqual([5, 40, 41])
    expect(left.every((entry) => entry.data.equals(page))).toBe(true)
  })

  it('are not a sound that stands alone or among other files, nor another large part', () => {
    const before = pak([
      { id: 1, data: page },
      { id: 2, data: sound },
      { id: 9, data: sound },
      ...some(100, 200, page),
    ])
    const { file, cut } = trimPak(before)
    expect(cut).toEqual({ sounds: 0, developerTools: 0 })
    expect(file.equals(before)).toBe(true)
  })

  it('leave a file of another form alone', () => {
    expect(() => trimPak(Buffer.alloc(64))).toThrow('does not know')
  })

  // On a computer without Electron's binary (the job of CI that runs these tests) there is none.
  const real = pakIn(resolve('node_modules/electron/dist'))
  it.skipIf(!existsSync(real))('are both in the Electron that is installed', () => {
    const before = readFileSync(real)
    const { file, cut } = trimPak(before)
    expect(cut.sounds).toBeGreaterThan(1e6)
    expect(cut.developerTools).toBeGreaterThan(1e6)
    expect(cut.sounds + cut.developerTools).toBeLessThan(15e6)
    expect(file.length).toBe(before.length - cut.sounds - cut.developerTools)
  })
})
