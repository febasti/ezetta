import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { excerptSource, passageSource } from '@core/excerpts/write'
import { defaultProfile } from '@core/export/profile'
import { ProjectSession } from '@core/project/session'
import { createExporter, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/** Excerpts and the real Typst: nothing of them is printed, and each is Typst on its own. */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'

const TEXT = excerptSource('simmel1903', [
  passageSource('simmel1903', {
    place: 'S. 188',
    parts: [
      { text: 'Vorher [1], *2* und "drei" /* vier.\n\n', around: true },
      { text: '= Kein Titel: #let $5 @ https://a.b', mark: { color: '#2ea8e5', keys: [] } },
      { text: ' \\ und _mehr_ // Schluss.' },
    ],
    note: 'Meine *Notiz*',
  }),
  passageSource('simmel1903', {
    place: null,
    parts: [
      { text: '', picture: 'assets/karte.png', mark: { color: '#ff6666', keys: ['BILD0001'] } },
      { text: '\n\n' },
      { text: '+ Abgetippt', mark: { color: '#ff6666', keys: ['BILD0001'] } },
    ],
  }),
])
/** One grey dot. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg=='

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'ez-excerpts-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root)
  const created = await ProjectSession.create(
    createRootedFs(root, () => Promise.resolve()),
    'Meine Arbeit',
    'de',
  )
  if (!created.ok) throw new Error('no project')
  const work = { id: 'simmel1903', type: 'book', title: 'Das Geistesleben' }
  await writeFile(join(root, 'library.json'), JSON.stringify([work]))
  await mkdir(join(root, 'content'), { recursive: true })
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'karte.png'), Buffer.from(PNG, 'base64'))
  await writeFile(join(root, 'content', 'eins.typ'), '= Eins\n\nEin Satz @simmel1903[S. 3].\n')
  return root
}

/** The pages of the whole project, as they are drawn. */
async function pages(root: string): Promise<string[]> {
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error('not opened')
  const session = opened.value
  const exporter = createExporter({
    host: { session: () => session, root } as unknown as ProjectHost,
    templatesDir: resolve('templates'),
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(null),
    log: () => undefined,
  })
  const answer = await exporter.preview({ ...defaultProfile('apa-7'), template: 'monographie' })
  expect(answer).toMatchObject({ ok: true, diagnostics: [] })
  const folder = join(root, '_build', 'preview')
  const names = (await readdir(folder)).filter((name) => name.endsWith('.svg')).sort()
  return Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')))
}

describe.skipIf(!installed)('excerpts, with the real Typst compiler', () => {
  it('change nothing of what is printed', { timeout: 60_000 }, async () => {
    const root = await project()
    const before = await pages(root)
    expect(before.length).toBeGreaterThan(0)
    await mkdir(join(root, 'excerpts'))
    await writeFile(join(root, 'excerpts', 'simmel1903.typ'), TEXT)
    expect(await pages(root)).toEqual(before)
  })

  it('compile outside the app, with every sign of the source as it is', async () => {
    const root = await project()
    await writeFile(
      join(root, 'allein.typ'),
      `${TEXT}\n#bibliography(bytes("@book{simmel1903, title = {A}, year = {1903}}"))\n`,
    )
    const run = promisify(execFile)
    const args = ['compile', '--root', root, join(root, 'allein.typ'), join(root, 'allein.pdf')]
    await expect(run(binary, args)).resolves.toMatchObject({ stderr: '' })
  })
})
