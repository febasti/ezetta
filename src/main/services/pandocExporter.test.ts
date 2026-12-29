import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PANDOC_VERSION } from '@core/export/pandoc/program'
import { PANDOC_WASM } from '../testing/pandoc'
import type { PandocOutcome, PandocProgram } from './pandocProgram'
import {
  PLAIN_SHEETS,
  PNG,
  REQUEST,
  dir,
  exporter,
  inZip,
  namesInZip,
  noTypst,
  open,
  pandoc,
  project,
  read,
  readBack,
  usePandoc,
} from '../testing/pandocExport'

/**
 * The export through Pandoc, with the Pandoc that comes with the app (`npm run fetch:dev-data` puts
 * it into a checkout); the tests that need it are skipped without. The files it writes are read
 * back with it as well. What needs the Typst compiler too says so.
 */

usePandoc()

describe('without an answer of Pandoc', () => {
  /** A Pandoc that answers every call the same. */
  const answers = (outcome: PandocOutcome): PandocProgram => ({
    run: () => Promise.resolve(outcome),
    stop: () => undefined,
  })
  const failed = async (outcome: PandocOutcome) => {
    const { root, session, target } = await project()
    const made = exporter(session, root, target, {}, { pandoc: answers(outcome) })
    const result = await made.run(REQUEST)
    expect(existsSync(target)).toBe(false)
    return result
  }

  it('says why, and writes nothing', async () => {
    expect(await failed({ kind: 'broken', reason: 'ENOENT: pandoc.wasm' })).toMatchObject({
      ok: false,
      reason: 'failed',
      message: 'ENOENT: pandoc.wasm',
    })
    expect(await failed({ kind: 'slow' })).toMatchObject({ ok: false, reason: 'slow' })
    // Stopped by the writer, or with the app: there is nothing to say.
    expect(await failed({ kind: 'stopped' })).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('ends when the writer has enough, whatever it is doing', async () => {
    const { root, session, target } = await project()
    // Every call takes as long as the writer lets it.
    const waits: PandocProgram = {
      run: ({ signal }) =>
        new Promise((settle) => {
          const stopped = (): void => settle({ kind: 'stopped' })
          if (signal!.aborted) stopped()
          else signal!.addEventListener('abort', stopped)
        }),
      stop: () => undefined,
    }
    const made = exporter(session, root, target, {}, { pandoc: waits })
    const result = made.run(REQUEST)
    // Once it has begun; before that there is nothing to stop.
    const again = setInterval(() => made.cancel(), 20)
    expect(await result).toMatchObject({ ok: false, reason: 'cancelled' })
    clearInterval(again)
    expect(existsSync(target)).toBe(false)
    made.cancel()
  })
})

describe('before the export', () => {
  it('tells what would not come along, without asking Pandoc or the compiler', async () => {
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
    const { problems, citation } = await exporter(now, root, null).check({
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
    const made = exporter(session, root, target, { look })
    const choice = { marks: 'show' as const, comments: true, numberHeadings: false }
    await made.keep('docx', choice)
    const ask = { format: 'docx' as const, dialogTitle: '', filterName: '' }
    expect(await made.look({ ...ask, choose: true })).toEqual({ look: 'Institut.docx' })
    await made.keep('html', { ...choice, comments: false })
    expect(made.info()).toMatchObject({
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
    expect(made.info().choices['docx']).toEqual(choice)
  })
})

describe('a selection of the sheets, with Pandoc', { timeout: 60_000 }, () => {
  const only = (path: string, titelei = false) => ({ selection: { sheets: [path], titelei } })

  it('writes one sheet as Word, with the document’s numbers and its own works', async ({
    skip,
  }) => {
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await project()
    const made = exporter(session, root, target)
    const asked = { ...REQUEST, ...only('methoden/design.typ') }
    expect(await made.run(asked)).toMatchObject({ ok: true, problems: [] })
    const text = await read(target)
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
    if (!PANDOC_WASM) skip()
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
    expect((await readBack(target)).text).toContain('Bleibt hier.')
  })

  it('formats footnotes of a style as those of a document of its own', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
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
    const text = await read(target)
    expect(text).toMatch(/\[1\] Anna Smith, Eine Studie \(2020\), 9/)
  })

  it('writes LaTeX that counts on, and an e-book without a page of its title', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await project()
    const made = exporter(session, root, target)
    const more = only('methoden/design.typ')
    expect(await made.run({ ...REQUEST, format: 'latex', ...more })).toMatchObject({ ok: true })
    const tex = await readFile(target, 'utf8')
    expect(tex).toMatch(/\\setcounter\{section\}\{1\}[\s\S]*\\section\{Methoden\}/)
    expect(tex).not.toContain('\\maketitle')
    expect(await made.run({ ...REQUEST, format: 'epub', ...more })).toMatchObject({ ok: true })
    const names = await namesInZip(target)
    expect(names).not.toContain('title_page')
    expect(await inZip(target, 'EPUB/content.opf')).toContain('>Meine Arbeit</dc:title>')
  })
})

describe('with Pandoc', { timeout: 60_000 }, () => {
  it('saves its own file for the look, which the export then takes', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await project()
    const ask = { dialogTitle: '', filterName: '', fileName: 'Muster' }
    for (const format of ['docx', 'latex'] as const) {
      const pattern = join(root, '..', `Muster.${format}`)
      const made = exporter(session, root, target, { pattern })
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

  it('is the version the app says', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const answer = await pandoc.run({ args: ['--version'] })
    expect(answer).toMatchObject({ kind: 'done', code: 0 })
    if (answer.kind === 'done')
      expect(answer.stdout.split('\n')[0]).toBe(`pandoc ${PANDOC_VERSION}`)
  })

  it('tells how far it is, from the first step to the file', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await project(PLAIN_SHEETS)
    const shares: number[] = []
    const made = exporter(session, root, target, {}, { progress: (share) => shares.push(share) })
    expect(await made.run(REQUEST)).toMatchObject({ ok: true })
    expect(shares[0]).toBe(0)
    expect(shares.at(-1)).toBe(1)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(shares.length).toBeGreaterThan(3)
  })

  it('writes nothing when the writer names no file', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
    const { root, session } = await project()
    const result = await exporter(session, root, null).run(REQUEST)
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('reads no file a formula names, wherever it lies', async ({ skip }) => {
    if (!PANDOC_WASM) skip()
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
    if (!PANDOC_WASM || process.platform === 'win32') skip()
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
    if (!PANDOC_WASM) skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    const { text, files, body } = await readBack(target)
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
    const xml = await inZip(target, 'word/document.xml')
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
    if (!PANDOC_WASM || noTypst) skip()
    const { root, session, target } = await project()
    const result = await exporter(session, root, target).run(REQUEST)
    expect(result.ok, result.message).toBe(true)
    // Nothing is left to say: a formula Pandoc cannot read and the SVG image are pictures.
    expect(result.problems).toEqual([])
    const media = (await readBack(target)).files.match(/word\/media\/\S+\.png/g) ?? []
    expect(media.length).toBeGreaterThanOrEqual(3)
  })
})
