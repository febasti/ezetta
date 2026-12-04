import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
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
import { findTypst } from './mathRenderer'
import { createPandocExporter, findPandoc } from './pandocExporter'
import type { PandocProgram } from './pandocExporter'
import type { ProjectHost } from './projectHost'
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
  style: string | null = null,
) {
  const host = { session: () => session, root } as unknown as ProjectHost
  return createPandocExporter({
    host,
    candidates: () => [...found],
    typst,
    pickSavePath: () => Promise.resolve(target),
    pickLook: () => Promise.resolve(null),
    pickStyle: () => Promise.resolve(style),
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
    expect(await none.info()).toEqual({ state: 'missing', version: null, looks: {}, style: null })
    expect(await none.run(REQUEST)).toEqual({
      ok: false,
      reason: 'no_pandoc',
      problems: [],
      message: '',
    })
  })
})

describe('with Pandoc', () => {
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
    // Pandoc formats the citations and lists the work.
    expect(text).toMatch(/Beleg \(Smith 2020, 4\)/)
    expect(text).toContain('Mit Worten (vgl. Smith 2020, 7–9).')
    expect(text).toContain('Smith, Anna. 2020. Eine Studie.')
    expect(body).toContain('Abbildung\u00A01: Ein Bild')
    expect(text).toContain('Tabelle\u00A01: Werte')
    expect(text).toContain('Ein langes Zitat, das in einem eigenen Block steht.')
    // The comment is a comment of the file, and the note a footnote.
    expect(files).toContain('word/comments.xml')
    expect(files).toContain('word/footnotes.xml')
    expect(files).toMatch(/word\/media\/\S+\.png/)
    // The choice of highlights and comments is the project's, for the next export too.
    expect(session.exportProfile()).toMatchObject({ marks: 'show', comments: 'footnote' })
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
      'formula-1.png',
      'image-1.png',
      'image-2.svg',
    ])
    expect(text).toContain('(Arbeit-files/image-2.svg)')
    expect(text).not.toContain('custom-style')
  })

  /** The project with the writer's citation style chosen, exported in a format. */
  async function styled(format: PandocFormat) {
    const { root, session, target } = await project()
    const style = join(dirname(root), 'Mein Stil.csl')
    await writeFile(style, CSL)
    const file = target.replace(/\.docx$/, `.${PANDOC_TRAITS[format].extension}`)
    const pandocExport = exporter(session, root, file, candidates, style)
    const choice = { choose: true, dialogTitle: 'Stil', filterName: 'CSL' }
    expect(await pandocExport.style(choice)).toEqual({ style: 'Mein Stil.csl' })
    expect((await pandocExport.info()).style).toBe('Mein Stil.csl')
    return { pandocExport, file, style, run: () => pandocExport.run({ ...REQUEST, format }) }
  }

  it('writes citations and works in the citation style the writer chose', async ({ skip }) => {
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
      expect(text).not.toContain('Smith 2020')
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

  it('says when the citation style file is gone, and goes back to Pandoc’s own when asked', async ({
    skip,
  }) => {
    if (!pandoc || typst === 'typst') skip()
    const { pandocExport, file, style, run } = await styled('html')
    await rm(style)
    expect(await run()).toEqual({
      ok: false,
      reason: 'no_style',
      problems: [],
      message: 'Mein Stil.csl',
    })
    expect(await pandocExport.style({ choose: false, dialogTitle: '', filterName: '' })).toEqual({
      style: null,
    })
    expect((await run()).ok).toBe(true)
    expect(await readFile(file, 'utf8')).toContain('Smith 2020')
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
    expect(text).toContain('Smith, Anna. 2020. Eine Studie.')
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
      expect(text).toMatch(/Kant, Immanuel\. 1784\./)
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
      const sources = (await (await open(root)).pandocSources()) as {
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
        citations: 'citeproc',
        numberHeadings: true,
      })
      // Formulas are not converted here, so only they are left to say.
      expect(problems.filter((problem) => problem.kind !== 'formula')).toEqual([])
      expect(await readFile(join(root, 'project.toml'), 'utf8')).toBe(
        await readFile(join(EXAMPLES, language, 'project.toml'), 'utf8'),
      )
    })
})
