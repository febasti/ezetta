import { existsSync } from 'node:fs'
import { chmod, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectSession } from '@core/project/session'
import {
  compilerAvailable,
  countPages,
  createExporter,
  listFontVariants,
  loadTemplates,
  spawnCompiler,
  spawnEvaluator,
} from './exporter'
import type { Compiler, Evaluator } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'
import type { ProjectHost } from './projectHost'
import { defaultProfile } from '@core/export/profile'
import { spotsOf } from '@core/export/spots'
import { parseStyle } from '@core/export/style'

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const TEMPLATES = resolve('templates')

/** A 1 × 1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** A page of the preview: an empty A5 page, as the compiler writes it. */
const SVG = (width = 419.53, height = 595.28): string =>
  `<svg viewBox="0 0 ${width} ${height}" width="${width}pt" height="${height}pt" xmlns="http://www.w3.org/2000/svg"></svg>`

const BIB = '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n'

const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung <sec-einleitung>',
    '',
    'Ein Satz mit ::Markierung::, einer Fußnote#footnote[Ein Fuß mit @smith2020.] und Beleg @smith2020[S. 4].',
    '/* Das ist noch offen */',
    '',
    'Siehe @sec-methoden und @eq-energie und @fig-bild und @tbl-werte.',
    '',
    '$ E = m c^2 $ <eq-energie>',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild]) <fig-bild>',
  ].join('\n'),
  'methoden/design.typ': [
    '= Methoden <sec-methoden>',
    '',
    'Zurück zu @sec-einleitung.',
    '',
    '#figure(table(columns: 2, table.header[A][B], [1], [2]), caption: [Werte]) <tbl-werte>',
    '',
    '#quote(block: true)[Ein langes Zitat, das in einem eigenen Block steht.]',
  ].join('\n'),
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function project(sheets: Record<string, string> = SHEETS) {
  dir = await mkdtemp(join(tmpdir(), 'wm-export-'))
  const root = join(dir, 'Arbeit')
  await mkdir(root, { recursive: true })
  const fs = createRootedFs(root, () => Promise.resolve())
  const created = await ProjectSession.create(fs, 'Meine Arbeit', 'de')
  if (!created.ok) throw new Error('no project')
  await writeFile(join(root, 'library.bib'), BIB)
  // The works of these tests are a BibTeX file; a new project starts with one of CSL data.
  if (!(await created.value.addBibliography('library.bib')).ok) throw new Error('no literature')
  await mkdir(join(root, 'assets'), { recursive: true })
  await writeFile(join(root, 'assets', 'bild.png'), PNG)
  for (const [path, text] of Object.entries(sheets)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  // Open it again, now that its files are there.
  const opened = await ProjectSession.open(fs)
  if (!opened.ok) throw new Error('not opened')
  return { root, session: opened.value, target: join(dir, 'out', 'Arbeit.pdf') }
}

function exporter(
  session: ProjectSession,
  root: string,
  target: string | null,
  customTemplatesDir?: string,
  folderTarget: string | null = null,
) {
  const host = { session: () => session, root } as unknown as ProjectHost
  return createExporter({
    host,
    templatesDir: TEMPLATES,
    ...(customTemplatesDir ? { customTemplatesDir } : {}),
    compiler: spawnCompiler(binary),
    evaluate: spawnEvaluator(binary),
    available: () => Promise.resolve(installed),
    pickSavePath: () => Promise.resolve(target),
    pickFolderPath: () => Promise.resolve(folderTarget),
    log: () => undefined,
  })
}

describe('loadTemplates', () => {
  it('finds the bundled templates with their options, the shared engine and the prelude', async () => {
    const { templates, prelude } = await loadTemplates(TEMPLATES)
    expect(templates.map((t) => t.info.id).sort()).toEqual([
      'aldus',
      'almanach',
      'baskerville',
      'bauhaus',
      'bericht',
      'bodoni',
      'deco',
      'essay',
      'gazette',
      'gill',
      'handbuch',
      'klartext',
      'knuth',
      'lubalin',
      'manifest',
      'manuskript',
      'monographie',
      'morris',
      'raster',
      'roman',
      'sachbuch',
      'salon',
      'terminal',
      'tschichold',
      'tufte',
      'zeitschrift',
    ])
    const thesis = templates.find((t) => t.info.id === 'monographie')!
    expect(thesis.files.map((f) => f.path).sort()).toEqual([
      'chicago-notes-in-footnote.csl',
      'lib.typ',
      'marginalia.typ',
      'style.toml',
    ])
    expect(thesis.files.find((f) => f.path === 'lib.typ')!.content).toContain('#import "style.typ"')
    expect(thesis.info.options.map((o) => o.id)).toContain('chapter_new_page')
    expect(prelude).toContain('app-bibliography-title')
  })
  it('finds nothing in a folder that is not there', async () => {
    expect((await loadTemplates('/does/not/exist')).templates).toEqual([])
  })
})

describe('the warnings', () => {
  it('list a citation the bibliography has no work for, in its sheet and line', async () => {
    const { root, session } = await project({
      'a/eins.typ': '= Eins\n\nWie @smith2020 und @niemand zeigen.\n',
    })
    const run = exporter(session, root, null)
    expect((await run.info()).warnings.unknownCitations).toEqual([
      { sheet: 'a/eins.typ', line: 3, key: 'niemand' },
    ])
  })

  it('list a passage that prints nothing: a work cited by its place alone, with no place', async () => {
    const { root, session } = await project({
      'a/eins.typ':
        '= Eins\n\nEine Stelle @bibel[Joh 3,16].\n\nUnd keine @bibel, mit @smith2020.\n',
    })
    await writeFile(
      join(root, 'library.json'),
      JSON.stringify([{ id: 'bibel', type: 'book', title: 'Die Bibel', 'citation-label': '*' }]),
    )
    const again = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
    if (!again.ok) throw new Error('not opened')
    const run = exporter(again.value, root, null)
    const { warnings } = await run.info()
    expect(warnings.emptyPassages).toEqual([{ sheet: 'a/eins.typ', line: 5, key: 'bibel' }])
    expect(warnings.unknownCitations).toEqual([])
    void session
  })
})

describe('the warnings about images', () => {
  const PLACEHOLDER =
    '#figure(\n  rect(width: 100%, height: 6cm),\n  caption: [Folgt],\n) <fig-k4x9tm>'

  it('list a figure whose image is not chosen yet, in its sheet and line', async () => {
    const { root, session } = await project({
      'a/eins.typ': `= Eins\n\n${PLACEHOLDER}\n\n#figure(image("assets/bild.png"), caption: [Da]) <fig-da>\n`,
    })
    const run = exporter(session, root, null)
    expect((await run.info()).warnings.emptyImages).toEqual([{ sheet: 'a/eins.typ', line: 3 }])
  })
})

describe('a project that names a template this computer does not have', () => {
  it('is told so, and gets the pages of the default template meanwhile', async () => {
    const { root, session } = await project()
    const saved = session.exportProfile()
    expect((await exporter(session, root, null).info()).missingTemplate).toBeNull()
    await session.saveExportProfile({ ...saved, template: 'meine-arbeit' })
    const info = await exporter(session, root, null).info()
    expect(info.missingTemplate).toBe('meine-arbeit')
    expect(info.profile.template).toBe('monographie')
    // The project still names its own.
    expect(session.exportProfile().template).toBe('meine-arbeit')
  })
})

describe('the warning about a comment that is not closed', () => {
  it('names the sheet and line where the comment starts, and no closed comment', async () => {
    const { root, session } = await project({
      'a/eins.typ': '= Eins\n\nGeschlossen /* so */ und gut.\n',
      'a/zwei.typ': '= Zwei\n\nDas ist und/*oder* ein Versehen.\n\nDieser Absatz fehlte im PDF.\n',
    })
    const run = exporter(session, root, null)
    expect((await run.info()).warnings.openComments).toEqual([{ sheet: 'a/zwei.typ', line: 3 }])
  })
})

describe('the preview', () => {
  /** A compiler that makes `pages` page images, or none, after `ms`. */
  function fakeCompiler(
    options: { pages?: number; ms?: number; code?: number; output?: string } = {},
  ): {
    compiler: Compiler
    calls: number[]
  } {
    const calls: number[] = []
    const compiler: Compiler = async (cwd, o) => {
      calls.push(calls.length + 1)
      expect(o).toMatchObject({ preview: true, format: 'svg' })
      await new Promise((resolve) => setTimeout(resolve, options.ms ?? 0))
      if (o?.signal?.aborted) return { code: null, output: '' }
      for (let i = 1; i <= (options.pages ?? 3); i += 1)
        await writeFile(o!.out!.replace('{p}', String(i)), SVG())
      return { code: options.code ?? 0, output: options.output ?? '' }
    }
    return { compiler, calls }
  }
  const withCompiler = (
    session: ProjectSession,
    root: string,
    compiler: Compiler,
    evaluate?: Evaluator,
  ) =>
    createExporter({
      host: { session: () => session, root } as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler,
      ...(evaluate ? { evaluate } : {}),
      available: () => Promise.resolve(true),
      pickSavePath: () => Promise.resolve(null),
      log: () => undefined,
    })

  it('compiles the project into page images and says how many there are', async () => {
    const { root, session } = await project()
    const { compiler } = fakeCompiler({ pages: 4 })
    const result = await withCompiler(session, root, compiler).preview()
    expect(result).toMatchObject({ ok: true, pages: 4, diagnostics: [] })
    // Pages that are alike have the same mark, so a page that did not change is not loaded again.
    expect(result.ok && new Set(result.sizes.map((page) => page.hash)).size).toBe(1)
    // The sheets were prepared for it, like for an export.
    expect(await readFile(join(root, '_build', 'main.typ'), 'utf8')).toContain('project')
  })

  it('gives the size of each page and the headings on them', async () => {
    const { root, session } = await project()
    const compiler: Compiler = async (_cwd, o) => {
      await writeFile(o!.out!.replace('{p}', '1'), SVG())
      await writeFile(o!.out!.replace('{p}', '2'), SVG(595.28, 419.53))
      // Something that is not a page is no page.
      await writeFile(join(dirname(o!.out!), 'notes.txt'), 'x')
      return { code: 0, output: '' }
    }
    const asked: string[] = []
    const evaluate: Evaluator = (cwd, code) => {
      asked.push(code)
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          outline: [
            { level: 1, number: '1', text: 'Einleitung', page: 1, y: 72 },
            { level: 2, number: '1.1', text: 'Später', page: 5, y: 10 },
          ],
          spots: {
            marks: [
              { id: 'heading_1', s: 'a', em: 20, page: 1, px: 60, py: 72 },
              { id: 'heading_1', s: 'z', page: 1, px: 360, py: 96 },
            ],
            page: [
              {
                ...{ w: 419.53, h: 595.28, facing: false, em: 10, leading: 4 },
                ...{ top: 60, bottom: 60, inside: 60, outside: 60 },
                ...{ 'has-notes': false, notes: 0, 'notes-gap': 0, cols: 1, 'col-gap': 0 },
              },
            ],
          },
        }),
      })
    }
    const result = await withCompiler(session, root, compiler, evaluate).preview()
    expect(result).toMatchObject({
      ok: true,
      pages: 2,
      sizes: [
        { width: 419.53, height: 595.28 },
        { width: 595.28, height: 419.53 },
      ],
      // A heading on a page the preview does not have is left out.
      outline: [{ level: 1, number: '1', text: 'Einleitung', page: 1, y: 72 }],
      // Where an element stands, as the engine's marks say.
      spots: { page: { width: 419.53, em: 10 } },
    })
    expect(asked[0]).toContain('query(heading)')
    expect(asked[0]).toContain('query(<ezetta-spot>)')
    expect(result.ok && result.spots?.list[0]).toMatchObject({
      element: 'heading_1',
      page: 1,
      y0: 72,
      y1: 96,
    })
  })

  it('still shows the pages when the headings cannot be listed', async () => {
    const { root, session } = await project()
    const evaluate: Evaluator = () => Promise.resolve({ code: 1, stdout: '' })
    const result = await withCompiler(session, root, fakeCompiler().compiler, evaluate).preview()
    expect(result).toMatchObject({ ok: true, pages: 3, outline: [], spots: null })
  })

  it('removes the pages of an earlier preview, so a shorter document keeps none of them', async () => {
    const { root, session } = await project()
    const run = withCompiler(session, root, fakeCompiler({ pages: 5 }).compiler)
    expect(await run.preview()).toMatchObject({ pages: 5 })
    const shorter = withCompiler(session, root, fakeCompiler({ pages: 2 }).compiler)
    expect(await shorter.preview()).toMatchObject({ pages: 2 })
  })

  it('reports what went wrong, with the sheet and line', async () => {
    const { root, session } = await project()
    const { compiler } = fakeCompiler({
      pages: 0,
      code: 1,
      output: 'error: unknown variable: foo\n  ┌─ _build/content/einleitung/einleitung.typ:3:1\n',
    })
    const result = await withCompiler(session, root, compiler).preview()
    expect(result).toMatchObject({ ok: false, reason: 'failed' })
    expect(result.diagnostics.length).toBeGreaterThan(0)
  })

  it('lets a newer preview supersede one that is still running', async () => {
    const { root, session } = await project()
    let calls = 0
    const compiler: Compiler = async (cwd, o) => {
      calls += 1
      const mine = calls
      await new Promise((resolve) => setTimeout(resolve, mine === 1 ? 150 : 5))
      if (o?.signal?.aborted) return { code: null, output: '' }
      await writeFile(o!.out!.replace('{p}', '1'), SVG())
      return { code: 0, output: '' }
    }
    const run = withCompiler(session, root, compiler)
    const first = run.preview()
    const second = run.preview()
    expect(await first).toMatchObject({ ok: false, reason: 'superseded' })
    expect(await second).toMatchObject({ ok: true, pages: 1 })
  })

  it('says so when there is no compiler', async () => {
    const { root, session } = await project()
    const run = createExporter({
      host: { session: () => session, root } as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler: fakeCompiler().compiler,
      available: () => Promise.resolve(false),
      pickSavePath: () => Promise.resolve(null),
      log: () => undefined,
    })
    expect(await run.preview()).toMatchObject({ ok: false, reason: 'no_compiler' })
  })
})

