import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildPandoc } from '@core/export/pandoc/document'
import {
  pandocCandidates,
  pandocSupported,
  PANDOC_FORMATS,
  PANDOC_TRAITS,
} from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import { ProjectSession } from '@core/project/session'
import { EXAMPLE_LANGUAGES } from './exampleProject'
import { bundledCiteStyle } from './exporter'
import { findTypst } from './mathRenderer'
import { createPandocExporter, findPandoc } from './pandocExporter'
import type { PandocProgram } from './pandocExporter'
import type { ProjectHost } from './projectHost'
import type { PandocKept } from './settings'
import { createRootedFs } from './rootedFs'

/**
 * The export through Pandoc, with the real Pandoc where one the export takes is installed
 * (`EZETTA_PANDOC` names another); the tests that need it are skipped without. The Word files it writes are read back
 * with Pandoc itself.
 */

const candidates = pandocCandidates({
  platform: process.platform,
  home: homedir(),
  override: process.env['EZETTA_PANDOC'],
  env: process.env,
})
const typst = findTypst({ override: process.env['EZETTA_TYPST'] })
const EXAMPLES = resolve('examples')
const TEMPLATES = resolve('templates')

let pandoc: PandocProgram | null = null
beforeAll(async () => {
  const found = await findPandoc(candidates)
  pandoc = found && pandocSupported(found.version) ? found : null
})

/** A 1 × 1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#336"/></svg>'

const BIB = '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n'

const SHEETS: Record<string, string> = {
  'einleitung/einleitung.typ': [
    '= Einleitung <sec-einleitung>',
    '',
    'Ein Satz mit ::Markierung::, einer Fußnote#footnote[Ein Fuß mit @smith2020.] und Beleg @smith2020[S. 4].',
    '/* Das ist noch offen */',
    '',
    // Words before a citation are a part of it.
    'Mit Worten #[vgl. @smith2020[S. 7--9]].',
    '',
    'Siehe @sec-methoden und @eq-energie und @fig-bild und @tbl-werte.',
    '',
    '$ E = m c^2 $ <eq-energie>',
    '',
    // Brackets of two kinds, which Pandoc does not read: the formula is drawn as a picture.
    'Und das Intervall $lr(( a, b ])$ dazu.',
    '',
    '#figure(image("assets/bild.png", width: 40%), caption: [Ein Bild]) <fig-bild>',
    '',
    '#figure(image("assets/zeichnung.svg", width: 40%), caption: [Eine Zeichnung]) <fig-zeichnung>',
  ].join('\n'),
  'methoden/design.typ': [
    '= Methoden <sec-methoden>',
    '',
    'Zurück zu @sec-einleitung.',
    '',
    '#figure(table(columns: 2, table.header[A][B], [1], [2]), caption: [Werte]) <tbl-werte>',
    '',
    '#quote(block: true)[Ein langes Zitat, das in einem eigenen Block steht.]',
    '',
    '/ Stichprobe: Die _befragten_ Personen.',
    '/ Erhebung: Ein Fragebogen.',
  ].join('\n'),
}

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

async function open(root: string): Promise<ProjectSession> {
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error(JSON.stringify(opened.error))
  return opened.value
}

async function project(): Promise<{ root: string; session: ProjectSession; target: string }> {
  dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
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
  await writeFile(join(root, 'assets', 'zeichnung.svg'), SVG)
  for (const [path, text] of Object.entries(SHEETS)) {
    await mkdir(join(root, 'content', dirname(path)), { recursive: true })
    await writeFile(join(root, 'content', path), text)
  }
  return { root, session: await open(root), target: join(dir, 'out', 'Arbeit.docx') }
}

/** A citation style that is told from every other: the title in braces, "WERK:" before a work. */
const CSL = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">',
  '  <info><title>Test</title><id>ezetta-test</id><updated>2026-01-01T00:00:00+00:00</updated></info>',
  '  <citation><layout prefix="{" suffix="}" delimiter="; "><text variable="title"/></layout></citation>',
  '  <bibliography><layout><text variable="title" prefix="WERK: "/></layout></bibliography>',
  '</style>',
  '',
].join('\n')

function exporter(
  session: ProjectSession,
  root: string,
  target: string | null,
  found: readonly string[] = candidates,
  files: { look?: string; pattern?: string } = {},
) {
  // What the app's settings remember of the project.
  let kept: PandocKept | null = null
  const host = { session: () => session, root } as unknown as ProjectHost
  return createPandocExporter({
    host,
    candidates: () => [...found],
    typst,
    templatesDir: TEMPLATES,
    pickSavePath: () => Promise.resolve(target),
    pickLook: () => Promise.resolve(files.look ?? null),
    pickPatternPath: () => Promise.resolve(files.pattern ?? null),
    kept: () => kept,
    keep: (_root, now) => {
      kept = now
      return Promise.resolve()
    },
    log: () => undefined,
  })
}

