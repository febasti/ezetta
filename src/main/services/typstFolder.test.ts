import { execFileSync } from 'node:child_process'
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildTypstProject } from '@core/export/typstProject'
import type { TypstProjectInput } from '@core/export/typstProject'
import { ProjectSession } from '@core/project/session'
import { countPages } from './exporter'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'
import {
  addTemplateFiles,
  syncTemplateFiles,
  typstFolderState,
  writeTypstFolder,
} from './typstFolder'

/**
 * The project as a plain Typst project: what is written into the folder, and (with the `typst`
 * command) that the folder compiles as it is, with no template of the app, with what a template
 * may set and what it may leave open.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const DEFAULTS = await readFile(resolve('templates', 'defaults.typ'), 'utf8')

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const made: string[] = []
const temp = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'ez-typst-'))
  made.push(dir)
  return dir
}
afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true })
})

function input(overrides: Partial<TypstProjectInput> = {}): TypstProjectInput {
  return {
    title: 'Probe',
    language: 'de',
    sheets: [{ path: 'a/eins.typ', text: '= Eins <sec-eins>\n\nText.\n' }],
    bibliography: null,
    marks: 'hide',
    comments: 'remove',
    citationStyle: null,
    blockQuoteMarks: false,
    defaults: DEFAULTS,
    ...overrides,
  }
}

/** A project folder with one picture, and an empty folder for the Typst project. */
async function folders(): Promise<{ projectRoot: string; target: string }> {
  const dir = await temp()
  const projectRoot = join(dir, 'projekt')
  await mkdir(join(projectRoot, 'assets'), { recursive: true })
  await writeFile(join(projectRoot, 'assets', 'a.png'), PNG)
  return { projectRoot, target: join(dir, 'typst') }
}