describe('the preview with a profile', () => {
  it('uses the profile it is given and not the saved one', async () => {
    const { root, session } = await project()
    let seen = ''
    const compiler: Compiler = async (cwd, o) => {
      seen = await readFile(join(cwd, '_build', 'main.typ'), 'utf8')
      await writeFile(o!.out!.replace('{p}', '1'), SVG())
      return { code: 0, output: '' }
    }
    const run = createExporter({
      host: { session: () => session, root } as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler,
      available: () => Promise.resolve(true),
      pickSavePath: () => Promise.resolve(null),
      log: () => undefined,
    })
    const saved = session.exportProfile()
    await run.preview({ ...saved, template: 'essay', options: { line_height: '1.5' } })
    expect(seen).toContain('line_height: "1.5"')
    // The saved profile is not touched by a preview.
    expect(session.exportProfile().template).toBe(saved.template)
  })

  it('is remembered as the first profile when it is saved', async () => {
    const { root, session } = await project()
    const run = exporter(session, root, null)
    await run.saveProfile({ ...session.exportProfile(), template: 'essay' })
    expect(session.exportProfile().template).toBe('essay')
  })
})

describe('the thumbnails', () => {
  /** A compiler that makes `pages` images, the n-th one with n bytes of padding so they can be told apart. */
  function pagesCompiler(pages: number, seen: { runs: number; options: unknown[] }): Compiler {
    return async (cwd, o) => {
      seen.runs += 1
      seen.options.push(o)
      for (let i = 1; i <= pages; i += 1)
        await writeFile(
          join(cwd, '_build', 'preview', `p-${i}.png`),
          Buffer.concat([PNG, Buffer.alloc(i)]),
        )
      return { code: 0, output: '' }
    }
  }
  const make = (compiler: Compiler, available = true) =>
    createExporter({
      host: {} as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler,
      available: () => Promise.resolve(available),
      pickSavePath: () => Promise.resolve(null),
      log: () => undefined,
    })

  it('are the first page, the text, with no title page or contents before it', async () => {
    const seen = { runs: 0, options: [] as unknown[] }
    const result = await make(pagesCompiler(3, seen)).thumbnail('monographie', 'de')
    expect(Buffer.from(result.png!, 'base64').length).toBe(PNG.length + 1)
    // Small, and not in the project's folder.
    expect(seen.options[0]).toMatchObject({ preview: true, ppi: 96 })
  })

  it('are made once for a template that did not change, and again for another language', async () => {
    const seen = { runs: 0, options: [] as unknown[] }
    const run = make(pagesCompiler(1, seen))
    await run.thumbnail('essay', 'de')
    await run.thumbnail('essay', 'de')
    expect(seen.runs).toBe(1)
    await run.thumbnail('essay', 'en')
    expect(seen.runs).toBe(2)
  })

  it('are nothing for an unknown template or without a compiler', async () => {
    const seen = { runs: 0, options: [] as unknown[] }
    expect(await make(pagesCompiler(1, seen)).thumbnail('gibt-es-nicht', 'de')).toEqual({
      png: null,
    })
    expect(await make(pagesCompiler(1, seen), false).thumbnail('essay', 'de')).toEqual({
      png: null,
    })
    expect(seen.runs).toBe(0)
  })

  it('are nothing when the compiler fails', async () => {
    const failing: Compiler = () => Promise.resolve({ code: 1, output: 'error' })
    expect(await make(failing).thumbnail('essay', 'de')).toEqual({ png: null })
  })
})

