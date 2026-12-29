import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { ProjectSession } from '@core/project/session'
import { parseTypst } from '@core/typst/parser'
import { EXAMPLE_LANGUAGES } from './exampleProject'
import { createImporter, readerArgs, readTypstFormulas } from './importer'
import type { ImportRequest, ImportResult } from './importer'
import { PANDOC_WASM } from '../testing/pandoc'
import {
  EXAMPLES,
  noTypst,
  pandoc,
  PNG,
  TEMPLATES,
  typst,
  usePandoc,
} from '../testing/pandocExport'
import { createPandocExporter } from './pandocExporter'
import type { PandocOutcome, PandocProgram } from './pandocProgram'
import type { ProjectHost } from './projectHost'
import { createRootedFs } from './rootedFs'

/**
 * The import, with the Pandoc that comes with the app (skipped where `npm run fetch:dev-data` has
 * not put it). The examples go out through the app's own Markdown export and come back in through
 * the import.
 */

usePandoc()

let dir: string | null = null
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = null
})

const REQUEST: ImportRequest = {
  depth: 1,
  dialogTitle: 'Import',
  filterName: 'Dokumente',
  versionName: 'Vor dem Import',
}

async function newProject(language = 'de'): Promise<{ root: string; session: ProjectSession }> {
  dir ??= await mkdtemp(join(tmpdir(), 'ezetta-import-test-'))
  const root = join(dir, 'Projekt')
  await mkdir(root, { recursive: true })
  const created = await ProjectSession.create(
    createRootedFs(root, () => Promise.resolve()),
    'Neu',
    language,
  )
  if (!created.ok) throw new Error('no project')
  return { root, session: created.value }
}

function importer(
  session: ProjectSession,
  root: string,
  file: string | null,
  options: { program?: PandocProgram; progress?: (share: number) => void } = {},
) {
  const host = {
    session: () => session,
    root,
    takeVersion: () => Promise.resolve(null),
    watchLiterature: () => undefined,
    snapshot: () => session.snapshot(),
  } as unknown as ProjectHost
  return createImporter({
    host,
    pandoc: options.program ?? pandoc,
    pickFile: () => Promise.resolve(file),
    progress: options.progress ?? (() => undefined),
    log: () => undefined,
  })
}

const ok = (result: ImportResult): Extract<ImportResult, { ok: true }> => {
  if (!result.ok) throw new Error(`${result.reason}: ${result.message}`)
  return result
}

async function sheetTexts(root: string, paths: readonly string[]): Promise<string[]> {
  return Promise.all(paths.map((path) => readFile(join(root, 'content', path), 'utf8')))
}

describe('the pieces', () => {
  it('reads each formula from what Pandoc wrote for them all', () => {
    expect(readTypstFormulas('$a / b$\u241E$bb(R)^n$\u241E\\$\\\\foo\\$', 3)).toEqual([
      'a / b',
      'bb(R)^n',
      null,
    ])
    // Pieces that do not match the formulas asked for are none of them.
    expect(readTypstFormulas('$a$', 2)).toEqual([null, null])
  })

  it('reads Markdown and Word in Pandoc’s sandbox, and LaTeX beside its file', () => {
    expect(readerArgs('markdown', 'a.md', 'json')).toContain('--sandbox')
    expect(readerArgs('docx', 'a.docx', 'json')).toEqual(
      expect.arrayContaining(['--sandbox', '--track-changes=all', '--extract-media=media']),
    )
    expect(readerArgs('docx', 'a.docx', 'csljson')).not.toContain('--extract-media=media')
    expect(readerArgs('latex', 'a.tex', 'json')).not.toContain('--sandbox')
  })
})