const REQUEST = {
  format: 'docx' as const,
  marks: 'show' as const,
  comments: 'footnote' as const,
  numberHeadings: true,
  dialogTitle: 'Export',
  filterName: 'Word',
  fileName: 'Arbeit.docx',
}

/**
 * A Word file as Pandoc reads it back: plain text, the names of what the file holds, and the words
 * of its text as they stand in it (a figure's caption is not in the plain text of every version).
 */
function readBack(path: string): { text: string; files: string; body: string } {
  const text = execFileSync(
    pandoc!.path,
    ['--from', 'docx', '--to', 'plain', '--wrap=none', path],
    {
      encoding: 'utf8',
    },
  )
  // A Word file is a zip: the names of its parts stand in it as they are.
  const unzip = (...args: string[]): string =>
    execFileSync('unzip', [...args], { encoding: 'utf8', maxBuffer: 64_000_000 })
  const body = unzip('-p', path, 'word/document.xml').replace(/<[^>]+>/g, '')
  return { text, files: unzip('-Z1', path), body }
}

describe('without Pandoc', () => {
  it('says that Pandoc is missing, and exports nothing', async () => {
    const { root, session, target } = await project()
    const none = exporter(session, root, target, [join(root, 'no-such-pandoc')])
    expect(await none.info()).toMatchObject({
      state: 'missing',
      version: null,
      looks: {},
      format: null,
      choices: { docx: { marks: 'hide', comments: false, numberHeadings: true } },
    })
    expect(await none.run(REQUEST)).toEqual({
      ok: false,
      reason: 'no_pandoc',
      problems: [],
      message: '',
    })
  })
})

describe('before the export', () => {
  it('tells what would not come along, with neither Pandoc nor the compiler', async () => {
    const { root, session } = await project()
    const sheet = 'methoden/design.typ'
    await writeFile(
      join(root, 'content', sheet),
      [
        '= Methoden',
        '',
        'Ein #neu[Wort], @fig-fort, @niemand2020 und $lr(( a, b ])$.',
        '',
        '#figure(image("assets/weg.png"), caption: [Weg]) <fig-weg>',
        '',
        '#figure(image("assets/bild.png"), caption: [Da]) <fig-da>',
      ].join('\n'),
    )
    const now = await open(root)
    expect(session.exportProfile().marks).toBe('hide')
    const { problems, citation } = await exporter(now, root, null, []).check({
      format: 'docx',
      marks: 'hide',
      numberHeadings: true,
      language: 'de',
    })
    // The other sheet refers to what stood here before.
    expect(problems.filter((problem) => problem.sheet === sheet)).toEqual([
      { kind: 'function', sheet, line: 3, detail: 'neu' },
      { kind: 'reference', sheet, line: 3, detail: 'fig-fort' },
      { kind: 'citation', sheet, line: 3, detail: 'niemand2020' },
      { kind: 'image', sheet, line: 5, detail: 'assets/weg.png' },
    ])
    // Whether Pandoc reads a formula is known only once it has tried.
    expect(problems.map((problem) => problem.kind)).not.toContain('formula')
    // The sample is cited in the project's citation style.
    expect(citation).toEqual({ note: false, runs: [{ t: '(Flick, 2019, S. 42)' }] })
  })

  it('remembers what is chosen for each format, and the format chosen last', async () => {
    const { root, session, target } = await project()
    const look = join(root, '..', 'Institut.docx')
    const made = exporter(session, root, target, [], { look })
    const choice = { marks: 'show' as const, comments: true, numberHeadings: false }
    await made.keep('docx', choice)
    const ask = { format: 'docx' as const, dialogTitle: '', filterName: '' }
    expect(await made.look({ ...ask, choose: true })).toEqual({ look: 'Institut.docx' })
    await made.keep('html', { ...choice, comments: false })
    expect(await made.info()).toMatchObject({
      format: 'html',
      looks: { docx: 'Institut.docx' },
      choices: {
        docx: choice,
        html: { marks: 'show', comments: false, numberHeadings: false },
        latex: { marks: 'hide', comments: false, numberHeadings: true },
      },
    })
    expect(made.lookPath('docx')).toBe(look)
    expect(await made.look({ ...ask, choose: false })).toEqual({ look: null })
    expect((await made.info()).choices['docx']).toEqual(choice)
  })
})

