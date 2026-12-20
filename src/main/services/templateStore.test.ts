import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMBEDDED_FONTS } from '@core/export/elements'
import { parseStyle } from '@core/export/style'
import { loadTemplates } from './exporter'
import { listZip } from './unzip'
import { writeZip } from './zip'
import { createTemplateStore } from './templateStore'

const BUNDLED = resolve('templates')

const STARTER = `#import "@preview/a-thesis:1.2.0": thesis

#show: thesis.with(
  title: "Your Title",
  author: "Your Name",
)

= Introduction
Text.

#bibliography("refs.bib")
`

let dir: string
let trashed: string[]
let savePath: string | null
let templateFile: string | null
/** What the compiler's `init` does here: the files it makes, or the error it prints. */
let starter: Record<string, string> | { error: string }
let asked: string[]
let templateFolder: string | null
const store = () =>
  createTemplateStore({
    bundledDir: BUNDLED,
    customDir: join(dir, 'templates'),
    trash: async (path) => {
      trashed.push(path)
      await rm(path, { recursive: true })
    },
    pickSavePath: async () => savePath,
    pickTemplateFile: async () => templateFile,
    init: async (spec, target) => {
      asked.push(spec)
      if ('error' in starter)
        return { code: 1, output: `downloading ${spec}\nerror: ${starter.error}\n` }
      for (const [name, text] of Object.entries(starter)) {
        await mkdir(join(target, name, '..'), { recursive: true })
        await writeFile(join(target, name), text)
      }
      return { code: 0, output: '' }
    },
    pickTemplateFolder: async () => templateFolder,
    // The compiler names families; here a file named Foo.ttf stands for the family Foo.
    families: async (fontsDir) =>
      [
        ...EMBEDDED_FONTS,
        ...(fontsDir ? (await readdir(fontsDir)).map((f) => f.replace(/\.[a-z]+$/, '')) : []),
      ].map((name) => ({
        name,
        variants: [{ style: 'normal' as const, weight: [400, 400] as [number, number] }],
      })),
  })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wm-templates-'))
  trashed = []
  savePath = join(dir, 'out.ezetta-template')
  templateFile = null
  starter = { 'main.typ': STARTER, 'refs.bib': '@book{a, title = {A}}\n', 'img/logo.svg': '<svg/>' }
  asked = []
  templateFolder = null
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('the writer’s own templates', () => {
  it('lists the bundled templates as read-only', async () => {
    const list = await store().list()
    expect(list.map((t) => t.id).sort()).toEqual([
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
    expect(list.every((t) => t.builtin && t.base === null)).toBe(true)
  })

  it('makes a copy of a template with a name of its own, and keeps nothing of the base on disk but its name', async () => {
    const id = await store().create('essay', 'Meine Fassung')
    expect(id).toBe('meine-fassung')
    expect(await readdir(join(dir, 'templates', id))).toEqual(['custom.toml', 'style.toml'])
    const list = await store().list()
    expect(list.find((t) => t.id === id)).toMatchObject({
      name: { de: 'Meine Fassung', en: 'Meine Fassung' },
      builtin: false,
      base: 'essay',
    })
  })

  it('gives each copy its own id', async () => {
    const a = await store().create('essay', 'Kopie')
    const b = await store().create('essay', 'Kopie')
    expect([a, b]).toEqual(['kopie', 'kopie-2'])
  })

  it('never writes into a folder that is there, also one the list does not show', async () => {
    // A template of the writer's whose base this version of the app does not have: not listed.
    const hidden = join(dir, 'templates', 'meine-vorlage')
    await mkdir(hidden, { recursive: true })
    const custom = 'id = "meine-vorlage"\nname = "Meine Vorlage"\nbase = "gone"\n'
    await writeFile(join(hidden, 'custom.toml'), custom)
    await writeFile(join(hidden, 'style.toml'), '[heading_1]\nsize = "3em"\n')
    expect((await store().list()).some((t) => t.id === 'meine-vorlage')).toBe(false)

    const made = await store().create('essay', 'Meine Vorlage')
    expect(made).toBe('meine-vorlage-2')
    templateFile = (await store().exportFile(made, 't', 'f', 'x'))!
    await store().remove(made)
    await writeFile(join(dir, 'templates', made), 'a file of that name')
    expect(await store().importFile('t', 'f')).toBe('meine-vorlage-3')
    expect(await readFile(join(hidden, 'custom.toml'), 'utf8')).toBe(custom)
    expect(await readFile(join(hidden, 'style.toml'), 'utf8')).toContain('3em')
  })

  it('refuses a name with nothing in it and a base that does not exist', async () => {
    await expect(store().create('essay', '   ')).rejects.toMatchObject({ code: 'invalid_name' })
    await expect(store().create('nope', 'X')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('changes a value and takes it back to the base’s', async () => {
    const id = await store().create('essay', 'Meine')
    const overrides = await store().set(id, 'heading_2', 'size', '2em')
    expect(overrides).toEqual({ heading_2: { size: '2em' } })
    const detail = await store().get(id)
    expect(detail.overrides).toEqual({ heading_2: { size: '2em' } })
    expect(detail.baseSets['heading_2']).toMatchObject({ size: '1.15em' })
    expect(await store().set(id, 'heading_2', 'size', null)).toEqual({})
    expect(await readFile(join(dir, 'templates', id, 'style.toml'), 'utf8')).not.toContain(
      'heading_2',
    )
  })

  it('keeps every value when several are changed at once', async () => {
    const id = await store().create('essay', 'Meine')
    const s = store()
    await Promise.all(
      ['0.5pt', '1pt', '2pt', '3pt', '4pt'].map((value, i) =>
        s.set(id, `heading_${(i % 4) + 1}`, i < 4 ? 'size' : 'above', value),
      ),
    )
    await Promise.all([
      s.set(id, 'body', 'size', '9pt'),
      s.set(id, 'body', 'font', 'New Computer Modern'),
      s.set(id, 'quote', 'size', '0.8em'),
    ])
    expect((await s.get(id)).overrides).toEqual({
      heading_1: { size: '0.5pt', above: '4pt' },
      heading_2: { size: '1pt' },
      heading_3: { size: '2pt' },
      heading_4: { size: '3pt' },
      body: { size: '9pt', font: 'New Computer Modern' },
      quote: { size: '0.8em' },
    })
  })

  it('changes several values in one write, and none when one of them does not fit', async () => {
    const id = await store().create('essay', 'Meine')
    await store().set(id, 'title_page', 'padding', '2%')
    const overrides = await store().setMany(id, [
      { element: 'title_page', prop: 'fill', value: 'accent' },
      { element: 'title_page', prop: 'padding', value: null },
      { element: 'title_page_title', prop: 'color', value: 'accent_contrast' },
    ])
    expect(overrides).toEqual({
      title_page: { fill: 'accent' },
      title_page_title: { color: 'accent_contrast' },
    })
    await expect(
      store().setMany(id, [
        { element: 'title_page', prop: 'fill', value: null },
        { element: 'title_page', prop: 'padding', value: '1em); #x(' },
      ]),
    ).rejects.toMatchObject({ code: 'invalid_request' })
    expect((await store().get(id)).overrides).toEqual(overrides)
    await expect(store().setMany('essay', [])).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('refuses a value that is not valid, and a change to a bundled template', async () => {
    const id = await store().create('essay', 'Meine')
    await expect(store().set(id, 'body', 'size', '1em); #x(')).rejects.toMatchObject({
      code: 'invalid_request',
    })
    await expect(store().set('essay', 'body', 'size', '9pt')).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(store().rename('essay', 'X')).rejects.toMatchObject({ code: 'forbidden' })
    await expect(store().remove('essay')).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('renames, and removes to the trash', async () => {
    const id = await store().create('manuskript', 'Alt')
    await store().rename(id, 'Neu')
    expect((await store().list()).find((t) => t.id === id)?.name.de).toBe('Neu')
    await store().remove(id)
    expect(trashed).toEqual([join(dir, 'templates', id)])
    expect((await store().list()).some((t) => t.id === id)).toBe(false)
  })

  it('copies a copy from the bundled template with the values changed so far', async () => {
    const first = await store().create('essay', 'Erste')
    await store().set(first, 'body', 'size', '9pt')
    const second = await store().create(first, 'Zweite')
    const detail = await store().get(second)
    expect(detail.base).toBe('essay')
    expect(detail.overrides).toEqual({ body: { size: '9pt' } })
  })

  it('exports with the base’s values and the writer’s on top', async () => {
    const id = await store().create('essay', 'Meine')
    await store().set(id, 'body', 'size', '9pt')
    const { templates } = await loadTemplates(BUNDLED, join(dir, 'templates'))
    const template = templates.find((t) => t.info.id === id)!
    expect(template.info.options.map((o) => o.id)).toContain('contents')
    const style = parseStyle(template.files.find((f) => f.path === 'style.toml')!.content).style
    expect(style['body']!['size']).toBe('9pt')
    expect(style['body']!['font']).toBe('Libertinus Serif')
    expect(template.files.some((f) => f.path === 'lib.typ')).toBe(true)
  })

  it('ignores folders that are not templates, ones whose id is not the folder’s name, and ones whose base is gone', async () => {
    const root = join(dir, 'templates')
    await mkdir(join(root, 'stray'), { recursive: true })
    await writeFile(join(root, 'stray', 'notes.txt'), 'x')
    await mkdir(join(root, 'liar'), { recursive: true })
    await writeFile(join(root, 'liar', 'custom.toml'), 'id = "other"\nname = "X"\nbase = "essay"')
    await mkdir(join(root, 'orphan'), { recursive: true })
    await writeFile(join(root, 'orphan', 'custom.toml'), 'id = "orphan"\nname = "X"\nbase = "gone"')
    await mkdir(join(root, 'essay'), { recursive: true })
    await writeFile(join(root, 'essay', 'custom.toml'), 'id = "essay"\nname = "X"\nbase = "essay"')
    const { templates } = await loadTemplates(BUNDLED, root)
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
    expect(templates.find((t) => t.info.id === 'essay')!.custom).toBeNull()
  })

  describe('options', () => {
    it('shows the options of the base with its defaults', async () => {
      const id = await store().create('essay', 'Meine')
      const { options } = await store().get(id)
      // Essay prints its title above the text.
      const title = options.find((o) => o.id === 'title_place')!
      expect(title).toMatchObject({ default: 'head', baseDefault: 'head', hidden: false })
      expect(
        (await store().get('monographie')).options.some((o) => o.id === 'chapter_new_page'),
      ).toBe(true)
    })

    it('changes a default and hides an option, in the template only', async () => {
      const id = await store().create('essay', 'Meine')
      await store().setOption(id, 'title_place', { default: 'page' })
      const options = await store().setOption(id, 'contents', { default: true, hidden: true })
      expect(options.find((o) => o.id === 'title_place')).toMatchObject({
        default: 'page',
        baseDefault: 'head',
      })
      expect(options.find((o) => o.id === 'contents')).toMatchObject({
        default: true,
        hidden: true,
      })
      const { templates } = await loadTemplates(BUNDLED, join(dir, 'templates'))
      const mine = templates.find((t) => t.info.id === id)!
      expect(mine.info.options.find((o) => o.id === 'contents')).toMatchObject({ hidden: true })
      const essay = templates.find((t) => t.info.id === 'essay')!
      expect(essay.info.options.find((o) => o.id === 'contents')?.hidden).toBeUndefined()
      // Back to the base's.
      const back = await store().setOption(id, 'title_place', { default: null })
      expect(back.find((o) => o.id === 'title_place')).toMatchObject({ default: 'head' })
    })

    it('refuses a value the option does not take, and an option the base does not have', async () => {
      const id = await store().create('essay', 'Meine')
      await expect(store().setOption(id, 'contents', { default: 'huge' })).rejects.toMatchObject({
        code: 'invalid_request',
      })
      await expect(store().setOption(id, 'nope', { hidden: true })).rejects.toMatchObject({
        code: 'invalid_request',
      })
      await expect(store().setOption('essay', 'contents', { hidden: true })).rejects.toMatchObject({
        code: 'forbidden',
      })
    })

    it('stay with a copy, a renamed template and a template file', async () => {
      const id = await store().create('essay', 'Meine')
      await store().setOption(id, 'contents', { default: true })
      const copy = await store().create(id, 'Kopie')
      expect((await store().get(copy)).options.find((o) => o.id === 'contents')).toMatchObject({
        default: true,
      })
      await store().rename(id, 'Umbenannt')
      expect((await store().get(id)).options.find((o) => o.id === 'contents')).toMatchObject({
        default: true,
      })
      templateFile = (await store().exportFile(id, 't', 'f', 'x'))!
      const imported = (await store().importFile('t', 'f'))!
      expect((await store().get(imported)).options.find((o) => o.id === 'contents')).toMatchObject({
        default: true,
      })
    })

    it('are cleaned when a template file comes in', async () => {
      await writeZip(
        join(dir, 'opts.ezetta-template'),
        await (async () => {
          const path = join(dir, 'opts.toml')
          await writeFile(
            path,
            'id = "x"\nname = "Optionen"\nbase = "essay"\n[options.contents]\ndefault = "a9"\nhidden = true\n[options.nope]\nhidden = true\n[options.title_page]\ndefault = true',
          )
          return [{ name: 'x/custom.toml', path, mtime: Date.now() }]
        })(),
      )
      templateFile = join(dir, 'opts.ezetta-template')
      const id = (await store().importFile('t', 'f'))!
      const { options } = await store().get(id)
      expect(options.find((o) => o.id === 'contents')).toMatchObject({
        default: false,
        hidden: true,
      })
      // The switch "Titelseite" of an earlier version is the choice of where the title stands.
      expect(options.find((o) => o.id === 'title_place')).toMatchObject({ default: 'page' })
      expect(options.some((o) => o.id === 'nope')).toBe(false)
    })
  })

  describe('fonts', () => {
    const fontsDir = (id: string) => join(dir, 'templates', id, 'fonts')

    it('shows a template the families the compiler finds, with their variants', async () => {
      const families = (await store().get('essay')).families
      expect(families.map((f) => f.name)).toEqual([...EMBEDDED_FONTS])
      expect(families[0]!.variants).toEqual([{ style: 'normal', weight: [400, 400] }])
    })

    it('still gives the compiler the fonts a template made earlier has in its folder', async () => {
      const id = await store().create('essay', 'Meine')
      const before = await loadTemplates(BUNDLED, join(dir, 'templates'))
      expect(before.templates.find((t) => t.info.id === id)!.fontsDir).toBeNull()
      await mkdir(fontsDir(id), { recursive: true })
      await writeFile(join(fontsDir(id), 'Lato.otf'), 'x')
      const after = await loadTemplates(BUNDLED, join(dir, 'templates'))
      expect(after.templates.find((t) => t.info.id === id)!.fontsDir).toBe(fontsDir(id))
      expect((await store().get(id)).families.map((f) => f.name)).toContain('Lato')
    })
  })

  describe('template files', () => {
    const fileOf = (name: string) => join(dir, name)

    it('writes the template with its styles as one file, without fonts', async () => {
      const id = await store().create('essay', 'Meine')
      await store().set(id, 'body', 'size', '9pt')
      await mkdir(join(dir, 'templates', id, 'fonts'), { recursive: true })
      await writeFile(join(dir, 'templates', id, 'fonts', 'Lato.ttf'), 'font data')
      const path = await store().exportFile(id, 't', 'f', 'Meine.ezetta-template')
      expect(path).toBe(join(dir, 'out.ezetta-template'))
      const names = (await listZip(path!)).map((e) => e.name).sort()
      expect(names).toEqual([`${id}/custom.toml`, `${id}/style.toml`])
    })

    it('writes nothing when the writer cancels, and nothing of a bundled template', async () => {
      const id = await store().create('essay', 'Meine')
      savePath = null
      expect(await store().exportFile(id, 't', 'f', 'x')).toBeNull()
      savePath = join(dir, 'out.ezetta-template')
      await expect(store().exportFile('essay', 't', 'f', 'x')).rejects.toMatchObject({
        code: 'forbidden',
      })
      expect(await readdir(dir)).not.toContain('out.ezetta-template')
    })

    it('takes a template file back in as a template of its own, with its values', async () => {
      const id = await store().create('manuskript', 'Weitergegeben')
      await store().set(id, 'heading_1', 'size', '2.5em')
      templateFile = (await store().exportFile(id, 't', 'f', 'x'))!

      // On another machine the id is free; here it is not, and the copy gets its own.
      const imported = await store().importFile('t', 'f')
      expect(imported).toBe('weitergegeben-2')
      const detail = await store().get(imported!)
      expect(detail).toMatchObject({
        name: 'Weitergegeben',
        base: 'manuskript',
        overrides: { heading_1: { size: '2.5em' } },
      })
      expect(await readdir(join(dir, 'templates'))).not.toContainEqual(
        expect.stringContaining('.importing'),
      )
    })

    it('keeps only valid values, and no fonts', async () => {
      await writeZip(
        fileOf('mixed.ezetta-template'),
        await files({
          'x/custom.toml': 'id = "x"\nname = "Gemischt"\nbase = "essay"',
          'x/style.toml':
            '[element.body]\nsize = "9pt"\nfont = "A\\" + panic()"\n[element.nope]\nx = "1"',
          'x/fonts/Good.ttf': 'ok',
          'x/fonts/notes.txt': 'not a font',
          'x/other.typ': '#panic()',
        }),
      )
      templateFile = fileOf('mixed.ezetta-template')
      const id = (await store().importFile('t', 'f'))!
      expect(id).toBe('gemischt')
      expect((await store().get(id)).overrides).toEqual({ body: { size: '9pt' } })
      expect(await readdir(join(dir, 'templates', id))).toEqual(['custom.toml', 'style.toml'])
    })

    it('refuses a file that is not a template, one based on a template this app lacks, and a hostile one', async () => {
      await writeZip(fileOf('plain.zip'), await files({ 'a/readme.txt': 'hello' }))
      templateFile = fileOf('plain.zip')
      await expect(store().importFile('t', 'f')).rejects.toMatchObject({ code: 'not_a_template' })

      await writeFile(fileOf('garbage.ezetta-template'), 'not a zip at all')
      templateFile = fileOf('garbage.ezetta-template')
      await expect(store().importFile('t', 'f')).rejects.toMatchObject({ code: 'not_a_template' })

      await writeZip(
        fileOf('orphan.ezetta-template'),
        await files({ 'x/custom.toml': 'id = "x"\nname = "Waise"\nbase = "gone"' }),
      )
      templateFile = fileOf('orphan.ezetta-template')
      await expect(store().importFile('t', 'f')).rejects.toMatchObject({
        code: 'unknown_base',
        message: 'gone',
      })

      await writeZip(
        fileOf('hostile.ezetta-template'),
        await files({
          'x/custom.toml': 'id = "x"\nname = "Böse"\nbase = "essay"',
          '../../escaped.txt': 'x',
        }),
      )
      templateFile = fileOf('hostile.ezetta-template')
      await expect(store().importFile('t', 'f')).rejects.toMatchObject({ code: 'not_a_template' })
      expect(await readdir(dir)).not.toContain('escaped.txt')
      expect((await store().list()).map((t) => t.id).sort()).toEqual([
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
    })

    it('reads only its two files: a damaged file beside them is never unpacked', async () => {
      const zip = fileOf('beside.ezetta-template')
      await writeZip(
        zip,
        await files({
          'x/custom.toml': 'id = "x"\nname = "Daneben"\nbase = "essay"',
          'x/style.toml': '[element.body]\nsize = "9pt"',
          'x/padding.bin': 'Hier könnte ein großer Anhang stehen, der nie gelesen wird.',
        }),
      )
      // A flipped byte in the data of the third file, which unpacking it would notice.
      const padding = (await listZip(zip)).find((e) => e.name === 'x/padding.bin')!
      const bytes = await readFile(zip)
      bytes[padding.offset + 30 + padding.name.length + 3]! ^= 0xff
      await writeFile(zip, bytes)
      templateFile = zip
      const id = (await store().importFile('t', 'f'))!
      expect(id).toBe('daneben')
      expect((await store().get(id)).overrides).toEqual({ body: { size: '9pt' } })
      expect(await readdir(join(dir, 'templates'))).toEqual([id])
    })

    it('refuses a template file whose values are larger than a template’s', async () => {
      await writeZip(
        fileOf('large.ezetta-template'),
        await files({
          'x/custom.toml': `id = "x"\nname = "Groß"\nbase = "essay"\n${'# …\n'.repeat(200_000)}`,
        }),
      )
      templateFile = fileOf('large.ezetta-template')
      await expect(store().importFile('t', 'f')).rejects.toMatchObject({ code: 'not_a_template' })
    })

    it('does nothing when the writer cancels the import', async () => {
      templateFile = null
      expect(await store().importFile('t', 'f')).toBeNull()
    })

    /** Writes the contents to files in a scratch folder and returns the zip entries for them. */
    async function files(contents: Record<string, string>) {
      const scratch = await mkdtemp(join(dir, 'src-'))
      const entries = []
      let n = 0
      for (const [name, text] of Object.entries(contents)) {
        const path = join(scratch, `f${n++}`)
        await writeFile(path, text)
        entries.push({ name, path, mtime: Date.now() })
      }
      return entries
    }
  })
})

describe('Typst templates', () => {
  it('are added from a package: the compiler makes the starter, and the app proposes a main file', async () => {
    const added = await store().addTypst(' A-Thesis ', '')
    expect(asked).toEqual(['@preview/a-thesis'])
    expect(added).toEqual({ id: 'a-thesis', problem: null })
    const folder = join(dir, 'templates', 'a-thesis')
    expect((await readdir(folder)).sort()).toEqual([
      'img',
      'main.starter.typ',
      'main.typ',
      'refs.bib',
      'typst-template.toml',
    ])
    expect(await readFile(join(folder, 'main.starter.typ'), 'utf8')).toBe(STARTER)
    const main = await readFile(join(folder, 'main.typ'), 'utf8')
    expect(main).toContain('#import "ezetta/project.typ": meta, body, defaults')
    expect(main).toContain('  title: meta.title,')
    expect(main).toContain('#body\n\n#meta.bibliography\n')

    const entry = (await store().list()).find((t) => t.id === 'a-thesis')
    expect(entry).toEqual({
      id: 'a-thesis',
      name: { de: 'a-thesis', en: 'a-thesis' },
      builtin: false,
      base: null,
      typst: true,
    })
    const detail = await store().get('a-thesis')
    expect(detail.typst).toEqual({ main, starter: STARTER, source: '@preview/a-thesis' })
    expect(detail.options).toEqual([])
    // Nothing is left of the folder the compiler worked in.
    expect((await readdir(join(dir, 'templates'))).sort()).toEqual(['a-thesis'])
  })

  it('say what the compiler said when it could not fetch the package, and leave nothing behind', async () => {
    starter = { error: 'failed to download package (Connection Failed)' }
    expect(await store().addTypst('a-thesis:1.2.0', 'Meine')).toEqual({
      id: null,
      problem: 'failed to download package (Connection Failed)',
    })
    expect(asked).toEqual(['@preview/a-thesis:1.2.0'])
    expect(await readdir(join(dir, 'templates'))).toEqual([])
  })

  it('refuse a name that is no package, before the compiler is asked', async () => {
    for (const source of ['', '--help', '../x', '@local/x:1.0.0'])
      await expect(store().addTypst(source, '')).rejects.toMatchObject({ code: 'invalid_request' })
    expect(asked).toEqual([])
  })

  it('refuse a starter with nothing to start from', async () => {
    starter = { 'refs.bib': '' }
    await expect(store().addTypst('a-thesis', '')).rejects.toMatchObject({
      code: 'invalid_request',
    })
    expect(await readdir(join(dir, 'templates'))).toEqual([])
  })

  it('are added from a folder, without its hidden files, under a name of their own', async () => {
    templateFolder = join(dir, 'Uni Vorlage')
    await mkdir(join(templateFolder, '.git'), { recursive: true })
    await writeFile(join(templateFolder, '.git', 'config'), 'x')
    await writeFile(join(templateFolder, 'thesis.typ'), '#import "uni.typ": uni\n#show: uni\n= A\n')
    await writeFile(join(templateFolder, 'uni.typ'), '#let uni(body) = body\n')
    const id = await store().addTypstFolder('Ordner', '')
    expect(id).toBe('uni-vorlage')
    const folder = join(dir, 'templates', 'uni-vorlage')
    expect((await readdir(folder)).sort()).toEqual([
      'main.starter.typ',
      'main.typ',
      'typst-template.toml',
      'uni.typ',
    ])
    expect((await store().get('uni-vorlage')).typst?.source).toBe('')
    templateFolder = null
    expect(await store().addTypstFolder('Ordner', '')).toBeNull()
  })

  it('keep the main file the writer writes, and can go back to the proposal', async () => {
    await store().addTypst('a-thesis', 'Arbeit')
    const proposed = (await store().get('arbeit')).typst!.main
    await store().setMain('arbeit', '#import "ezetta/project.typ": body\n#body\n')
    expect((await store().get('arbeit')).typst!.main).toBe(
      '#import "ezetta/project.typ": body\n#body\n',
    )
    expect(await store().resetMain('arbeit')).toBe(proposed)
    expect((await store().get('arbeit')).typst!.main).toBe(proposed)
    await expect(store().setMain('arbeit', 'x'.repeat(200_001))).rejects.toMatchObject({
      code: 'too_large',
    })
    await expect(store().setMain('monographie', 'x')).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('are renamed, copied with all their files, and removed to the trash', async () => {
    await store().addTypst('a-thesis', 'Arbeit')
    await store().setMain('arbeit', '#body // mine\n')
    await store().rename('arbeit', 'Abschlussarbeit')
    expect((await store().list()).find((t) => t.id === 'arbeit')?.name.de).toBe('Abschlussarbeit')

    const copy = await store().create('arbeit', 'Zweite')
    expect(copy).toBe('zweite')
    const detail = await store().get('zweite')
    expect(detail.typst).toMatchObject({ main: '#body // mine\n', source: '@preview/a-thesis' })
    expect(await readFile(join(dir, 'templates', 'zweite', 'img', 'logo.svg'), 'utf8')).toBe(
      '<svg/>',
    )

    await store().remove('arbeit')
    expect(trashed).toEqual([join(dir, 'templates', 'arbeit')])
    expect((await store().list()).some((t) => t.id === 'arbeit')).toBe(false)
  })

  it('are not saved as a template file, and a value cannot be set on them', async () => {
    await store().addTypst('a-thesis', 'Arbeit')
    await expect(store().exportFile('arbeit', 'T', 'F', 'a')).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(store().set('arbeit', 'body', 'size', '12pt')).rejects.toMatchObject({
      code: 'forbidden',
    })
  })
})