describe.skipIf(!installed)('the thumbnails with the real Typst compiler', () => {
  // One run of the compiler for each template.
  it('make a picture of a page for every bundled template', { timeout: 60_000 }, async () => {
    const run = createExporter({
      host: {} as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      compiler: spawnCompiler(binary),
      available: () => Promise.resolve(true),
      pickSavePath: () => Promise.resolve(null),
      log: () => undefined,
    })
    for (const id of [
      'aldus',
      'almanach',
      'baskerville',
      'bauhaus',
      'bericht',
      'bodoni',
      'deco',
      'essay',
      'gazette',
      'gill',
      'handbuch',
      'klartext',
      'knuth',
      'lubalin',
      'manifest',
      'manuskript',
      'monographie',
      'morris',
      'raster',
      'roman',
      'sachbuch',
      'salon',
      'terminal',
      'tschichold',
      'tufte',
      'zeitschrift',
    ]) {
      const { png } = await run.thumbnail(id, 'de')
      expect(png, id).not.toBeNull()
      expect(Buffer.from(png!, 'base64').subarray(1, 4).toString('latin1')).toBe('PNG')
    }
  })
})

describe.skipIf(!installed)('the preview with the real Typst compiler', () => {
  it('makes one SVG per page of the thesis, with its size and the headings on it', async () => {
    const { root, session } = await project()
    const run = exporter(session, root, null)
    const result = await run.preview()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.pages).toBeGreaterThanOrEqual(2) // title page, contents, chapters
    const first = await readFile(join(root, '_build', 'preview', 'p-1.svg'), 'utf8')
    expect(first.startsWith('<svg')).toBe(true)
    // A4, upright.
    expect(result.sizes).toHaveLength(result.pages)
    expect(result.sizes[0]!.width).toBeCloseTo(595.28, 1)
    expect(result.sizes[0]!.height).toBeCloseTo(841.89, 1)
    // The chapters as the contents list them, numbered, on the pages after the contents; the
    // bibliography with no number.
    const chapters = result.outline.filter((h) => h.level === 1)
    expect(chapters.map((h) => [h.number, h.text])).toEqual([
      ['1', 'Einleitung'],
      ['2', 'Methoden'],
      [null, 'Literaturverzeichnis'],
    ])
    expect(chapters[0]!.page).toBeGreaterThan(1)
    expect(chapters[1]!.page).toBeGreaterThanOrEqual(chapters[0]!.page)
    // Cancelling the compiler stops it without leaving the pages half-made.
    const again = run.preview()
    const newer = run.preview()
    expect((await again).ok).toBe(false)
    expect((await newer).ok).toBe(true)
  })
})