describe('a selection of the sheets, with Pandoc', () => {
  const only = (path: string, titelei = false) => ({ selection: { sheets: [path], titelei } })

  it('writes one sheet as Word, with the document’s numbers and its own works', async ({
    skip,
  }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const made = exporter(session, root, target)
    const asked = { ...REQUEST, ...only('methoden/design.typ') }
    expect(await made.run(asked)).toMatchObject({ ok: true, problems: [] })
    const text = execFileSync(pandoc!.path, ['--to', 'plain', '--wrap=none', target], {
      encoding: 'utf8',
    })
    expect(text).toMatch(/^2 Methoden/)
    expect(text).toContain('Zurück zu Abschnitt\u00A01.')
    expect(text).not.toMatch(/Meine Arbeit|Einleitung|Smith/)
    // Before the export only that sheet is looked at.
    const { problems } = await made.check({
      format: 'docx',
      marks: 'hide',
      numberHeadings: true,
      language: 'de',
      ...only('methoden/design.typ'),
    })
    expect(problems).toEqual([])
  })

  it('writes the text without what is highlighted in it, and nothing in it is looked at', async ({
    skip,
  }) => {
    if (!pandoc) skip()
    const { root, target } = await project()
    const sheet = 'methoden/design.typ'
    await writeFile(
      join(root, 'content', sheet),
      '= Methoden\n\nBleibt ::geht mit #neu[Wort] und @niemand2020:: hier.\n',
    )
    const session = await open(root)
    const made = exporter(session, root, target)
    const asked = { ...REQUEST, ...only(sheet) }
    const look = { format: 'docx' as const, numberHeadings: true, language: 'de', ...only(sheet) }
    expect((await made.check({ ...look, marks: 'hide' })).problems).toHaveLength(2)
    expect((await made.check({ ...look, marks: 'omit' })).problems).toEqual([])
    expect(await made.run({ ...asked, marks: 'omit' })).toMatchObject({ ok: true, problems: [] })
    expect(readBack(target).text).toContain('Bleibt hier.')
  })

  it('formats footnotes of a style as those of a document of its own', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, target } = await project()
    // Cited in full first in the sheet that is left out, and named here by that footnote.
    await writeFile(
      join(root, 'content/methoden/design.typ'),
      '= Methoden\n\nWie dort @smith2020[S. 9].\n',
    )
    const toml = await readFile(join(root, 'project.toml'), 'utf8')
    await writeFile(
      join(root, 'project.toml'),
      toml.replace(/citation_style = "[^"]*"/, 'citation_style = "chicago-notes"'),
    )
    const session = await open(root)
    expect(session.exportProfile().citationStyle).toBe('chicago-notes')
    await exporter(session, root, target).run({ ...REQUEST, ...only('methoden/design.typ') })
    const text = execFileSync(pandoc!.path, ['--to', 'plain', '--wrap=none', target], {
      encoding: 'utf8',
    })
    expect(text).toMatch(/\[1\] Anna Smith, Eine Studie \(2020\), 9/)
  })

  it('writes LaTeX that counts on, and an e-book without a page of its title', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const made = exporter(session, root, target)
    const more = only('methoden/design.typ')
    expect(await made.run({ ...REQUEST, format: 'latex', ...more })).toMatchObject({ ok: true })
    const tex = await readFile(target, 'utf8')
    expect(tex).toMatch(/\\setcounter\{section\}\{1\}[\s\S]*\\section\{Methoden\}/)
    expect(tex).not.toContain('\\maketitle')
    expect(await made.run({ ...REQUEST, format: 'epub', ...more })).toMatchObject({ ok: true })
    const names = execFileSync('unzip', ['-Z1', target], { encoding: 'utf8' })
    expect(names).not.toContain('title_page')
    expect(
      execFileSync('unzip', ['-p', target, 'EPUB/content.opf'], { encoding: 'utf8' }),
    ).toContain('>Meine Arbeit</dc:title>')
  })
})