describe('writing the folder', () => {
  it('writes the app’s files and copies the pictures, and does neither again while nothing changed', async () => {
    const { projectRoot, target } = await folders()
    const project = buildTypstProject(
      input({ sheets: [{ path: 'a/eins.typ', text: '#image("assets/a.png")\n' }] }),
    )
    const first = await writeTypstFolder({ projectRoot, target, project })
    expect(first).toEqual({ written: 3, copied: 1, removed: 0, missing: [] })
    expect(await readFile(join(target, 'ezetta', 'content', 'a', 'eins.typ'), 'utf8')).toBe(
      '#image("/ezetta/assets/a.png")\n',
    )
    expect((await readFile(join(target, 'ezetta', 'assets', 'a.png'))).equals(PNG)).toBe(true)

    const before = await stat(join(target, 'ezetta', 'project.typ'))
    const second = await writeTypstFolder({ projectRoot, target, project })
    expect(second).toEqual({ written: 0, copied: 0, removed: 0, missing: [] })
    expect((await stat(join(target, 'ezetta', 'project.typ'))).mtimeMs).toBe(before.mtimeMs)
  })

  it('writes a sheet again when its text changed, and copies a picture again when the file did', async () => {
    const { projectRoot, target } = await folders()
    const sheet = (text: string) =>
      buildTypstProject(input({ sheets: [{ path: 'a/eins.typ', text }] }))
    await writeTypstFolder({
      projectRoot,
      target,
      project: sheet('#image("assets/a.png")\n\nAlt.\n'),
    })
    await writeFile(join(projectRoot, 'assets', 'a.png'), Buffer.concat([PNG, PNG]))
    const again = await writeTypstFolder({
      projectRoot,
      target,
      project: sheet('#image("assets/a.png")\n\nNeu.\n'),
    })
    expect(again).toMatchObject({ written: 1, copied: 1 })
    expect((await stat(join(target, 'ezetta', 'assets', 'a.png'))).size).toBe(PNG.length * 2)
  })

  it('copies a picture again that changed within the second and kept its size', async () => {
    const { projectRoot, target } = await folders()
    const picture = join(projectRoot, 'assets', 'a.svg')
    const project = buildTypstProject(
      input({ sheets: [{ path: 'a/eins.typ', text: '#image("assets/a.svg")\n' }] }),
    )
    const drawn = async (fill: string, date: string): Promise<number> => {
      await writeFile(picture, `<svg fill="${fill}"/>`)
      await utimes(picture, new Date(date), new Date(date))
      return (await writeTypstFolder({ projectRoot, target, project })).copied
    }
    expect(await drawn('#f00', '2026-12-23T10:00:00.100Z')).toBe(1)
    expect(await drawn('#00f', '2026-12-23T10:00:00.900Z')).toBe(1)
    expect(await readFile(join(target, 'ezetta', 'assets', 'a.svg'), 'utf8')).toContain('#00f')
  })

  it('takes out what the export no longer has, and never what stands beside its folder', async () => {
    const { projectRoot, target } = await folders()
    await writeTypstFolder({
      projectRoot,
      target,
      project: buildTypstProject(
        input({
          sheets: [
            { path: 'a/eins.typ', text: '#image("assets/a.png")\n' },
            { path: 'b/zwei.typ', text: 'Zwei.\n' },
          ],
        }),
      ),
    })
    await writeFile(join(target, 'main.typ'), '#import "ezetta/project.typ": body\n#body\n')
    await writeFile(join(target, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const result = await writeTypstFolder({
      projectRoot,
      target,
      project: buildTypstProject(input()),
      prune: true,
    })
    expect(result.removed).toBe(2)
    expect((await readdir(target)).sort()).toEqual(['ezetta', 'logo.svg', 'main.typ'])
    expect((await readdir(join(target, 'ezetta'))).sort()).toEqual([
      'content',
      'defaults.typ',
      'project.typ',
    ])
    expect(await readdir(join(target, 'ezetta', 'content'))).toEqual(['a'])
  })

  it('keeps everything without being told to take anything out', async () => {
    const { projectRoot, target } = await folders()
    await writeTypstFolder({
      projectRoot,
      target,
      project: buildTypstProject(input({ sheets: [{ path: 'b/zwei.typ', text: 'Zwei.\n' }] })),
    })
    const result = await writeTypstFolder({
      projectRoot,
      target,
      project: buildTypstProject(input()),
    })
    expect(result.removed).toBe(0)
    expect((await readdir(join(target, 'ezetta', 'content'))).sort()).toEqual(['a', 'b'])
  })

  it('names a picture that is no file of the project, and does not follow a link out of it', async () => {
    const { projectRoot, target } = await folders()
    const outside = join(await temp(), 'geheim.png')
    await writeFile(outside, PNG)
    await symlink(outside, join(projectRoot, 'assets', 'link.png'))
    const result = await writeTypstFolder({
      projectRoot,
      target,
      project: buildTypstProject(
        input({
          sheets: [
            {
              path: 'a/eins.typ',
              text: '#image("assets/fehlt.png")\n\n#image("assets/link.png")\n',
            },
          ],
        }),
      ),
    })
    expect(result.missing).toEqual(['assets/fehlt.png', 'assets/link.png'])
    expect(result.copied).toBe(0)
  })

  it('refuses a file outside the app’s folder', async () => {
    const { projectRoot, target } = await folders()
    const project = buildTypstProject(input())
    for (const path of ['main.typ', 'ezetta/../main.typ', '../x.typ'])
      await expect(
        writeTypstFolder({
          projectRoot,
          target,
          project: { ...project, files: [{ path, content: 'x' }] },
        }),
      ).rejects.toThrow('Not a file of the Typst project')
    await expect(
      writeTypstFolder({
        projectRoot,
        target,
        project: { ...project, assets: [{ from: 'assets/a.png', to: 'main.png' }] },
      }),
    ).rejects.toThrow('Not a file of the Typst project')
  })
})

/** Compiles `main.typ` of the folder as anyone would, and gives what the compiler says of the document. */
async function compile(
  target: string,
): Promise<{ pages: number | null; ask: (code: string) => unknown }> {
  const common = ['--root', target, '--ignore-system-fonts']
  try {
    execFileSync(binary, ['compile', ...common, 'main.typ', 'main.pdf'], {
      cwd: target,
      stdio: 'pipe',
    })
  } catch (cause) {
    throw new Error(String((cause as { stderr?: Buffer }).stderr ?? cause), { cause })
  }
  const ask = (code: string): unknown =>
    JSON.parse(
      execFileSync(binary, ['eval', ...common, '--in', 'main.typ', code], {
        cwd: target,
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
      }),
    )
  return { pages: countPages(await readFile(join(target, 'main.pdf'))), ask }
}

/** The start of a main file: the app's values and rules, as every template's main file has them. */
const HEAD = '#import "ezetta/project.typ": meta, body, defaults\n#show: defaults\n'

/** A template as Typst Universe has them: a function that takes the title and sets the document. */
const TEMPLATE = [
  '#let article(title: none, authors: (), abstract: none, numbered: true, body) = {',
  '  set document(title: title)',
  '  set heading(numbering: if numbered { "1.1" } else { none })',
  '  set bibliography(title: "Quellen", style: "ieee")',
  '  align(center, text(size: 1.6em, strong(title)))',
  '  authors.map(a => a.name).join(", ")',
  '  if abstract != none { emph(abstract) }',
  '  body',
  '}',
  '',
].join('\n')

async function folderOf(
  project: TypstProjectInput,
  main: string,
): Promise<{ target: string; missing: string[] }> {
  const { projectRoot, target } = await folders()
  const result = await writeTypstFolder({
    projectRoot,
    target,
    project: buildTypstProject(project),
  })
  await writeFile(join(target, 'template.typ'), TEMPLATE)
  await writeFile(join(target, 'main.typ'), main)
  return { target, missing: result.missing }
}

const TEXT = [
  '= Eins <sec-eins>',
  '',
  'Siehe @sec-zwei und @sec-eins[oben], und @eq-a.',
  '',
  '$ a^2 + b^2 = c^2 $ <eq-a>',
  '',
  '#divider()',
  '',
  '== Zwei <sec-zwei>',
  '',
  '#figure(image("assets/a.png", width: 1cm), caption: [Ein Bild]) <fig-a>',
  '',
  'Bild @fig-a, Beleg @kant.',
  '',
].join('\n')
const BIB =
  '@book{kant, author = {Kant, Immanuel}, title = {Kritik}, year = {1781}, publisher = {Hartknoch}}\n'

describe.skipIf(!installed)('the folder compiled with plain Typst', () => {
  it('compiles with no template at all: formulas are numbered, a heading without a number is named by its title', async () => {
    const { target, missing } = await folderOf(
      input({ sheets: [{ path: 'a/eins.typ', text: TEXT }], bibliography: BIB }),
      `${HEAD}#body\n#meta.bibliography\n`,
    )
    expect(missing).toEqual([])
    const { ask } = await compile(target)
    expect(ask('query(bibliography).len()')).toBe(1)
    expect(ask('query(math.equation.where(block: true)).first().numbering')).toBe('(1)')
    // The reference to the heading is a link with its title; the one with words of its own too.
    const links = ask('query(link).map(l => repr(l.body))') as string[]
    expect(links.some((body) => body.includes('Zwei'))).toBe(true)
    expect(links.some((body) => body.includes('oben'))).toBe(true)
  })

  it('compiles with a template that numbers headings and sets the bibliography, and leaves both to it', async () => {
    const { target } = await folderOf(
      input({
        sheets: [{ path: 'a/eins.typ', text: TEXT }],
        bibliography: BIB,
        titelei: {
          subtitle: '',
          authors: [{ name: 'Erika Muster', affiliation: '' }],
          date: '',
          version: '',
          head: '',
          foot: '',
          image: '',
          parts: [{ slot: 'abstract', text: 'Kurz gesagt.\n' }],
        },
      }),
      [
        '#import "template.typ": article',
        HEAD,
        '#show: article.with(title: meta.title, authors: meta.authors, abstract: meta.parts.at("abstract", default: none))',
        '#body',
        '#meta.bibliography',
        '',
      ].join('\n'),
    )
    const { ask } = await compile(target)
    // The third heading is the bibliography's own, which has no number.
    expect(ask('query(heading).map(h => h.numbering)')).toEqual(['1.1', '1.1', null])
    const links = ask('query(link).map(l => repr(l.body))') as string[]
    expect(links.some((body) => body.includes('Zwei'))).toBe(false)
    expect(ask('query(bibliography).first().title.text')).toBe('Quellen')
  })

  it('uses the citation style that was chosen over the template’s', async () => {
    const main = [
      '#import "template.typ": article',
      HEAD,
      '#show: article.with(title: meta.title)',
      '#body',
      '#meta.bibliography',
      '',
    ].join('\n')
    const styleOf = async (citationStyle: string | null): Promise<unknown> => {
      const { target } = await folderOf(
        input({ sheets: [{ path: 'a/eins.typ', text: TEXT }], bibliography: BIB, citationStyle }),
        main,
      )
      return (await compile(target)).ask('repr(query(bibliography).first().style)')
    }
    const templates = await styleOf(null)
    const chosen = await styleOf('apa-7')
    expect(templates).toContain('ieee')
    expect(chosen).toContain('apa')
  })

  it('lets a table longer than a page go on over the pages, and keeps a short one in one piece', async () => {
    const rows = (n: number): string =>
      Array.from({ length: n }, (_, i) => `[${i + 1}], [x],`).join(' ')
    const table = (n: number, label: string): string =>
      `#figure(table(columns: 2, table.header([A], [B]), ${rows(n)}), caption: [T]) <${label}>\n`
    const small = `#set page(width: 12cm, height: 8cm)\n${HEAD}#body\n`
    const long = await folderOf(
      input({ sheets: [{ path: 'a/eins.typ', text: `Davor.\n\n${table(60, 'tbl-lang')}` }] }),
      small,
    )
    expect((await compile(long.target)).pages).toBeGreaterThan(4)

    // Half a page of text, then a table of five rows: it does not fit on the page, and moves whole.
    const filler = Array.from({ length: 6 }, () => 'Ein Absatz, der eine Zeile füllt.').join('\n\n')
    const short = await folderOf(
      input({ sheets: [{ path: 'a/eins.typ', text: `${filler}\n\n${table(4, 'tbl-kurz')}` }] }),
      small,
    )
    const shortRun = await compile(short.target)
    expect(shortRun.ask('query(figure.where(kind: table)).first().location().page()')).toBe(2)
    expect(shortRun.pages).toBe(2)
  })

  for (const language of ['de', 'en'])
    it(`compiles the example project (${language}) as it is`, { timeout: 60_000 }, async () => {
      const dir = await temp()
      const projectRoot = join(dir, 'projekt')
      await cp(resolve('examples', language), projectRoot, { recursive: true })
      const opened = await ProjectSession.open(createRootedFs(projectRoot, () => Promise.resolve()))
      if (!opened.ok) throw new Error(JSON.stringify(opened.error))
      const project = await opened.value.typstProject(
        { marks: 'show', comments: 'footnote', citationStyle: 'apa-7' },
        DEFAULTS,
      )
      if (!project.ok) throw new Error(JSON.stringify(project.error))
      expect(project.value.problems).toEqual([])
      const target = join(dir, 'typst')
      const written = await writeTypstFolder({ projectRoot, target, project: project.value })
      expect(written.missing).toEqual([])
      await writeFile(join(target, 'template.typ'), TEMPLATE)
      // Once with a template that numbers nothing, once with one that numbers the headings.
      for (const numbered of [false, true]) {
        await writeFile(
          join(target, 'main.typ'),
          [
            '#import "template.typ": article',
            HEAD,
            `#show: article.with(title: meta.title, authors: meta.authors, abstract: meta.parts.at("abstract", default: none), numbered: ${numbered})`,
            '#body',
            '#meta.bibliography',
            '',
          ].join('\n'),
        )
        const { pages, ask } = await compile(target)
        expect(pages).toBeGreaterThan(5)
        expect(ask('query(heading).len()') as number).toBeGreaterThan(10)
        expect(ask('query(bibliography).len()')).toBe(1)
      }
    })
})

describe('the files of a Typst template in the folder', () => {
  it('are copied beside the app’s folder, without what is the app’s own, and follow the template', async () => {
    const dir = await temp()
    const template = join(dir, 'vorlage')
    const target = join(dir, 'typst')
    await mkdir(join(template, 'img'), { recursive: true })
    await mkdir(join(template, '.git'), { recursive: true })
    await writeFile(join(template, 'main.typ'), '#body\n')
    await writeFile(join(template, 'main.starter.typ'), '= Sample\n')
    await writeFile(join(template, 'typst-template.toml'), 'id = "vorlage"\n')
    await writeFile(join(template, 'img', 'logo.svg'), '<svg/>')
    await writeFile(join(template, '.git', 'config'), 'x')
    await mkdir(join(target, 'ezetta'), { recursive: true })
    await writeFile(join(target, 'ezetta', 'project.typ'), 'kept')
    await writeFile(join(target, 'left-by-another.typ'), 'old')

    await syncTemplateFiles(template, target)
    expect((await readdir(target)).sort()).toEqual(['ezetta', 'img', 'main.typ'])
    expect(await readFile(join(target, 'img', 'logo.svg'), 'utf8')).toBe('<svg/>')
    expect(await readFile(join(target, 'ezetta', 'project.typ'), 'utf8')).toBe('kept')

    // The main file changes, the picture goes: the folder follows, and writes nothing else again.
    const before = await stat(join(target, 'img'))
    await writeFile(join(template, 'main.typ'), '#body // changed\n')
    await rm(join(template, 'img'), { recursive: true })
    await syncTemplateFiles(template, target)
    expect(await readFile(join(target, 'main.typ'), 'utf8')).toBe('#body // changed\n')
    expect((await readdir(target)).sort()).toEqual(['ezetta', 'main.typ'])
    expect(before.isDirectory()).toBe(true)
  })

  it('follow a main file that was corrected within the second, with as many characters', async () => {
    const dir = await temp()
    const template = join(dir, 'vorlage')
    const target = join(dir, 'typst')
    const main = join(template, 'main.typ')
    await mkdir(template, { recursive: true })
    const typed = async (text: string, date: string): Promise<string> => {
      await writeFile(main, text)
      await utimes(main, new Date(date), new Date(date))
      await syncTemplateFiles(template, target)
      return readFile(join(target, 'main.typ'), 'utf8')
    }
    expect(await typed('#nichts()', '2026-12-23T10:00:00.100Z')).toBe('#nichts()')
    expect(await typed('Nachwort.', '2026-12-23T10:00:00.900Z')).toBe('Nachwort.')
  })

  it('never copies a folder of the template named as the app’s own', async () => {
    const dir = await temp()
    const template = join(dir, 'vorlage')
    const target = join(dir, 'typst')
    await mkdir(join(template, 'ezetta'), { recursive: true })
    await writeFile(join(template, 'ezetta', 'project.typ'), 'the template’s')
    await writeFile(join(template, 'main.typ'), '#body\n')
    await syncTemplateFiles(template, target)
    expect(await readdir(target)).toEqual(['main.typ'])
  })
})

describe('a folder the writer keeps', () => {
  it('gets the template’s files that are not there, and keeps one that was changed there', async () => {
    const dir = await temp()
    const template = join(dir, 'vorlage')
    const target = join(dir, 'Meine Arbeit')
    await mkdir(join(template, 'img'), { recursive: true })
    await writeFile(join(template, 'main.typ'), '#body\n')
    await writeFile(join(template, 'main.starter.typ'), '= Sample\n')
    await writeFile(join(template, 'typst-template.toml'), 'id = "vorlage"\n')
    await writeFile(join(template, 'img', 'logo.svg'), '<svg/>')

    expect(await addTemplateFiles(template, target)).toEqual([])
    expect((await readdir(target)).sort()).toEqual(['img', 'main.typ'])

    // The writer changes the main file in the folder; the template's changes meanwhile too.
    await writeFile(join(target, 'main.typ'), '#body // mine\n')
    await writeFile(join(template, 'main.typ'), '#body // the template’s\n')
    await writeFile(join(template, 'refs.bib'), '')
    expect(await addTemplateFiles(template, target)).toEqual(['main.typ'])
    expect(await readFile(join(target, 'main.typ'), 'utf8')).toBe('#body // mine\n')
    expect((await readdir(target)).sort()).toEqual(['img', 'main.typ', 'refs.bib'])
  })

  it('is told apart: not there, empty, a Typst project of the app, or anything else', async () => {
    const dir = await temp()
    expect(await typstFolderState(join(dir, 'neu'))).toBe('new')
    await mkdir(join(dir, 'leer'))
    await writeFile(join(dir, 'leer', '.DS_Store'), '')
    expect(await typstFolderState(join(dir, 'leer'))).toBe('empty')
    await mkdir(join(dir, 'typst', 'ezetta'), { recursive: true })
    await writeFile(join(dir, 'typst', 'ezetta', 'project.typ'), '')
    await writeFile(join(dir, 'typst', 'main.typ'), '')
    expect(await typstFolderState(join(dir, 'typst'))).toBe('typst')
    await mkdir(join(dir, 'anderes'))
    await writeFile(join(dir, 'anderes', 'brief.txt'), '')
    expect(await typstFolderState(join(dir, 'anderes'))).toBe('other')
    expect(await typstFolderState(join(dir, 'anderes', 'brief.txt'))).toBe('other')
  })
})