/** A sheet with the elements the preview says the places of, and with what must not be counted among them. */
const PLACED: Record<string, string> = {
  'alles/alles.typ': [
    '= Kapitel <sec-a>',
    '',
    'Ein Absatz mit Fußnote#footnote[Ein Fuß.], Beleg @smith2020, `code`, #quote[kurz], $x$ und #link("https://example.org")[Link]. Siehe @sec-b und @tbl-w.',
    '',
    '- eins',
    '- zwei',
    '  - tiefer',
    '    + ganz tief',
    '',
    '+ erstens',
    '',
    '/ Begriff: Erklärung',
    '',
    '#divider()',
    '',
    '== Abschnitt <sec-b>',
    '',
    '#quote(block: true)[Das Original.]',
    '',
    '#quote(block: true)[Die Übersetzung.] <translation>',
    '',
    '#quote(block: true, attribution: [Jemand])[Ein Motto.] <epigraph>',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild]) <fig-bild>',
    '',
    '#image("assets/bild.png", width: 20%)',
    '',
    '#figure(table(columns: 2, [1], [- in einer Zelle]), caption: [Werte]) <tbl-w>',
    '',
    '#table(columns: 2, [1], [2])',
    '',
    '```typ',
    'code',
    '```',
    '',
    '$ E = m c^2 $',
    '',
    '===== Tief',
    '',
    'Ein Absatz am Ende.',
  ].join('\n'),
}