describe('with Pandoc', () => {
  it('saves its own file for the look, which the export then takes', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const ask = { dialogTitle: '', filterName: '', fileName: 'Muster' }
    for (const format of ['docx', 'latex'] as const) {
      const pattern = join(root, '..', `Muster.${format}`)
      const made = exporter(session, root, target, candidates, { pattern })
      expect(await made.pattern({ ...ask, format })).toEqual({ look: `Muster.${format}` })
      expect(made.lookPath(format)).toBe(pattern)
      expect(await made.run({ ...REQUEST, format })).toMatchObject({ ok: true })
      // A file that is gone is said, not passed over.
      await rm(pattern)
      expect(await made.run({ ...REQUEST, format })).toMatchObject({
        ok: false,
        reason: 'no_look',
        message: `Muster.${format}`,
      })
    }
  })

  it('finds it and tells its version', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const info = await exporter(session, root, target).info()
    expect(info.state).toBe('ready')
    expect(info.version).toBe(pandoc!.version)
  })

  it('writes nothing when the writer names no file', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session } = await project()
    const result = await exporter(session, root, null).run(REQUEST)
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('reads no file a formula names, wherever it lies', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session } = await project()
    // A file of the writer's outside the project (it stands for `~/.ssh/id_rsa`), and a sheet
    // someone else wrote that reads it from formulas: enough `..` reach the root of the disk
    // from wherever the export works.
    const secret = join(dir!, 'privat', 'geheim.txt')
    await mkdir(dirname(secret), { recursive: true })
    await writeFile(secret, 'GEHEIMWERT')
    const climb = '../'.repeat(30) + resolve(secret).slice(1)
    await writeFile(
      join(root, 'content', 'einleitung', 'einleitung.typ'),
      `= Einleitung\n\nCode $#read("${climb}")$ und $x + #include "${climb}"$ und $a + b$.\n`,
    )
    const target = join(dir!, 'out', 'Arbeit.md')
    const result = await exporter(session, root, target).run({
      ...REQUEST,
      format: 'markdown',
      fileName: 'Arbeit.md',
    })
    expect(result.ok, result.message).toBe(true)
    const text = await readFile(target, 'utf8')
    expect(text).not.toContain('GEHEIMWERT')
    // A formula without code is still TeX.
    expect(text).toContain('$a + b$')
  })

  it('takes no picture through a link that leads out of the project', async ({ skip }) => {
    if (!pandoc || process.platform === 'win32') skip()
    const { root, session } = await project()
    // A picture of the writer's elsewhere, which a link in a project from someone else names.
    const photo = join(dir!, 'privat', 'foto.png')
    await mkdir(dirname(photo), { recursive: true })
    await writeFile(photo, Buffer.concat([PNG, Buffer.from('PRIVATFOTO')]))
    await rm(join(root, 'assets', 'bild.png'))
    await symlink(photo, join(root, 'assets', 'bild.png'))
    const target = join(dir!, 'out', 'Arbeit.md')
    const result = await exporter(session, root, target).run({
      ...REQUEST,
      format: 'markdown',
      fileName: 'Arbeit.md',
    })
    expect(result.ok, result.message).toBe(true)
    const beside = join(dir!, 'out', 'Arbeit-files')
    for (const name of await readdir(beside))
      expect((await readFile(join(beside, name))).includes('PRIVATFOTO'), name).toBe(false)
  })

  it('exports the project as a Word file', async ({ skip }) => {
    if (!pandoc) skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    const { text, files, body } = readBack(target)
    // The headings carry their numbers, and the references name them.
    expect(text).toContain('1 Einleitung')
    expect(text).toContain('2 Methoden')
    expect(text).toContain(
      'Siehe Abschnitt\u00A02 und Gleichung\u00A0(1) und Abbildung\u00A01 und Tabelle\u00A01.',
    )
    expect(text).toContain('Zurück zu Abschnitt\u00A01.')
    // The citations and the list are the app's, in the project's citation style (APA), as the
    // PDF has them: Pandoc formats nothing.
    expect(text).toContain('Beleg (Smith, 2020, S. 4)')
    expect(text).toContain('Mit Worten (vgl. Smith, 2020, S. 7–9).')
    expect(text).toContain('Ein Fuß mit (Smith, 2020).')
    expect(text).toContain('Smith, A. (2020). Eine Studie.')
    // The list has Word's own style for it, and a citation leads to its work there.
    const xml = execFileSync('unzip', ['-p', target, 'word/document.xml'], {
      encoding: 'utf8',
      maxBuffer: 64_000_000,
    })
    expect(xml).toMatch(/<w:pStyle w:val="Bibliography" ?\/>/)
    expect(xml.replace(/<(?!\/?w:hyperlink)[^>]+>/g, '')).toMatch(
      /<w:hyperlink [^>]*w:anchor="[^"]+"[^>]*>\(Smith, 2020, S\. 4\)<\/w:hyperlink>/,
    )
    expect(body).toContain('Abbildung\u00A01: Ein Bild')
    expect(text).toContain('Tabelle\u00A01: Werte')
    expect(text).toContain('Ein langes Zitat, das in einem eigenen Block steht.')
    // The comment is a comment of the file, and the note a footnote.
    expect(files).toContain('word/comments.xml')
    expect(files).toContain('word/footnotes.xml')
    expect(files).toMatch(/word\/media\/\S+\.png/)
    // What is chosen for this export is not the PDF's.
    expect(session.exportProfile()).toMatchObject({ marks: 'hide', comments: 'remove' })
  })

  it('draws what the file cannot hold as pictures, with the compiler', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    // Nothing is left to say: a formula Pandoc cannot read and the SVG image are pictures.
    expect(result.problems).toEqual([])
    const media = readBack(target).files.match(/word\/media\/\S+\.png/g) ?? []
    expect(media.length).toBeGreaterThanOrEqual(3)
  })

  /** The project in a format, at `Arbeit` with the format's ending: the file's text and its folder. */
  async function exported(format: PandocFormat): Promise<{
    target: string
    text: string
    files: string | null
    folder: string[]
  }> {
    const { root, session, target } = await project()
    const file = target.replace(/\.docx$/, `.${PANDOC_TRAITS[format].extension}`)
    const result = await exporter(session, root, file).run({ ...REQUEST, format })
    expect(result.ok, result.message).toBe(true)
    if (!result.ok) throw new Error('no export')
    expect(result.problems).toEqual([])
    return {
      target: file,
      text: format === 'epub' ? '' : await readFile(file, 'utf8'),
      files: result.folder,
      folder: (await readdir(dirname(file))).sort(),
    }
  }

  it('exports a LaTeX file that counts, refers and cites for itself', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const { text, files, folder, target } = await exported('latex')
    expect(text).toContain('\\documentclass')
    // LaTeX numbers the headings, the figures, the tables and the formulas, and fills in the
    // references: no number stands in the file as text.
    expect(text).toContain('\\section{Einleitung}\\label{sec-einleitung}')
    expect(text).not.toContain('secnumdepth}{-')
    // The lines of the file are broken where Pandoc likes.
    const flat = text.replace(/\s+/g, ' ')
    expect(flat).toContain(
      'Siehe Abschnitt~\\ref{sec-methoden} und Gleichung~\\eqref{eq-energie} und Abbildung~\\ref{fig-bild} und Tabelle~\\ref{tbl-werte}.',
    )
    expect(text).toMatch(
      /\\begin\{equation\}\\label\{eq-energie\}\s+E = mc\^\{2\}\s+\\end\{equation\}/,
    )
    expect(text).toMatch(/\\caption\{Ein Bild\}\\label\{fig-bild\}/)
    expect(text).toMatch(/\\caption\{Werte\}\\label\{tbl-werte\}/)
    expect(text).not.toMatch(/Abbildung~1|Tabelle~1|\(1\)/)
    // The citations are commands of biblatex, and the works are in the file beside it.
    // biblatex writes the word for the page itself.
    expect(text).toContain('\\autocite[4]{smith2020}')
    expect(text).toContain('Mit Worten \\autocite[vgl.][7--9]{smith2020}.')
    expect(text).toMatch(/\\usepackage\[style=authoryear,[^\]]*\]\{biblatex\}/)
    expect(text).toContain('\\addbibresource{Arbeit-files/bibliography.bib}')
    expect(text).toContain('\\printbibliography[title=Literaturverzeichnis]')
    expect(text).not.toContain('Smith, Anna. 2020.')
    // The comment is a footnote.
    expect(flat).toContain('\\footnote{Das ist noch offen}')
    // The image, the drawing as a PNG, the formula Pandoc cannot read as a picture, the works.
    expect(folder).toEqual(['Arbeit-files', 'Arbeit.tex'])
    expect(files).toBe(join(dirname(target), 'Arbeit-files'))
    expect((await readdir(files!)).sort()).toEqual([
      'bibliography.bib',
      'formula-1.png',
      'image-1.png',
      'image-2.png',
    ])
    expect(await readFile(join(files!, 'bibliography.bib'), 'utf8')).toContain('@book{smith2020,')
    expect(text).toContain('{Arbeit-files/image-1.png}')
    expect(text).toContain('{Arbeit-files/formula-1.png}')
    expect(text).not.toContain(tmpdir())
  })

  it('exports Markdown with the citations as keys, its images and its works beside it', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const { text, files } = await exported('markdown')
    const head = text.slice(0, text.indexOf('\n---\n', 4))
    expect(head).toContain('title: Meine Arbeit')
    expect(head).toContain('lang: de')
    expect(head).toContain('bibliography: Arbeit-files/bibliography.bib')
    // The project's citation style goes along, for the program that formats the keys.
    expect(head).toContain('csl: Arbeit-files/citation-style.csl')
    // Nothing in the file is a number written as text: a caption is its words alone with the
    // label at the figure or table, a heading has no number, and a reference is the key Quarto
    // reads. The head has Quarto number the headings.
    expect(head).toContain('number-sections: true')
    expect(text).toContain('![Ein Bild](Arbeit-files/image-1.png){#fig-bild width="40%"}')
    expect(text).toContain(': Werte {#tbl-werte}')
    expect(text).toContain('# Einleitung {#sec-einleitung}')
    expect(text).toContain('Siehe @sec-methoden und @eq-energie und @fig-bild und @tbl-werte.')
    expect(text).toContain('$$E = mc^{2}$$ {#eq-energie}')
    expect(text).not.toMatch(/Abbildung\u00A01|Tabelle\u00A01|\(1\)|# \d/)
    // The citations are keys, and the place of the works is left for who formats them.
    expect(text).toContain('Beleg [@smith2020, S. 4]')
    expect(text).toContain('Mit Worten [vgl. @smith2020, S. 7–9].')
    expect(text).not.toContain('Smith, Anna. 2020.')
    expect(text).toContain('\n# Literaturverzeichnis {.unnumbered}\n')
    // An SVG image is a file Markdown takes as it is.
    expect((await readdir(files!)).sort()).toEqual([
      'bibliography.bib',
      'citation-style.csl',
      'formula-1.png',
      'image-1.png',
      'image-2.svg',
    ])
    expect(text).toContain('(Arbeit-files/image-2.svg)')
    expect(text).not.toContain('custom-style')
  })

  /** The project with a citation style of its own (a CSL file in `styles/`), exported in a format. */
  async function styled(format: PandocFormat, csl = CSL, sheets: Record<string, string> = {}) {
    const { root, target } = await project()
    await mkdir(join(root, 'styles'), { recursive: true })
    const style = join(root, 'styles', 'mein-stil.csl')
    await writeFile(style, csl)
    for (const [path, text] of Object.entries(sheets))
      await writeFile(join(root, 'content', path), text)
    const session = await open(root)
    const saved = await session.saveExportProfile({
      ...session.exportProfile(),
      citationStyle: 'styles/mein-stil.csl',
    })
    expect(saved.ok).toBe(true)
    const file = target.replace(/\.docx$/, `.${PANDOC_TRAITS[format].extension}`)
    const pandocExport = exporter(session, root, file)
    return { file, style, run: () => pandocExport.run({ ...REQUEST, format }) }
  }

  it('writes citations and works in the citation style of the project', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    for (const format of ['docx', 'html'] as const) {
      const { file, run } = await styled(format)
      const result = await run()
      expect(result.ok, result.message).toBe(true)
      // The page's text without its tags.
      const text =
        format === 'docx'
          ? readBack(file).text
          : (await readFile(file, 'utf8')).replace(/<[^>]+>/g, '')
      expect(text).toContain('Beleg {Eine Studie}')
      expect(text).toContain('WERK: Eine Studie')
      expect(text).not.toContain('Smith, 2020')
      await rm(dir!, { recursive: true, force: true })
    }
  })

  it('puts the citation style with a Markdown file, and leaves LaTeX to biblatex', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const markdown = await styled('markdown')
    expect((await markdown.run()).ok).toBe(true)
    const text = await readFile(markdown.file, 'utf8')
    expect(text).toContain('csl: Arbeit-files/citation-style.csl')
    expect(text).toContain('Beleg [@smith2020, S. 4]')
    expect(
      await readFile(join(dirname(markdown.file), 'Arbeit-files', 'citation-style.csl'), 'utf8'),
    ).toBe(CSL)
    await rm(dir!, { recursive: true, force: true })
    const latex = await styled('latex')
    expect((await latex.run()).ok).toBe(true)
    expect(await readFile(latex.file, 'utf8')).not.toContain('csl')
    expect(await readdir(join(dirname(latex.file), 'Arbeit-files'))).not.toContain(
      'citation-style.csl',
    )
  })

  it('formats with the app’s first style when the project’s style file is gone', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const { file, style, run } = await styled('html')
    await rm(style)
    const result = await run()
    expect(result.ok, result.message).toBe(true)
    expect(await readFile(file, 'utf8')).toContain('Smith, 2020')
  })

  /**
   * A style of footnotes that names the note a work was first cited in: the title at first, then
   * "wie Anm." and that note's number, each with the place behind it.
   */
  const NOTES = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<style xmlns="http://purl.org/net/xbiblio/csl" class="note" version="1.0">',
    '  <info><title>Noten</title><id>ezetta-test-notes</id><updated>2026-01-01T00:00:00+00:00</updated></info>',
    '  <citation><layout suffix="." delimiter="; "><choose>',
    '    <if position="subsequent"><text value="wie Anm. "/><text variable="first-reference-note-number"/></if>',
    '    <else><text variable="title" font-style="italic"/></else>',
    '  </choose><text variable="locator" prefix=", "/></layout></citation>',
    '  <bibliography><layout><text variable="title"/></layout></bibliography>',
    '</style>',
    '',
  ].join('\n')
  const NOTE_SHEETS = {
    'einleitung/einleitung.typ': [
      '= Einleitung',
      '',
      'Eine eigene Fußnote.#footnote[Ohne Beleg.] Der erste Beleg @smith2020[S. 4].',
      '',
      'Der zweite @smith2020[S. 9].',
    ].join('\n'),
    'methoden/design.typ': ['= Methoden', '', 'Im zweiten Kapitel @smith2020.'].join('\n'),
  }

  it('sets the citations of a style of footnotes as footnotes, each mark at its word', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const { file, run } = await styled('docx', NOTES, NOTE_SHEETS)
    const result = await run()
    expect(result.ok, result.message).toBe(true)
    const { text } = readBack(file)
    // The mark follows the word without a space, and the full stop is the writer's.
    expect(text).toContain('Eine eigene Fußnote.[1] Der erste Beleg[2].')
    expect(text).toContain('Der zweite[3].')
    expect(text).toContain('[2] Eine Studie, 4.')
    // The note a work was first cited in is named by the number the file gives it: the writer's
    // own note before it counts.
    expect(text).toContain('[3] Wie Anm. 2, 9.')
    expect(text).toContain('[4] Wie Anm. 2.')
  })

  it('names a footnote by its number in the chapter of an e-book', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const sheets = {
      // The work is first cited in the second chapter here, in that chapter's second note.
      'einleitung/einleitung.typ': '= Einleitung\n\nEine Fußnote.#footnote[Ohne Beleg.]',
      'methoden/design.typ': [
        '= Methoden',
        '',
        'Noch eine.#footnote[Auch ohne.] Der erste Beleg @smith2020, der zweite @smith2020.',
      ].join('\n'),
    }
    const { file, run } = await styled('epub', NOTES, sheets)
    const result = await run()
    expect(result.ok, result.message).toBe(true)
    const chapter = execFileSync('unzip', ['-p', file, 'EPUB/text/ch002.xhtml'], {
      encoding: 'utf8',
    }).replace(/<[^>]+>/g, '')
    // The chapter's notes start at 1: the work's first note is its second, not the document's third.
    expect(chapter).toContain('Wie Anm. 2.')
    expect(chapter).not.toContain('Wie Anm. 3')
  })

  it('sets a term list as the list of terms each format has', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const flat = (text: string): string => text.replace(/\s+/g, ' ')
    const latex = flat((await exported('latex')).text)
    expect(latex).toContain('\\begin{description}')
    expect(latex).toContain('\\item[Stichprobe] Die \\emph{befragten} Personen.')
    const markdown = (await exported('markdown')).text
    expect(markdown).toContain('Stichprobe\n: Die *befragten* Personen.')
    expect(markdown).toContain('Erhebung\n: Ein Fragebogen.')
    const html = flat((await exported('html')).text)
    expect(html).toContain('<dt>Stichprobe</dt> <dd> Die <em>befragten</em> Personen. </dd>')
    // In a Word file the term and what is said of it are paragraphs in two styles of their own.
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    const word = execFileSync('unzip', ['-p', target, 'word/document.xml'], { encoding: 'utf8' })
    const styled = [...word.matchAll(/<w:p>.*?<w:pStyle w:val="(\w+)" ?\/>(.*?)<\/w:p>/gs)].map(
      (match) => `${match[1]}: ${match[2]!.replace(/<[^>]+>/g, '')}`,
    )
    expect(styled).toContain('DefinitionTerm: Stichprobe')
    expect(styled).toContain('Definition: Die befragten Personen.')
  })

  /** The project with a sheet of figures side by side and of one figure in parts. */
  async function withGrids(): Promise<{ root: string; session: ProjectSession; target: string }> {
    const { root, target } = await project()
    const cell = (caption: string, label: string): string =>
      `  [#figure(image("assets/bild.png"), caption: [${caption}]) <${label}>],`
    await writeFile(
      join(root, 'content', 'methoden', 'raster.typ'),
      [
        'Siehe @fig-links, @fig-teile und @fig-teil-b.',
        '',
        '#grid(',
        '  columns: 2,',
        cell('Links', 'fig-links'),
        cell('Rechts', 'fig-rechts'),
        ')',
        '',
        '#figure(caption: [Zwei Ansichten])[#grid(',
        '  columns: 2,',
        cell('Von vorn', 'fig-teil-a'),
        cell('', 'fig-teil-b'),
        ')] <fig-teile> /* #layout: page-width */',
      ].join('\n'),
    )
    return { root, session: await open(root), target }
  }

  it('writes figures side by side one after another, and a figure in parts with its letters', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const { root, session, target } = await withGrids()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    expect(result.problems).toEqual([])
    const { text, body } = readBack(target)
    expect(text).toContain('Siehe Abbildung\u00A03, Abbildung\u00A05 und Abbildung\u00A05b.')
    expect(body).toContain('Abbildung\u00A03: Links')
    expect(body).toContain('Abbildung\u00A04: Rechts')
    expect(body).toContain('Abbildung\u00A05: Zwei Ansichten')
    expect(body).toContain('(a) Von vorn')
    expect(body).toContain('(b)')

    // LaTeX letters the parts itself: figures in a figure, each with its label.
    const file = target.replace(/\.docx$/, '.tex')
    const latex = await exporter(session, root, file).run({ ...REQUEST, format: 'latex' })
    expect(latex.ok, latex.message).toBe(true)
    const tex = (await readFile(file, 'utf8')).replace(/\s+/g, ' ')
    expect(tex).toContain(
      'Siehe Abbildung~\\ref{fig-links}, Abbildung~\\ref{fig-teile} und Abbildung~\\ref{fig-teil-b}.',
    )
    expect(tex).toMatch(/\\caption\{Links\}\\label\{fig-links\} \\end\{figure\}/)
    expect(tex).toMatch(
      /\\begin\{subfigure\}[^]*\\caption\{Von vorn\}\\label\{fig-teil-a\} \\end\{subfigure\}[^]*\\caption\{\}\\label\{fig-teil-b\} \\end\{subfigure\} \\caption\{Zwei Ansichten\}\\label\{fig-teile\}/,
    )
    expect(tex).toContain('\\usepackage{subcaption}')
  })

  it('exports HTML as one file that holds its images and its formulas', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const { text, files, folder } = await exported('html')
    expect(folder).toEqual(['Arbeit.html'])
    expect(files).toBeNull()
    expect(text).toContain('<html')
    expect(text).toContain('lang="de"')
    expect(text).toContain('<title>Meine Arbeit</title>')
    expect(text).toContain('<math')
    expect(text).toContain('data:image/png;base64,')
    expect(text).toContain('<mark>Markierung</mark>')
    expect(text).not.toContain(tmpdir())
  })

  it('exports an EPUB with a chapter for each heading of the first level', async ({ skip }) => {
    if (!pandoc || typst === 'typst') skip()
    const { target, folder } = await exported('epub')
    expect(folder).toEqual(['Arbeit.epub'])
    const files = execFileSync('unzip', ['-Z1', target], { encoding: 'utf8' })
    expect(files).toContain('EPUB/content.opf')
    expect(files.match(/EPUB\/text\/ch\d+\.xhtml/g)?.length).toBeGreaterThanOrEqual(2)
    expect(files).toMatch(/EPUB\/media\/\S+\.png/)
    const text = execFileSync(
      pandoc!.path,
      ['--from', 'epub', '--to', 'plain', '--wrap=none', target],
      { encoding: 'utf8' },
    )
    expect(text).toContain('1 Einleitung')
    expect(text).toContain('Smith, A. (2020). Eine Studie.')
  })

  for (const language of EXAMPLE_LANGUAGES)
    for (const format of PANDOC_FORMATS.filter((format) => format !== 'docx'))
      it(`exports the example project (${language}) as ${format}`, async ({ skip }) => {
        if (!pandoc || typst === 'typst') skip()
        dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
        const root = join(dir, language)
        await cp(join(EXAMPLES, language), root, { recursive: true })
        const target = join(dir, 'out', `example.${PANDOC_TRAITS[format].extension}`)
        const result = await exporter(await open(root), root, target).run({ ...REQUEST, format })
        expect(result.ok, result.message).toBe(true)
        expect(result.problems).toEqual([])
      })

  for (const language of EXAMPLE_LANGUAGES)
    it(`exports the example project (${language})`, async ({ skip }) => {
      if (!pandoc || typst === 'typst') skip()
      dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const target = join(dir, 'out', 'example.docx')
      const result = await exporter(await open(root), root, target).run(REQUEST)
      expect(result.ok, result.message).toBe(true)
      expect(result.problems).toEqual([])
      const { text, body } = readBack(target)
      expect(body).toMatch(language === 'de' ? /Abbildung\u00A01: / : /Figure\u00A01: /)
      // The list of works is the app's, in the example's style (APA).
      expect(text).toMatch(/Kant, I\. \(1784\)\./)
    })
})

