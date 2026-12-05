import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultProfile } from '@core/export/profile'
import { inFootnoteStyleOf, IN_FOOTNOTE_STYLES } from '@core/export/styles'
import { ProjectSession } from '@core/project/session'
import { createExporter, loadTemplates, spawnCompiler, spawnEvaluator } from './exporter'
import { findTypst } from './mathRenderer'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * A citation style with footnotes makes the note of a citation itself. In a footnote the writer
 * wrote it must not: the compiler would make a footnote in the footnote.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

const LIBRARY = [
  '@book{kant, author={Kant, Immanuel}, title={Kritik der reinen Vernunft}, year={1998}, publisher={Meiner}}',
  '@book{arendt, author={Arendt, Hannah}, title={Vita activa}, year={1960}, publisher={Kohlhammer}}',
].join('\n')

/** Three footnotes of the writer's, with four citations in them, and one citation in the text. */
const SHEET = [
  '= Belege',
  '',
  'Nur ein Beleg.#footnote[@kant[S. 5].]',
  '',
  'Mit Vorwort.#footnote[Vgl. @kant[S. 6]; anders @arendt[S. 2].]',
  '',
  'In Prosa.#footnote[So #cite(<arendt>, supplement: [S. 7], form: "prose").]',
  '',
  'Im Text. @arendt[S. 3]',
].join('\n')
const NOTES = 4

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project(sheet = SHEET) {
  dir = await mkdtemp(join(tmpdir(), 'ez-notes-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await mkdir(join(root, 'content'), { recursive: true })
  await writeFile(join(root, 'content', 'belege.typ'), sheet)
  await writeFile(join(root, 'library.bib'), LIBRARY)
  // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
  if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value }
}

const exporterFor = (root: string, session: ProjectSession) =>
  createExporter({
    host: { session: () => session, root } as unknown as ProjectHost,
    templatesDir: TEMPLATES,
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(null),
    log: () => undefined,
  })

const countNotes = async (root: string, main?: string): Promise<number> => {
  const run = await spawnEvaluator(binary)(root, 'query(footnote).len()', {
    fontPaths: [join(TEMPLATES, 'fonts')],
    ...(main ? { main } : {}),
  })
  expect(run.code).toBe(0)
  return JSON.parse(run.stdout) as number
}

describe('the style for a citation inside a footnote', () => {
  it('is there for every style with footnotes, sets text, and ends without a full stop', async () => {
    expect(inFootnoteStyleOf('chicago-notes')).not.toBeNull()
    expect(inFootnoteStyleOf('apa-7')).toBeNull()
    for (const name of IN_FOOTNOTE_STYLES) {
      const style = await readFile(join(TEMPLATES, name), 'utf8')
      expect(style).toContain('class="in-text"')
      expect(style.slice(style.indexOf('<citation '))).toMatch(/^[^>]*>\s*<layout delimiter="; ">/)
    }
  })
})

describe.skipIf(!installed)('citations in footnotes, with the real Typst compiler', () => {
  it('make no footnote in a footnote, with any template', { timeout: 180_000 }, async () => {
    const { templates } = await loadTemplates(TEMPLATES)
    const { root, session } = await project()
    const exporter = exporterFor(root, session)
    for (const { info } of templates) {
      const profile = { ...defaultProfile('chicago-notes'), template: info.id }
      const done = await exporter.preview(profile)
      expect(done, info.id).toMatchObject({ ok: true, diagnostics: [] })
      expect(await countNotes(root), info.id).toBe(NOTES)
    }
  })

  it('settle in the margin, in the writer’s own notes', { timeout: 60_000 }, async () => {
    const { root, session } = await project(
      'Eins.#footnote[Vgl. @kant[S. 1].]\n\nZwei.#footnote[Vgl. @arendt[S. 2].]\n',
    )
    const profile = { ...defaultProfile('chicago-notes'), template: 'tufte' }
    const done = await exporterFor(root, session).preview(profile)
    expect(done).toMatchObject({ ok: true, diagnostics: [] })
    expect(await countNotes(root)).toBe(2)
  })

  it('settle in the margin, in the notes the style makes', { timeout: 60_000 }, async () => {
    const { root, session } = await project(
      'Eins. @kant[S. 1]\n\nZwei. @arendt[S. 1]\n\nBeide @kant @arendt.\n',
    )
    const exporter = exporterFor(root, session)
    for (const template of ['tufte', 'morris']) {
      const done = await exporter.preview({ ...defaultProfile('chicago-notes'), template })
      expect(done, template).toMatchObject({ ok: true, diagnostics: [] })
      expect(await countNotes(root), template).toBe(3)
    }
  })

  it('make none in a Typst project either', { timeout: 60_000 }, async () => {
    const { root, session } = await project()
    const name = inFootnoteStyleOf('chicago-notes')!
    const built = await session.typstProject(
      {
        marks: 'hide',
        comments: 'remove',
        citationStyle: 'chicago-notes',
        footnoteStyle: { name, content: await readFile(join(TEMPLATES, name), 'utf8') },
      },
      await readFile(join(TEMPLATES, 'defaults.typ'), 'utf8'),
    )
    if (!built.ok) throw new Error('not built')
    const folder = join(root, '..', 'typst')
    for (const file of built.value.files) {
      await mkdir(dirname(join(folder, file.path)), { recursive: true })
      await writeFile(join(folder, file.path), file.content)
    }
    await writeFile(
      join(folder, 'main.typ'),
      '#import "ezetta/project.typ": meta, body, defaults\n#show: defaults\n#body\n#meta.bibliography\n',
    )
    expect(await countNotes(folder, 'main.typ')).toBe(NOTES)
  })
})