describe.skipIf(!installed)('where the elements stand with the real Typst compiler', () => {
  it('lists where each element of the template stands', async () => {
    const { root, session } = await project(PLACED)
    const run = exporter(session, root, null)
    const result = await run.preview()
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    const spots = result.spots!
    const count = (key: string): number => spotsOf(spots, key).length
    expect(
      Object.fromEntries(
        [
          ...['heading', 'heading_1', 'heading_2', 'heading_3', 'heading_4', 'initial', 'list'],
          ...['terms', 'quote_inline', 'quote', 'translation', 'epigraph', 'divider', 'figure'],
          ...['table', 'references', 'citations', 'footnote', 'contents', 'bibliography', 'code'],
          ...['code_inline', 'equation', 'link', 'highlight'],
        ].map((key) => [key, count(key)]),
      ),
    ).toEqual({
      // The chapter, the contents' and the bibliography's titles; all headings are those of every
      // level, and one below the fourth is set as the fourth.
      heading: 5,
      heading_1: 3,
      heading_2: 1,
      heading_3: 0,
      heading_4: 1,
      // The template begins no chapter with an initial.
      initial: 0,
      // The bullets and the numbers; a list in a list is a part of it. With the one in the table.
      list: 3,
      terms: 1,
      quote_inline: 1,
      // The original; its translation and the epigraph are elements of their own.
      quote: 1,
      translation: 1,
      epigraph: 1,
      divider: 1,
      // A figure with its image is one, an image by itself another.
      figure: 2,
      // A table the engine draws anew is one table.
      table: 2,
      // To the section and to the table; the citation is none of them.
      references: 2,
      citations: 1,
      footnote: 1,
      contents: 1,
      bibliography: 1,
      code: 1,
      code_inline: 1,
      // On a line of its own; one in a line of the text has nothing a template sets in place.
      equation: 1,
      link: 1,
      highlight: 0,
    })
    // In the order of the text.
    const order = spotsOf(spots, 'heading').map((s) => s.page * 10000 + s.y0)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('counts the initials of a template that begins its chapters with one', async () => {
    const { root, session } = await project(PLACED)
    const profile = { ...defaultProfile('apa-7'), template: 'aldus' }
    const result = await exporter(session, root, null).preview(profile)
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    const [initial] = spotsOf(result.spots!, 'initial')
    // It stands under the chapter's heading, on its page.
    const chapter = result.outline.find((h) => h.text === 'Kapitel')!
    expect(initial!.page).toBe(chapter.page)
    expect(initial!.y0).toBeGreaterThan(chapter.y)
    // Looking for the first paragraph leaves a table whole that stands in no figure: its cells are
    // not text to read through.
    expect(spotsOf(result.spots!, 'table')).toHaveLength(2)
  })

  it('sets no initial in a chapter that begins with a table, and leaves the table whole', async () => {
    const { root, session } = await project({
      'alles/alles.typ': [
        '= Kapitel',
        '',
        '#table(columns: 2, [Eins], [Zwei])',
        '',
        '#grid(columns: 2, [Drei], [Vier])',
        '',
        'Ein Absatz danach.',
      ].join('\n'),
    })
    const profile = { ...defaultProfile('apa-7'), template: 'aldus' }
    const result = await exporter(session, root, null).preview(profile)
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(spotsOf(result.spots!, 'table')).toHaveLength(1)
    expect(spotsOf(result.spots!, 'initial')).toEqual([])
  })
})

describe('countPages', () => {
  it('counts page objects and not the page tree', () => {
    const pdf = Buffer.from(
      '<< /Type /Pages >> << /Type /Page >> << /Type /Page>> << /Type /Pages /Kids [] >>',
    )
    expect(countPages(pdf)).toBe(2)
  })
})

describe.skipIf(!installed)('with the real Typst compiler', () => {
  it('prints the three kinds of quotation, with and without marks around block quotes', async () => {
    const quotes = [
      '= Zitate',
      '',
      '#quote(block: true, attribution: [Goethe, _Faust_])[Ein Motto, mit freier Quelle.] <epigraph>',
      '',
      'Davor #quote[inline] @smith2020[S. 3] danach.',
      '',
      '#quote(block: true, attribution: [@smith2020[S. 4]])[Mit Beleg als Quelle.]',
      '',
      '#quote(block: true, attribution: [@smith2020 @smith2020[S. 5]])[Zwei Belege.]',
      '',
      '#quote(block: true)[Ohne Quelle.]',
      '',
      '#quote(block: true, attribution: [Kant])[Mit freiem Text.]',
      '',
      '#quote(block: true)[Zwei Absätze.\n\nDer zweite.]',
    ].join('\n')
    const { root, session, target } = await project({ 'a/zitate.typ': quotes })
    // The setting that puts quotation marks around block quotes (the template draws them).
    expect((await session.setQuoteBlockMarks(true)).ok).toBe(true)
    const result = await exporter(session, root, target).run({
      profile: defaultProfile('apa-7'),
      dialogTitle: 'Speichern',
      filterName: 'PDF',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: true, path: target })
    // And without the setting.
    expect((await session.setQuoteBlockMarks(false)).ok).toBe(true)
    expect(
      await exporter(session, root, target).run({
        profile: defaultProfile('apa-7'),
        dialogTitle: 'Speichern',
        filterName: 'PDF',
        fileName: 'x.pdf',
      }),
    ).toMatchObject({ ok: true })
  })

  it('prints a figure without an image as an empty frame, numbered with the others', async () => {
    const { root, session, target } = await project({
      'a/eins.typ': `= Eins\n\n#figure(\n  rect(width: 100%, height: 6cm),\n  caption: [Folgt],\n) <fig-k4x9tm>\n\nSiehe @fig-k4x9tm.\n`,
    })
    const result = await exporter(session, root, target).run({
      profile: defaultProfile('apa-7'),
      dialogTitle: 'Speichern',
      filterName: 'PDF',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: true, path: target })
  })

  it('exports the whole project to a PDF where it was asked to, and reports what is open', async () => {
    const { root, session, target } = await project()
    const run = exporter(session, root, target)
    const info = await run.info()
    expect(info.compiler).toBe(true)
    expect(info.warnings).toMatchObject({ comments: 1, highlights: 1 })
    expect(info.warnings.references).toEqual([])
    expect(info.warnings.unknownCitations).toEqual([])
    const result = await run.run({
      profile: { ...defaultProfile('apa-7'), options: { line_height: '1.5' } },
      dialogTitle: 'Speichern',
      filterName: 'PDF',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: true, path: target })
    if (!result.ok) return
    const pdf = await readFile(target)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    // Title page, contents, and the chapters.
    expect(result.pages).toBeGreaterThanOrEqual(4)
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    // The profile is kept in the project.
    expect(await readFile(join(root, 'project.toml'), 'utf8')).toContain('line_height = "1.5"')
    // The project's own sheets are as they were.
    expect(await readFile(join(root, 'content/einleitung/einleitung.typ'), 'utf8')).toBe(
      SHEETS['einleitung/einleitung.typ'],
    )
  }, 120_000)

  it('shows highlights and comments for a review, and still compiles', async () => {
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run({
      profile: { ...defaultProfile('chicago-author-date'), marks: 'show', comments: 'footnote' },
      dialogTitle: 'x',
      filterName: 'x',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: true })
    const main = await readFile(join(root, '_build/content/einleitung/einleitung.typ'), 'utf8')
    expect(main).toContain('#highlight[Markierung]')
    expect(main).toContain('#footnote[Das ist noch offen]')
  }, 120_000)

  it('leaves out highlighted text wherever it stands, and still compiles', async () => {
    const { root, session, target } = await project({
      'a/eins.typ': [
        '= Eins ::ganz:: <sec-eins>',
        '',
        'Ein ::Wort::. ::Weg:: - da, siehe @fig-a::nn::s und "::so:: gut".',
        '::Eine ganze',
        'Zeile:: im Absatz.#footnote[::Nur das::]',
        '',
        '- ::Punkt::',
        '- bleibt ::nicht::',
        '',
        '/ ::Begriff::: Erklärung',
        '',
        '== ::Weg damit:: <sec-weg>',
        '',
        '::*Alles* #footnote[mit ::allem:: darin] weg::',
        '',
        '#quote(block: true, attribution: [::vgl.:: @smith2020])[Zitat ::nein::]',
        '',
        '#figure(',
        '  table(columns: 2, [::a::], [- ::b::], [c], [d]),',
        '  caption: [Eine ::lange:: Tabelle],',
        ') <tbl-a>',
        '',
        '#figure(rect(width: 100%, height: 1cm), caption: [Bild ::hier::]) <fig-a>',
      ].join('\n'),
    })
    const result = await exporter(session, root, target).run({
      profile: { ...defaultProfile('apa-7'), marks: 'omit' },
      dialogTitle: 'x',
      filterName: 'x',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: true })
    const copy = await readFile(join(root, '_build/content/a/eins.typ'), 'utf8')
    expect(copy).not.toMatch(/::|ganz|Wort|Nur das|Punkt|Weg|Alles|nein|lange/)
    expect(await readFile(join(root, 'project.toml'), 'utf8')).toContain('marks = "omit"')
  }, 120_000)

  it('says which sheet and line an error is in, and writes no PDF', async () => {
    const { root, session, target } = await project({
      'a/eins.typ': '= Eins\n\nAlles gut.\n',
      'a/zwei.typ': 'Eine Zeile.\n\nNoch eine #unbekannt(3) Zeile.\n',
    })
    const result = await exporter(session, root, target).run({
      profile: defaultProfile('apa-7'),
      dialogTitle: 'x',
      filterName: 'x',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: false, reason: 'failed' })
    if (result.ok) return
    const error = result.diagnostics.find((d) => d.severity === 'error')
    expect(error).toMatchObject({ sheet: 'a/zwei.typ', line: 3 })
    expect(error!.message).toMatch(/unknown variable/)
    await expect(readFile(target)).rejects.toThrow()
  }, 120_000)

  it('reports a reference to a heading that is not there before it compiles, and in the error', async () => {
    const { root, session, target } = await project({
      'a/eins.typ': '= Eins <sec-eins>\n\nSiehe @sec-fehlt.\n',
    })
    const run = exporter(session, root, target)
    expect((await run.info()).warnings.references).toEqual([
      { sheet: 'a/eins.typ', line: 3, label: 'sec-fehlt' },
    ])
    const result = await run.run({
      profile: defaultProfile('apa-7'),
      dialogTitle: 'x',
      filterName: 'x',
      fileName: 'x.pdf',
    })
    expect(result).toMatchObject({ ok: false })
  }, 120_000)

  it('does nothing when the save dialog is cancelled', async () => {
    const { root, session } = await project()
    const result = await exporter(session, root, null).run({
      profile: defaultProfile('apa-7'),
      dialogTitle: 'x',
      filterName: 'x',
      fileName: 'x.pdf',
    })
    expect(result).toEqual({ ok: false, reason: 'cancelled', diagnostics: [] })
  })
})

// A program that does not answer: a script, which Windows does not run this way.
describe.skipIf(process.platform === 'win32')('a compiler that does not answer', () => {
  it('is given up after the time limit, as no compiler and no fonts, and said in the log', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wm-silent-'))
    try {
      const silent = join(dir, 'typst')
      await writeFile(silent, '#!/bin/sh\nsleep 30\n')
      await chmod(silent, 0o755)
      const log = vi.fn()
      const started = Date.now()
      expect(await compilerAvailable(silent, { timeoutMs: 300, log })).toBe(false)
      expect(await listFontVariants(silent, [], { timeoutMs: 300, log })).toEqual([])
      expect(Date.now() - started).toBeLessThan(5_000)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('typst --version did not answer'))
      expect(log).toHaveBeenCalledWith(expect.stringContaining('typst fonts did not answer'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

/** A font of the system, not one of the compiler's own (macOS). */
const SYSTEM_FONT = '/System/Library/Fonts/Supplemental/Georgia.ttf'

describe.skipIf(!installed || !existsSync(SYSTEM_FONT))('the fonts of the system', () => {
  it('are listed with their variants, and the compiler sets them', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wm-fonts-'))
    try {
      const families = await listFontVariants(binary, [])
      const georgia = families.find((f) => f.name === 'Georgia')
      expect(georgia?.variants.map((v) => v.style)).toContain('italic')
      expect(families.map((f) => f.name)).toContain('Libertinus Serif')

      await mkdir(join(dir, 'p', '_build'), { recursive: true })
      await writeFile(join(dir, 'p', '_build', 'main.typ'), '#set text(font: "Georgia")\nHallo\n')
      const result = await spawnCompiler(binary)(join(dir, 'p'))
      expect(result.output).not.toMatch(/unknown font family/i)
      expect(result.code).toBe(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('the math font of the bundled templates', () => {
  it('is Libertinus Math where the text is set in Libertinus Serif, and the app brings it', async () => {
    for (const template of ['monographie', 'essay']) {
      const style = parseStyle(
        await readFile(join(TEMPLATES, template, 'style.toml'), 'utf8'),
      ).style
      expect(style['body']!['font'], template).toBe('Libertinus Serif')
      expect(style['equation']!['math_font'], template).toBe('libertinus')
    }
    expect(existsSync(join(TEMPLATES, 'fonts', 'LibertinusMath-Regular.otf'))).toBe(true)
    expect(existsSync(join(TEMPLATES, 'fonts', 'Libertinus-OFL.txt'))).toBe(true)
  })
})

/** A Typst template as the app keeps it: a folder with what it is, its main file, and a file of the template's own. */
async function typstTemplate(main: string): Promise<string> {
  const custom = join(dir!, 'templates')
  const folder = join(custom, 'artikel')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'typst-template.toml'), 'id = "artikel"\nname = "Artikel"\n')
  await writeFile(join(folder, 'main.starter.typ'), '#show: article\n= Sample\n')
  await writeFile(
    join(folder, 'article.typ'),
    [
      '#let article(title: none, body) = {',
      '  set page(paper: "a6")',
      '  set heading(numbering: "1.")',
      '  align(center, strong(title))',
      '  body',
      '}',
      '',
    ].join('\n'),
  )
  await writeFile(join(folder, 'main.typ'), main)
  return custom
}

const TYPST_MAIN = [
  '#import "article.typ": article',
  '#import "ezetta/project.typ": meta, body, defaults',
  '#show: defaults',
  '#show: article.with(title: meta.title)',
  '#body',
  '#meta.bibliography',
  '',
].join('\n')

describe('a Typst template', () => {
  it('is listed with the others, as one that has no values of its own', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const info = await exporter(session, root, target, custom).info()
    const entry = info.templates.find((t) => t.id === 'artikel')
    expect(entry).toMatchObject({ builtin: false, typst: true, options: [] })
    expect(info.templates.find((t) => t.id === 'monographie')).toMatchObject({
      builtin: true,
      typst: false,
    })
  })

  it('tells what is open in the text as every template does', async () => {
    const { root, session, target } = await project({
      'a.typ': 'Siehe @sec-fehlt und @niemand2000.\n/* offen */\n',
    })
    const custom = await typstTemplate(TYPST_MAIN)
    const saved = await session.saveExportProfile({
      ...defaultProfile('apa-7'),
      template: 'artikel',
    })
    expect(saved.ok).toBe(true)
    const { warnings, profile } = await exporter(session, root, target, custom).info()
    expect(profile.template).toBe('artikel')
    expect(warnings.comments).toBe(1)
    expect(warnings.references.map((r) => r.label)).toEqual(['sec-fehlt'])
    expect(warnings.unknownCitations.map((c) => c.key)).toEqual(['niemand2000'])
    expect(warnings.noAuthors).toBe(false)
  })
})

describe.skipIf(!installed || process.platform === 'win32')(
  'a link out of the project, with the real compiler',
  () => {
    it('is never read by a sheet: the preview is refused until it is gone', async () => {
      const { root, session, target } = await project({
        'a.typ': '= A\n\n#read("/assets/notiz.txt")\n',
      })
      // The compiler keeps `..` out of its root, but follows a link anywhere.
      await writeFile(join(dir!, 'geheim.txt'), 'GEHEIM')
      await symlink(join(dir!, 'geheim.txt'), join(root, 'assets', 'notiz.txt'))
      const made = exporter(session, root, target)
      await expect(made.preview(defaultProfile('apa-7'))).rejects.toMatchObject({
        code: 'link_outside',
        message: 'assets/notiz.txt',
      })
      // A file of the project's own in its place is read as before.
      await rm(join(root, 'assets', 'notiz.txt'))
      await writeFile(join(root, 'assets', 'notiz.txt'), 'Eigene Notiz')
      expect(await made.preview(defaultProfile('apa-7'))).toMatchObject({ ok: true })
      await made.dispose()
    })
  },
)

describe.skipIf(!installed)('a Typst template with the real Typst compiler', () => {
  const profile = { ...defaultProfile('apa-7'), template: 'artikel', citationStyle: 'template' }

  it('makes the pages of the project in a folder of its own, where the preview finds them', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const made = exporter(session, root, target, custom)
    const preview = await made.preview(profile)
    expect(preview).toMatchObject({ ok: true })
    if (!preview.ok) return
    // The template's page, not one of the app's: A6.
    expect(Math.round(preview.sizes[0]!.width)).toBe(298)
    expect(existsSync(join(root, '_build', 'preview', 'p-1.svg'))).toBe(true)
    expect(preview.outline.map((h) => [h.number, h.text])).toEqual([
      ['1.', 'Einleitung'],
      ['2.', 'Methoden'],
      [null, 'Bibliografie'],
    ])
    // Nothing of the Typst project is written into the project.
    expect(existsSync(join(root, '_build', 'main.typ'))).toBe(false)
    expect(existsSync(join(root, 'ezetta'))).toBe(false)
    await made.dispose()
  })

  it('says at which line of the main file a mistake is, and in which sheet', async () => {
    const { root, session, target } = await project({ 'a.typ': '= A\n\nText.\n' })
    const custom = await typstTemplate(TYPST_MAIN.replace('title: meta.title', 'titel: 1'))
    const made = exporter(session, root, target, custom)
    const wrongMain = await made.preview(profile)
    expect(wrongMain.ok).toBe(false)
    expect(wrongMain.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', sheet: null, main: true, line: 4 }),
    ])

    await writeFile(join(custom, 'artikel', 'main.typ'), TYPST_MAIN)
    await writeFile(join(root, 'content', 'a.typ'), '= A\n\n#nichts()\n')
    const wrongSheet = await made.preview(profile)
    expect(wrongSheet.ok).toBe(false)
    expect(wrongSheet.diagnostics).toEqual([
      expect.objectContaining({ severity: 'error', sheet: 'a.typ', line: 3 }),
    ])
    expect(wrongSheet.diagnostics[0]).not.toHaveProperty('main')
    await made.dispose()
  })

  it('exports the project to a PDF, and follows the main file when it changes', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const made = exporter(session, root, target, custom)
    const result = await made.run({ profile, dialogTitle: 'T', filterName: 'PDF', fileName: 'a' })
    expect(result).toMatchObject({ ok: true, path: target })
    const pages = result.ok ? result.pages : null
    expect(pages).toBeGreaterThan(1)
    expect(session.exportProfile()).toMatchObject({
      template: 'artikel',
      citationStyle: 'template',
    })

    // The same text on a larger page takes fewer pages: the main file was read again.
    await writeFile(
      join(custom, 'artikel', 'main.typ'),
      TYPST_MAIN.replace('#show: article.with(title: meta.title)', '#set page(paper: "a3")'),
    )
    const again = await made.run({ profile, dialogTitle: 'T', filterName: 'PDF', fileName: 'a' })
    expect(again.ok && again.pages).toBe(1)
    await made.dispose()
  })

  it('has a picture of its first page', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const made = exporter(session, root, target, custom)
    const { png } = await made.thumbnail('artikel', 'de')
    expect(png).not.toBeNull()
    expect(Buffer.from(png!, 'base64').subarray(1, 4).toString()).toBe('PNG')
  })
})

describe('the project saved as a Typst folder', () => {
  const profile = { ...defaultProfile('apa-7'), template: 'artikel', citationStyle: 'template' }
  const request = { profile, dialogTitle: 'T', name: 'Arbeit' }

  it('is a folder with the template’s files and the app’s part, which a second saving renews', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const folder = join(dir!, 'Arbeit – Artikel')
    const made = exporter(session, root, target, custom, folder)
    const first = await made.saveTypstFolder(request)
    expect(first).toEqual({ ok: true, path: folder, kept: [], missing: [] })
    expect(await readFile(join(folder, 'main.typ'), 'utf8')).toBe(TYPST_MAIN)
    expect(existsSync(join(folder, 'article.typ'))).toBe(true)
    expect(existsSync(join(folder, 'typst-template.toml'))).toBe(false)
    expect(existsSync(join(folder, 'main.starter.typ'))).toBe(false)
    expect(existsSync(join(folder, 'ezetta', 'assets', 'bild.png'))).toBe(true)
    expect(await readFile(join(folder, 'ezetta', 'project.typ'), 'utf8')).toContain(
      'title: "Meine Arbeit"',
    )

    // The writer goes on in the folder and in the app: the text follows, their main file stays.
    await writeFile(join(folder, 'main.typ'), `${TYPST_MAIN}// mine\n`)
    await writeFile(join(root, 'content', 'methoden', 'design.typ'), '= Neu <sec-methoden>\n')
    const second = await made.saveTypstFolder(request)
    expect(second).toEqual({ ok: true, path: folder, kept: ['main.typ'], missing: [] })
    expect(await readFile(join(folder, 'main.typ'), 'utf8')).toContain('// mine')
    expect(
      await readFile(join(folder, 'ezetta', 'content', 'methoden', 'design.typ'), 'utf8'),
    ).toBe('= Neu <sec-methoden>\n')
  })

  it('is not written into a folder with other files, nor into the project, nor when they cancel', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const other = join(dir!, 'Dokumente')
    await mkdir(other)
    await writeFile(join(other, 'brief.txt'), 'x')
    expect(await exporter(session, root, target, custom, other).saveTypstFolder(request)).toEqual({
      ok: false,
      reason: 'not_empty',
    })
    expect(existsSync(join(other, 'main.typ'))).toBe(false)
    for (const inside of [root, join(root, 'typst')])
      expect(
        await exporter(session, root, target, custom, inside).saveTypstFolder(request),
      ).toEqual({ ok: false, reason: 'in_project' })
    expect(existsSync(join(root, 'typst'))).toBe(false)
    expect(await exporter(session, root, target, custom, null).saveTypstFolder(request)).toEqual({
      ok: false,
      reason: 'cancelled',
    })
  })

  it('is refused for a template of the app', async () => {
    const { root, session, target } = await project()
    const made = exporter(session, root, target, undefined, join(dir!, 'x'))
    await expect(
      made.saveTypstFolder({ ...request, profile: defaultProfile('apa-7') }),
    ).rejects.toMatchObject({ code: 'invalid_request' })
    expect(existsSync(join(dir!, 'x'))).toBe(false)
  })

  it.skipIf(!installed)('compiles as it is, with nothing of the app', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const folder = join(dir!, 'Arbeit – Artikel')
    await exporter(session, root, target, custom, folder).saveTypstFolder(request)
    const run = await spawnCompiler(binary)(folder, { main: 'main.typ', out: 'main.pdf' })
    expect(run.output).not.toContain('error')
    expect(run.code).toBe(0)
    expect(countPages(await readFile(join(folder, 'main.pdf')))).toBeGreaterThan(1)
  })
})

describe('links that lead out of the project', () => {
  /** A compiler that writes what the real one writes: the pages of a preview, or the PDF. */
  const writing: Compiler = async (cwd, o) => {
    if (o?.preview)
      await writeFile(
        o.out?.replace('{p}', '1') ?? join(cwd, '_build', 'preview', 'p-1.svg'),
        SVG(),
      )
    else await writeFile(o?.out ?? join(cwd, '_build', 'out.pdf'), '%PDF-1.7\n')
    return { code: 0, output: '' }
  }
  const made = (
    session: ProjectSession,
    root: string,
    target: string | null,
    customTemplatesDir?: string,
  ) => {
    const asked: string[] = []
    const exporter = createExporter({
      host: { session: () => session, root } as unknown as ProjectHost,
      templatesDir: TEMPLATES,
      ...(customTemplatesDir ? { customTemplatesDir } : {}),
      compiler: writing,
      available: () => Promise.resolve(true),
      pickSavePath: (title) => {
        asked.push(title)
        return Promise.resolve(target)
      },
      log: () => undefined,
    })
    return { exporter, asked }
  }
  const request = { dialogTitle: 'x', filterName: 'x', fileName: 'x.pdf' }

  /** A folder of the writer's elsewhere, with what a preview and an export would delete or write over. */
  async function elsewhere(root: string): Promise<string> {
    const folder = join(dir!, 'Dokumente')
    await mkdir(join(folder, 'preview'), { recursive: true })
    await writeFile(join(folder, 'preview', 'behalten.txt'), 'des Schreibenden')
    await writeFile(join(folder, 'out.pdf'), 'ein eigenes PDF')
    // The project as it came from someone else: `_build` is a link (a junction on Windows).
    await rm(join(root, '_build'), { recursive: true, force: true })
    await symlink(folder, join(root, '_build'), 'junction')
    return folder
  }
  async function untouched(folder: string): Promise<void> {
    expect(await readFile(join(folder, 'preview', 'behalten.txt'), 'utf8')).toBe('des Schreibenden')
    expect(await readFile(join(folder, 'out.pdf'), 'utf8')).toBe('ein eigenes PDF')
  }

  it('is refused by the preview, with a template of the app and with a Typst template', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const folder = await elsewhere(root)
    const { exporter } = made(session, root, target, custom)
    for (const template of ['monographie', 'artikel'])
      await expect(
        exporter.preview({ ...defaultProfile('apa-7'), template }),
        template,
      ).rejects.toMatchObject({ code: 'linked_build' })
    await exporter.dispose()
    await untouched(folder)
  })

  it('is refused by the export before it asks where the PDF goes', async () => {
    const { root, session, target } = await project()
    const custom = await typstTemplate(TYPST_MAIN)
    const folder = await elsewhere(root)
    const { exporter, asked } = made(session, root, target, custom)
    for (const template of ['monographie', 'artikel'])
      await expect(
        exporter.run({ ...request, profile: { ...defaultProfile('apa-7'), template } }),
        template,
      ).rejects.toMatchObject({ code: 'linked_build' })
    expect(asked).toEqual([])
    await exporter.dispose()
    await untouched(folder)
  })

  it.skipIf(process.platform === 'win32')(
    'are refused by preview and export where the project is the compiler’s root, and named',
    async () => {
      const { root, session, target } = await project()
      const custom = await typstTemplate(TYPST_MAIN)
      await writeFile(join(dir!, 'geheim.txt'), 'GEHEIM')
      await symlink(join(dir!, 'geheim.txt'), join(root, 'assets', 'notiz.txt'))
      const { exporter, asked } = made(session, root, target, custom)
      const app = { ...defaultProfile('apa-7'), template: 'monographie' }
      const refused = { code: 'link_outside', message: 'assets/notiz.txt' }
      await expect(exporter.preview(app)).rejects.toMatchObject(refused)
      await expect(exporter.run({ ...request, profile: app })).rejects.toMatchObject(refused)
      expect(asked).toEqual([])
      // A Typst template reads a copy of the project, which takes no link that leads out.
      const typst = { ...defaultProfile('apa-7'), template: 'artikel' }
      expect(await exporter.preview(typst)).toMatchObject({ ok: true })
      await exporter.dispose()
    },
  )

  it.skipIf(process.platform === 'win32')(
    'does not lead the PDF through a link where the last one was',
    async () => {
      const { root, session, target } = await project()
      const custom = await typstTemplate(TYPST_MAIN)
      const outside = join(dir!, 'eigenes.pdf')
      const { exporter } = made(session, root, target, custom)
      await writeFile(outside, 'ein eigenes PDF')
      await mkdir(join(root, '_build'), { recursive: true })
      await symlink(outside, join(root, '_build', 'out.pdf'))
      // A template of the app's reads the project, where the link is refused as every other.
      await expect(
        exporter.run({
          ...request,
          profile: { ...defaultProfile('apa-7'), template: 'monographie' },
        }),
      ).rejects.toMatchObject({ code: 'link_outside', message: '_build/out.pdf' })
      // A Typst template reads a copy, and the PDF is written in place of the link.
      const result = await exporter.run({
        ...request,
        profile: { ...defaultProfile('apa-7'), template: 'artikel' },
      })
      expect(result).toMatchObject({ ok: true, path: target })
      expect(await readFile(outside, 'utf8')).toBe('ein eigenes PDF')
      expect(await readFile(target!, 'utf8')).toBe('%PDF-1.7\n')
      await exporter.dispose()
    },
  )
})