describe('the example projects', () => {
  // Every element the examples show has a place in Pandoc's document: a new element that the
  // export does not know shows up here, without Pandoc being installed.
  for (const language of EXAMPLE_LANGUAGES)
    it(`holds nothing the export does not know (${language})`, async () => {
      dir = await mkdtemp(join(tmpdir(), 'ezetta-pandoc-test-'))
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const style = await bundledCiteStyle(TEMPLATES, 'apa-7')
      const sources = (await (await open(root)).pandocSources(style)) as {
        ok: true
        value: Awaited<ReturnType<ProjectSession['pandocSources']>> extends infer R
          ? R extends { ok: true; value: infer V }
            ? V
            : never
          : never
      }
      expect(sources.ok).toBe(true)
      const { problems } = buildPandoc({
        ...sources.value,
        bibliography: sources.value.bibliography === null ? null : 'library.bib',
        csl: null,
        marks: 'show',
        comments: 'word',
        styles: 'word',
        listing: 'figure',
        numbers: 'text',
        captions: 'numbered',
        citations: 'formatted',
        numberHeadings: true,
      })
      // Formulas are not converted here, so only they are left to say.
      expect(problems.filter((problem) => problem.kind !== 'formula')).toEqual([])
      expect(await readFile(join(root, 'project.toml'), 'utf8')).toBe(
        await readFile(join(EXAMPLES, language, 'project.toml'), 'utf8'),
      )
    })
})
