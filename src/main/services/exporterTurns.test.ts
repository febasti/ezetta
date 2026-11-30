import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OUTPUT_FILE } from '@core/export/build'
import { defaultProfile } from '@core/export/profile'
import { ProjectSession } from '@core/project/session'
import { createExporter, spawnCompiler } from './exporter'
import type { Compiler } from './exporter'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * How the exporter's work is ordered and read: exports and previews write the same folder and take
 * turns, and what the compiler prints is read as text whatever pieces it arrives in.
 */

const SVG =
  '<svg viewBox="0 0 419.53 595.28" width="419.53pt" height="595.28pt" xmlns="http://www.w3.org/2000/svg"></svg>'
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project(): Promise<{ root: string; session: ProjectSession; target: string }> {
  dir = await mkdtemp(join(tmpdir(), 'wm-turns-'))
  const root = join(dir, 'Arbeit')
  await mkdir(join(root, 'content'), { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(join(root, 'content', 'a.typ'), '= Anfang\n\nEin Satz.\n')
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value, target: join(dir, 'out', 'Arbeit.pdf') }
}

describe('exports and previews', () => {
  it('take turns: a preview asked for during an export waits for it', async () => {
    const { root, session, target } = await project()
    let atWork = 0
    let most = 0
    const order: string[] = []
    let exportStarted = (): void => undefined
    const compiling = new Promise<void>((resolve) => (exportStarted = resolve))
    const compiler: Compiler = async (cwd, options) => {
      const kind = options?.preview ? 'preview' : 'export'
      order.push(`${kind} starts`)
      if (kind === 'export') exportStarted()
      atWork += 1
      most = Math.max(most, atWork)
      await wait(options?.preview ? 5 : 120)
      if (options?.preview) await writeFile(join(cwd, '_build', 'preview', 'p-1.svg'), SVG)
      else await writeFile(join(cwd, OUTPUT_FILE), '%PDF-1.7\n1 0 obj << /Type /Page >> endobj\n')
      atWork -= 1
      order.push(`${kind} ends`)
      return { code: 0, output: '' }
    }
    const exporter = createExporter({
      host: { session: () => session, root } as unknown as ProjectHost,
      templatesDir: resolve('templates'),
      compiler,
      available: () => Promise.resolve(true),
      pickSavePath: () => Promise.resolve(target),
      log: () => undefined,
    })
    const exporting = exporter.run({
      profile: defaultProfile('apa-7'),
      dialogTitle: '',
      filterName: '',
      fileName: 'Arbeit.pdf',
    })
    // The export is compiling when the preview is asked for.
    await compiling
    expect(order).toEqual(['export starts'])
    const previewing = exporter.preview()
    expect(await exporting).toMatchObject({ ok: true, path: target, pages: 1 })
    expect(await previewing).toMatchObject({ ok: true, pages: 1 })
    expect(most).toBe(1)
    expect(order).toEqual(['export starts', 'export ends', 'preview starts', 'preview ends'])
  })
})

describe('what the compiler prints', () => {
  // A stand-in for the compiler that prints a message in two pieces, cut inside a character.
  it.skipIf(process.platform === 'win32')(
    'is read as text, also where a character arrives in two pieces',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'wm-turns-'))
      const standIn = join(dir, 'typst')
      await writeFile(
        standIn,
        [
          '#!/bin/sh',
          "printf 'content/Einf\\303' >&2",
          'sleep 0.2',
          "printf '\\274hrung/a.typ:3:1: error: unclosed delimiter\\n' >&2",
          'exit 1',
          '',
        ].join('\n'),
        { mode: 0o755 },
      )
      const run = await spawnCompiler(standIn)(dir)
      expect(run.code).toBe(1)
      expect(run.output).toBe('content/Einführung/a.typ:3:1: error: unclosed delimiter\n')
    },
  )
})
