import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PANDOC_TRAITS } from '@core/export/pandoc/program'
import type { PandocFormat } from '@core/export/pandoc/program'
import type { ProjectSession } from '@core/project/session'
import { PANDOC_WASM } from '../testing/pandoc'
import {
  CSL,
  PLAIN_SHEETS,
  PNG,
  REQUEST,
  SHEETS,
  SVG,
  dir,
  exporter,
  inZip,
  namesInZip,
  noTypst,
  open,
  project,
  read,
  readBack,
  usePandoc,
} from '../testing/pandocExport'

/**
 * What the export through Pandoc writes in each format; `pandocExporter.test.ts` has the rest of it.
 */

usePandoc()

describe('the formats, with Pandoc', { timeout: 60_000 }, () => {
  /** The project in a format, at `Arbeit` with the format's ending: the file's text and its folder. */
  async function exported(
    format: PandocFormat,
    sheets = PLAIN_SHEETS,
  ): Promise<{
    target: string
    text: string
    files: string | null
    folder: string[]
  }> {
    const { root, session, target } = await project(sheets)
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
    if (!PANDOC_WASM || noTypst) skip()
    const { text, files, folder, target } = await exported('latex', SHEETS)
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
    if (!PANDOC_WASM || noTypst) skip()
    const { text, files } = await exported('markdown', SHEETS)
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
    const { root, target } = await project(PLAIN_SHEETS)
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
    if (!PANDOC_WASM) skip()
    for (const format of ['docx', 'html'] as const) {
      const { file, run } = await styled(format)
      const result = await run()
      expect(result.ok, result.message).toBe(true)
      // The page's text without its tags.
      const text =
        format === 'docx'
          ? (await readBack(file)).text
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
    if (!PANDOC_WASM) skip()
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
    if (!PANDOC_WASM) skip()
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
    if (!PANDOC_WASM) skip()
    const { file, run } = await styled('docx', NOTES, NOTE_SHEETS)
    const result = await run()
    expect(result.ok, result.message).toBe(true)
    const { text } = await readBack(file)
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
    if (!PANDOC_WASM) skip()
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
    const chapter = (await inZip(file, 'EPUB/text/ch002.xhtml')).replace(/<[^>]+>/g, '')
    // The chapter's notes start at 1: the work's first note is its second, not the document's third.
    expect(chapter).toContain('Wie Anm. 2.')
    expect(chapter).not.toContain('Wie Anm. 3')
  })

  it('sets a term list as the list of terms each format has', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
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
    const word = await inZip(target, 'word/document.xml')
    const styled = [...word.matchAll(/<w:p>.*?<w:pStyle w:val="(\w+)" ?\/>(.*?)<\/w:p>/gs)].map(
      (match) => `${match[1]}: ${match[2]!.replace(/<[^>]+>/g, '')}`,
    )
    expect(styled).toContain('DefinitionTerm: Stichprobe')
    expect(styled).toContain('Definition: Die befragten Personen.')
  })

  /** The project with a sheet of figures side by side and of one figure in parts. */
  async function withGrids(): Promise<{ root: string; session: ProjectSession; target: string }> {
    const { root, target } = await project(PLAIN_SHEETS)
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
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await withGrids()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    expect(result.problems).toEqual([])
    const { text, body } = await readBack(target)
    expect(text).toContain('Siehe Abbildung\u00A02, Abbildung\u00A04 und Abbildung\u00A04b.')
    expect(body).toContain('Abbildung\u00A02: Links')
    expect(body).toContain('Abbildung\u00A03: Rechts')
    expect(body).toContain('Abbildung\u00A04: Zwei Ansichten')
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
    if (!PANDOC_WASM) skip()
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

  it('puts each picture of a page in as it is, and the stylesheet with what it names', async ({
    skip,
  }) => {
    if (!PANDOC_WASM) skip()
    const sheet = [
      '= Bilder',
      '',
      // Words that look like what the app looks for in the page.
      'Der Text `<img src="x" data-external="1" />` bleibt.',
      '',
      '#figure(image("assets/bild.png", width: 40%), caption: [Ein "Bild" > <keins>]) <fig-bild>',
      '',
      '#figure(image("assets/zeichnung.svg"), caption: [Eine Zeichnung]) <fig-zeichnung>',
    ].join('\n')
    const { root, session, target } = await project({ 'methoden/design.typ': sheet })
    // A stylesheet of the writer's with a font beside it and one on the web, which stays there.
    const look = join(root, '..', 'Aussehen', 'seite.css')
    await mkdir(join(dirname(look), 'schriften'), { recursive: true })
    await writeFile(join(dirname(look), 'schriften', 'a.woff2'), 'SCHRIFT')
    await writeFile(
      look,
      '@import url("https://example.org/web.css");\n@font-face { src: url(schriften/a.woff2) }\n',
    )
    const file = target.replace(/docx$/, 'html')
    const made = exporter(session, root, file, { look })
    await made.look({ format: 'html', choose: true, dialogTitle: '', filterName: '' })
    const result = await made.run({ ...REQUEST, format: 'html' })
    expect(result).toMatchObject({ ok: true, problems: [] })
    const html = await readFile(file, 'utf8')
    const sources = [...html.matchAll(/<img src="([^"]*)"/g)].map((match) => match[1])
    expect(sources).toEqual([
      `data:image/png;base64,${PNG.toString('base64')}`,
      `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`,
    ])
    expect(html).toContain('style="width:40.0%"')
    expect(html.match(/data-external/g)).toHaveLength(1)
    expect(html).toContain('&lt;img src=')
    expect(html).not.toContain('/pictures/')
    expect(html).toContain('https://example.org/web.css')
    expect(html).toContain(Buffer.from('SCHRIFT').toString('base64').replace(/=+$/, ''))
  })

  it('exports an EPUB with a chapter for each heading of the first level', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const { target, folder } = await exported('epub')
    expect(folder).toEqual(['Arbeit.epub'])
    const files = await namesInZip(target)
    expect(files).toContain('EPUB/content.opf')
    expect(files.match(/EPUB\/text\/ch\d+\.xhtml/g)?.length).toBeGreaterThanOrEqual(2)
    expect(files).toMatch(/EPUB\/media\/\S+\.png/)
    const text = await read(target)
    expect(text).toContain('1 Einleitung')
    expect(text).toContain('Smith, A. (2020). Eine Studie.')
  })
})