describe.skipIf(!PANDOC_WASM)('with Pandoc', () => {
  it('does nothing when the writer names no file, and refuses another format', async () => {
    const { root, session } = await newProject()
    expect(await importer(session, root, null).run(REQUEST)).toMatchObject({ reason: 'cancelled' })
    await writeFile(join(dir!, 'a.rtf'), '{\\rtf1 x}')
    expect(await importer(session, root, join(dir!, 'a.rtf')).run(REQUEST)).toMatchObject({
      reason: 'format',
    })
  })

  it('imports a LaTeX file with its parts, pictures, formulas and works', async () => {
    const { root, session } = await newProject()
    const source = join(dir!, 'quelle')
    await mkdir(join(source, 'bilder'), { recursive: true })
    await writeFile(join(source, 'bilder', 'kurve.png'), PNG)
    await writeFile(
      join(source, 'lit.bib'),
      '@book{kant, author = {Kant, Immanuel}, title = {Kritik der reinen Vernunft}, year = {1781}}\n',
    )
    await writeFile(
      join(source, 'teil.tex'),
      '\\section{Methoden}\\label{sec:methoden}\nZurück zu Abschnitt~\\ref{sec:intro}.\n',
    )
    await writeFile(
      join(source, 'arbeit.tex'),
      [
        '\\documentclass{article}',
        '\\usepackage{biblatex}\\addbibresource{lit.bib}',
        '\\title{Eine Arbeit}\\author{Anna Berg}\\date{2026-03-01}',
        '\\begin{document}',
        '\\begin{abstract}Kurz gesagt.\\end{abstract}',
        '\\section{Einleitung}\\label{sec:intro}',
        'Wie \\parencite[vgl.][S.~5]{kant} zeigt, gilt $x^2 + \\frac{a}{b}$, siehe Abbildung~\\ref{fig:k}.',
        '\\begin{equation}E = mc^2\\label{eq:e}\\end{equation}',
        '\\begin{figure}\\includegraphics[width=.6\\textwidth]{bilder/kurve}\\caption{Eine Kurve}\\label{fig:k}\\end{figure}',
        'Und \\fehlt{x}.',
        '\\input{teil}',
        '\\end{document}',
      ].join('\n'),
    )
    const result = ok(await importer(session, root, join(source, 'arbeit.tex')).run(REQUEST))
    expect(result.file).toBe('arbeit.tex')
    expect(result.group).toBe('Eine Arbeit')
    const sheets = await sheetTexts(root, result.sheets)
    expect(sheets).toHaveLength(2)
    expect(sheets[0]).toContain('= Einleitung <sec-einleitung>')
    expect(sheets[0]).toContain(
      'Wie #[vgl. @kant[S.~5]] zeigt, gilt $x^2 + a / b$, siehe @fig-eine-kurve.',
    )
    expect(sheets[0]).toContain('$ E = m c^2 $ <eq-e>')
    expect(sheets[0]).toContain('image("assets/kurve.png", width: 60%)')
    expect(sheets[1]).toBe('= Methoden\n\nZurück zu @sec-einleitung.\n')
    expect(await readFile(join(root, 'assets', 'kurve.png'))).toEqual(PNG)
    expect(await readFile(join(root, 'titelei', 'abstract.typ'), 'utf8')).toBe('Kurz gesagt.\n')
    // The document's literature file is one of the project's now, where it is; nothing is copied.
    expect(result.snapshot.bibliographyFiles).toEqual([
      expect.objectContaining({ path: 'library.json', works: 0 }),
      expect.objectContaining({ path: join(source, 'lit.bib'), works: 1, missing: false }),
    ])
    expect(await readFile(join(root, 'library.json'), 'utf8')).toBe('[]\n')
    expect(result.snapshot.titelei).toMatchObject({
      authors: [{ name: 'Anna Berg', affiliation: '' }],
      date: '2026-03-01',
    })
    // A command Pandoc does not know is left out by Pandoc, without a word.
    expect(sheets[0]).toContain('Und .')
    expect(result.problems).toEqual([])
    // The new sheets are Typst the editor reads without a fault.
    for (const text of sheets) expect(parseTypst(text).toString()).not.toContain('⚠')
  })

  /** A document in a folder of its own, and two parts of it in a folder beside that one. */
  async function inParts(): Promise<{ file: string; shared: string }> {
    const thesis = join(dir!, 'texte', 'arbeit')
    const shared = join(dir!, 'texte', 'gemeinsam')
    await mkdir(join(thesis, 'kapitel'), { recursive: true })
    await mkdir(shared)
    await writeFile(join(thesis, 'kapitel', 'eins.tex'), 'Kapitel eins.\n')
    await writeFile(
      join(shared, 'vorspann.tex'),
      '\\newcommand{\\wort}{WORT}\n\\input{../gemeinsam/tiefer}\n',
    )
    await writeFile(join(shared, 'tiefer.tex'), 'Aus der Tiefe.\n')
    await writeFile(join(shared, 'schluss.tex'), 'Der Schluss.\n')
    const file = join(thesis, 'arbeit.tex')
    await writeFile(
      file,
      [
        '\\documentclass{article}',
        '\\begin{document}',
        '\\section{Anfang}',
        '\\input{../gemeinsam/vorspann}',
        'Das \\wort.',
        '',
        `\\input{${join(thesis, 'kapitel', 'eins').replaceAll('\\', '/')}}`,
        '\\input{kapitel/nirgends}',
        '\\input{../gemeinsam/schluss}',
        '\\end{document}',
      ].join('\n'),
    )
    return { file, shared: await realpath(shared) }
  }
  const asked = (result: ImportResult): string[] =>
    result.ok || result.reason !== 'parts'
      ? [`no question: ${JSON.stringify(result).slice(0, 300)}`]
      : result.parts!.map((path) => path.split(/[\\/]/).pop()!)

  it('asks before it reads a part outside the document’s folder, and reads what was allowed', async () => {
    const { root, session } = await newProject()
    const { file, shared } = await inParts()
    const running = importer(session, root, file)
    const first = await running.run(REQUEST)
    expect(asked(first)).toEqual(['vorspann.tex', 'schluss.tex'])
    expect(first).toMatchObject({ file: 'arbeit.tex' })
    expect(first.ok ? [] : first.parts).toContain(
      join(shared, 'schluss.tex').replace(homedir(), '~'),
    )
    // Nothing is in the project before the answer.
    expect(await readdir(join(root, 'content'))).toEqual([])
    // One of the parts names another, which was not in the question.
    expect(asked(await running.goOn(true))).toEqual(['tiefer.tex'])
    expect(await readdir(join(root, 'content'))).toEqual([])

    const result = ok(await running.goOn(true))
    const [text] = await sheetTexts(root, result.sheets)
    for (const words of ['Das WORT.', 'Kapitel eins.', 'Aus der Tiefe.', 'Der Schluss.'])
      expect(text).toContain(words)
    // The part in its own folder is read without a question, however it is named.
    expect(result.problems.map((p) => [p.kind, p.detail])).toEqual([
      ['part_missing', 'kapitel/nirgends.tex'],
    ])
    // The question is answered: there is nothing more to go on with.
    expect(await running.goOn(true)).toMatchObject({ reason: 'cancelled' })
  })

  it('does without the parts the writer does not want read, and names them', async () => {
    const { root, session } = await newProject()
    const { file } = await inParts()
    const running = importer(session, root, file)
    await running.run(REQUEST)
    const result = ok(await running.goOn(false))
    const [text] = await sheetTexts(root, result.sheets)
    expect(text).toContain('Kapitel eins.')
    expect(text).not.toContain('Schluss')
    expect(result.problems.map((p) => [p.kind, p.detail.split(/[\\/]/).pop()])).toEqual([
      ['part_outside', 'vorspann.tex'],
      ['part_outside', 'schluss.tex'],
      ['part_missing', 'nirgends.tex'],
    ])
    // With the first two allowed and the third not, only the third is missing.
    await running.run(REQUEST)
    await running.goOn(true)
    const second = ok(await running.goOn(false))
    const [more] = await sheetTexts(root, second.sheets)
    expect(more).toContain('Der Schluss.')
    expect(more).not.toContain('Tiefe')
    expect(second.problems.map((p) => p.kind)).toEqual(['part_outside', 'part_missing'])
  })

  it('asks about a link in the folder that leads out of it, by where it leads', async ({
    skip,
  }) => {
    if (process.platform === 'win32') skip()
    const { root, session } = await newProject()
    const { file, shared } = await inParts()
    await symlink(join(shared, 'schluss.tex'), join(file, '..', 'harmlos.tex'))
    await writeFile(file, '\\begin{document}\\input{harmlos}\\end{document}')
    expect(asked(await importer(session, root, file).run(REQUEST))).toEqual(['schluss.tex'])
  })

  it('forgets a question when the writer gives up', async () => {
    const { root, session } = await newProject()
    const { file } = await inParts()
    const running = importer(session, root, file)
    await running.run(REQUEST)
    running.cancel()
    expect(await running.goOn(true)).toMatchObject({ ok: false, reason: 'cancelled' })
    expect(await readdir(join(root, 'content'))).toEqual([])
  })

  it('says how far it is, and writes nothing once it is stopped', async () => {
    const { root, session } = await newProject()
    const file = join(dir!, 'notizen.md')
    await writeFile(file, '# Eins\n\nEin Text mit $x^2$.\n')
    const shares: number[] = []
    const progress = (share: number): void => void shares.push(share)
    ok(await importer(session, root, file, { progress }).run(REQUEST))
    expect(shares[0]).toBe(0)
    expect(shares.length).toBeGreaterThan(1)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    const before = await readdir(join(root, 'content'))

    // Stopped while Pandoc reads the formulas: the document itself is read.
    let calls = 0
    const program: PandocProgram = {
      run: (call) => {
        if ((calls += 1) === 2) stopped.cancel()
        return pandoc.run(call)
      },
      stop: () => undefined,
    }
    const stopped = importer(session, root, file, { program })
    expect(await stopped.run(REQUEST)).toEqual({ ok: false, reason: 'cancelled', message: '' })
    expect(calls).toBe(2)
    expect(await readdir(join(root, 'content'))).toEqual(before)
  })

  it('says why when Pandoc breaks off or takes too long', async () => {
    const { root, session } = await newProject()
    const file = join(dir!, 'notizen.md')
    await writeFile(file, 'Text')
    const answers = (outcome: PandocOutcome): PandocProgram => ({
      run: () => Promise.resolve(outcome),
      stop: () => undefined,
    })
    const broken = answers({ kind: 'broken', reason: 'no such file' })
    expect(await importer(session, root, file, { program: broken }).run(REQUEST)).toEqual({
      ok: false,
      reason: 'failed',
      message: 'no such file',
    })
    const slow = answers({ kind: 'slow' })
    expect(await importer(session, root, file, { program: slow }).run(REQUEST)).toMatchObject({
      reason: 'slow',
    })
  })

  it('takes only pictures in the document’s folder, wherever the others are named', async () => {
    const { root, session } = await newProject()
    // A picture of the writer's elsewhere on the computer, which the document must not reach.
    const private_ = Buffer.concat([PNG, Buffer.from('PRIVAT')])
    await mkdir(join(dir!, 'Bilder'))
    const photo = join(dir!, 'Bilder', 'pass.png')
    await writeFile(photo, private_)
    const source = join(dir!, 'Downloads')
    await mkdir(join(source, 'bilder'), { recursive: true })
    await writeFile(join(source, 'bilder', 'kurve.png'), PNG)
    const linked = process.platform !== 'win32'
    if (linked) await symlink(photo, join(source, 'bilder', 'verweis.png'))
    const named = [
      pathToFileURL(photo).href,
      photo,
      '../Bilder/pass.png',
      ...(linked ? ['bilder/verweis.png'] : []),
    ]
    await writeFile(
      join(source, 'kapitel.md'),
      [
        '# Kapitel',
        '',
        '![Kurve](bilder/kurve.png)',
        '',
        ...named.flatMap((path) => [`![Fremd](<${path}>)`, '']),
      ].join('\n'),
    )
    const result = ok(await importer(session, root, join(source, 'kapitel.md')).run(REQUEST))
    expect(
      result.problems.map((p) => [p.kind, p.detail]),
      'every picture outside the folder is named',
    ).toEqual(named.map((path) => ['image_outside', path]))
    expect(await readdir(join(root, 'assets'))).toEqual(['kurve.png'])
    expect(await readFile(join(root, 'assets', 'kurve.png'))).toEqual(PNG)
  })

  it('imports a Word file with its comments, footnotes, formulas and pictures', async () => {
    const { root, session } = await newProject()
    const source = join(dir!, 'word')
    await mkdir(source, { recursive: true })
    await writeFile(join(source, 'bild.png'), PNG)
    await writeFile(
      join(source, 'text.md'),
      [
        '---',
        'title: Ein Bericht',
        'subtitle: Aus Word',
        '---',
        '',
        '# 1 Einleitung',
        '',
        // Pandoc's way to write a comment of Word: its words in the first span, then what it covers.
        'Ein [Bitte prüfen]{.comment-start id="0" author="A" date="2026-01-01T00:00:00Z"}wichtiger Satz[]{.comment-end id="0"} mit Fußnote^[Eine Anmerkung.] und $\\frac{a}{b}$.',
        '',
        '![Ein Bild](bild.png)',
        '',
        '# 2 Schluss',
        '',
        '| A | B |',
        '|---|---|',
        '| 1 | 2 |',
        '',
      ].join('\n'),
    )
    const docx = join(source, 'bericht.docx')
    const made = await pandoc.run({
      args: ['-o', '/work/a.docx', 'text.md'],
      cwd: '/source',
      folders: { '/source': source },
      files: { '/work/first.txt': '' },
    })
    if (made.kind !== 'done') throw new Error(made.kind)
    await writeFile(docx, made.written.get('/work/a.docx')!)
    const result = ok(await importer(session, root, docx).run(REQUEST))
    expect(result.group).toBe('Ein Bericht')
    const sheets = await sheetTexts(root, result.sheets)
    expect(sheets).toHaveLength(2)
    // The number Word's heading carried as text is the template's to print.
    expect(sheets[0]).toMatch(/^= Einleitung\n/)
    expect(sheets[0]).toContain('::wichtiger Satz:: /* Bitte prüfen */')
    expect(sheets[0]).toContain('#footnote[Eine Anmerkung.]')
    expect(sheets[0]).toContain('$a / b$')
    expect(sheets[0]).toMatch(/image\("assets\/[\w-]+\.png", width: \d+%\)/)
    expect(sheets[1]).toContain('table.header[A][B]')
    expect(result.snapshot.titelei).toMatchObject({ subtitle: 'Aus Word' })
    expect(result.problems).toEqual([])
  })

  for (const language of EXAMPLE_LANGUAGES)
    it(`brings the example (${language}) back from the app's own Markdown`, async ({ skip }) => {
      if (noTypst) skip()
      dir = await mkdtemp(join(tmpdir(), 'ezetta-import-test-'))
      const example = join(dir, 'beispiel')
      await cp(join(EXAMPLES, language), example, { recursive: true })
      const opened = await ProjectSession.open(createRootedFs(example, () => Promise.resolve()))
      if (!opened.ok) throw new Error('no example')
      const target = join(dir, 'out', 'beispiel.md')
      const exported = await createPandocExporter({
        host: { session: () => opened.value, root: example } as unknown as ProjectHost,
        pandoc,
        typst,
        templatesDir: TEMPLATES,
        pickSavePath: () => Promise.resolve(target),
        pickLook: () => Promise.resolve(null),
        pickPatternPath: () => Promise.resolve(null),
        kept: () => null,
        keep: () => Promise.resolve(),
        progress: () => undefined,
        log: () => undefined,
      }).run({
        format: 'markdown',
        marks: 'show',
        comments: 'remove',
        numberHeadings: true,
        dialogTitle: 'Export',
        filterName: 'Markdown',
        fileName: 'beispiel.md',
      })
      expect(exported.ok, exported.message).toBe(true)

      const { root, session } = await newProject(language)
      const result = ok(await importer(session, root, target).run(REQUEST))
      const sheets = await sheetTexts(root, result.sheets)
      const text = sheets.join('\n')
      // Every chapter of the exported file begins a sheet, and every reference finds its target.
      const markdown = await readFile(target, 'utf8')
      const chapters = markdown.match(/^# /gm)?.length ?? 0
      expect(chapters).toBeGreaterThan(3)
      expect(sheets.filter((sheet) => sheet.startsWith('= '))).toHaveLength(chapters)
      expect(result.problems.filter((p) => p.kind === 'reference')).toEqual([])
      expect(result.problems.filter((p) => p.kind === 'formula')).toEqual([])
      expect(result.problems.filter((p) => p.kind === 'citation')).toEqual([])
      expect(text).toMatch(/@kant1784/)
      expect(text).toMatch(/#footnote\[/)
      expect(text).toMatch(/#figure\(\n {2}image\("assets\//)
      for (const sheet of sheets) expect(parseTypst(sheet).toString()).not.toContain('⚠')
      // The literature file the Markdown names (beside it, from the export) is the project's now.
      expect(result.snapshot.bibliographyFiles.map((file) => file.path)).toEqual([
        'library.json',
        join(dir, 'out', 'beispiel-files', 'bibliography.bib'),
      ])
    })
})
