import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildPandocWorker, PANDOC_WASM } from '../testing/pandoc'
import { createPandocProgram, pandocFile } from './pandocProgram'
import type { PandocOutcome, PandocProgram } from './pandocProgram'

const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)
function done(outcome: PandocOutcome): Extract<PandocOutcome, { kind: 'done' }> {
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return outcome
}
/** Enough text that a call is still running when the test stops it. */
const LONG = Array.from({ length: 60_000 }, (_, i) => `Wort *${i}* und mehr.`).join('\n\n')

it('looks for Pandoc in the resources of the app, or in a checkout', () => {
  expect(pandocFile({ resourcesPath: '/r', appPath: '/a' })).toBe(
    join('/r', 'pandoc', 'pandoc.wasm'),
  )
  expect(pandocFile({ appPath: '/a' })).toBe(join('/a', '.dev', 'pandoc', 'pandoc.wasm'))
})

describe.skipIf(!PANDOC_WASM)('Pandoc in a thread', { timeout: 120_000 }, () => {
  let dir = ''
  let workerFile = ''
  let pandoc: PandocProgram
  const logged: string[] = []
  const program = (wasmFile = PANDOC_WASM!, worker = workerFile): PandocProgram =>
    createPandocProgram({ workerFile: worker, wasmFile, log: (message) => logged.push(message) })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ezetta-pandoc-'))
    workerFile = await buildPandocWorker(dir)
    mkdirSync(join(dir, 'Buch', 'teile'), { recursive: true })
    writeFileSync(
      join(dir, 'Buch', 'haupt.tex'),
      '\\input{teile/eins}\n\n\\input{../aussen}\n\nEnde.',
    )
    writeFileSync(join(dir, 'Buch', 'teile', 'eins.tex'), 'Der erste Teil.')
    writeFileSync(join(dir, 'aussen.tex'), 'Von nebenan.')
    pandoc = program()
  }, 60_000)
  afterAll(() => {
    pandoc.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  it('says which version it is', async () => {
    const { code, stdout } = done(await pandoc.run({ args: ['--version'] }))
    expect(code).toBe(0)
    expect(stdout).toMatch(/^pandoc 3\.15\b/)
  })

  it('writes a Word file to memory, from what the app gives it', async () => {
    const { code, written, stderr } = done(
      await pandoc.run({
        args: ['-f', 'markdown', '-t', 'docx', 'in.md', '-o', 'out.docx'],
        cwd: '/work',
        files: { '/work/in.md': '# Größe\n\nEin Satz.[^1]\n\n[^1]: Eine Note.' },
      }),
    )
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect([...written.keys()]).toEqual(['/work/out.docx'])
    expect(text(written.get('/work/out.docx')).slice(0, 2)).toBe('PK')
    // And reads it again.
    const back = await pandoc.run({
      args: ['-f', 'docx', '-t', 'plain', '/work/out.docx'],
      files: Object.fromEntries(written),
    })
    expect(done(back).stdout).toContain('Größe')
  })

  it('reads the parts of a LaTeX file in its folder, and says which lie outside', async () => {
    const place = '/up/up/document'
    const call = {
      args: ['-f', 'latex', '-t', 'plain', 'haupt.tex'],
      cwd: place,
      folders: { [place]: join(dir, 'Buch') },
    }
    const first = done(await pandoc.run(call))
    expect(first.stdout).toContain('Der erste Teil.')
    expect(first.stdout).toContain('Ende.')
    expect(first.stdout).not.toContain('Von nebenan.')
    expect(first.missed).toContain('/up/up/aussen.tex')
    // The writer lets it be read: this file, and nothing beside it.
    const second = done(
      await pandoc.run({
        ...call,
        folders: { ...call.folders, '/up/up/aussen.tex': join(dir, 'aussen.tex') },
      }),
    )
    expect(second.stdout).toContain('Von nebenan.')
  })

  it('answers with an error of its own', async () => {
    const { code, stderr } = done(await pandoc.run({ args: ['-f', 'nothing', '/none'] }))
    expect(code).not.toBe(0)
    expect(stderr).toContain('nothing')
  })

  it('is stopped when it takes too long or the writer has enough, and works after that', async () => {
    const long = {
      args: ['-f', 'markdown', '-t', 'epub', '/in.md', '-o', '/out'],
      files: { '/in.md': LONG },
    }
    expect((await pandoc.run({ ...long, timeoutMs: 200 })).kind).toBe('slow')
    const enough = new AbortController()
    setTimeout(() => enough.abort(), 200)
    expect((await pandoc.run({ ...long, signal: enough.signal })).kind).toBe('stopped')
    expect((await pandoc.run({ ...long, signal: AbortSignal.abort() })).kind).toBe('stopped')
    expect(done(await pandoc.run({ args: ['--version'] })).code).toBe(0)
  })

  it('does one call after the other', async () => {
    const calls = ['eins', 'zwei', 'drei'].map((word) =>
      pandoc.run({ args: ['-t', 'plain', '/in.md'], files: { '/in.md': word } }),
    )
    const answers = await Promise.all(calls)
    expect(answers.map((answer) => done(answer).stdout.trim())).toEqual(['eins', 'zwei', 'drei'])
  })

  it('is stopped with the app, also what waits, and not started again', async () => {
    const other = program()
    const calls = [1, 2].map(() =>
      other.run({ args: ['-t', 'epub', '/in.md', '-o', '/out'], files: { '/in.md': LONG } }),
    )
    setTimeout(() => other.stop(), 200)
    expect((await Promise.all(calls)).map(({ kind }) => kind)).toEqual(['stopped', 'stopped'])
    expect((await other.run({ args: ['--version'] })).kind).toBe('stopped')
  })

  it('is a failure with a reason when it is missing, damaged or breaks off', async () => {
    const gone = await program(join(dir, 'none.wasm')).run({ args: [] })
    expect(gone).toMatchObject({ kind: 'broken', reason: expect.stringContaining('ENOENT') })
    writeFileSync(join(dir, 'damaged.wasm'), 'no module')
    expect((await program(join(dir, 'damaged.wasm')).run({ args: [] })).kind).toBe('broken')
    // A module whose start is one instruction: unreachable.
    writeFileSync(
      join(dir, 'trap.wasm'),
      Buffer.from(
        '0061736d01000000010401600000030201000503010001071302066d656d6f72790200065f737461727400000a05010300000b',
        'hex',
      ),
    )
    const trap = await program(join(dir, 'trap.wasm')).run({ args: [] })
    expect(trap).toMatchObject({ kind: 'broken', reason: expect.stringContaining('unreachable') })
    const noThread = await program(PANDOC_WASM!, join(dir, 'none.cjs')).run({ args: [] })
    expect(noThread.kind).toBe('broken')
  })
})
