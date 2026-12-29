import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  optionAccepts,
  setOptionOverride,
  cleanName,
  customToToml,
  fontFileName,
  parseCustom,
  newTemplateId,
  applyChanges,
  parseSets,
  setValueForAll,
  setsToToml,
} from '@core/export/custom'
import type { OptionOverride, Sets, ValueChange } from '@core/export/custom'
import type { TemplateOption } from '@core/export/template'
import type { FontFamily } from '@core/export/fonts'
import {
  MAX_MAIN_LENGTH,
  PLAIN_MAIN,
  TYPST_MAIN_FILE,
  TYPST_STARTER_FILE,
  TYPST_TEMPLATE_FILE,
  packageName,
  packageSpec,
  proposeMain,
  starterFile,
  typstTemplateToToml,
} from '@core/export/typstTemplate'
import { IpcFailure } from '@shared/ipc'
import { ioFailure } from '../ipc/dispatch'
import { FONTS_DIR, loadTemplates } from './exporter'
import type { Template } from './exporter'
import { renameRetrying, writeFileAtomic } from './rootedFs'
import { ZipError, listZip, readZipEntry, safeEntryPath } from './unzip'
import { makeWritable } from './writable'
import { writeZip } from './zip'
import type { ZipEntry } from './zip'

/**
 * The writer's own templates live in the app's data folder, outside every project: one
 * folder per template, named after its id, with `custom.toml` (name, base) and `style.toml` (only
 * the values the writer changed). This service changes them; `loadTemplates` reads them.
 */
export interface TemplateStoreDeps {
  bundledDir: string
  customDir: string
  /** Moves a file or folder to the system trash. */
  trash: (absPath: string) => Promise<void>
  /** Asks where to save a template file; the path, null when they cancel. */
  pickSavePath: (
    dialogTitle: string,
    filterName: string,
    fileName: string,
  ) => Promise<string | null>
  /** Asks for a template file; the path, null when they cancel. */
  pickTemplateFile: (dialogTitle: string, filterName: string) => Promise<string | null>
  /**
   * The families the compiler finds, with their variants: its own, the system's, and those in a
   * folder of font files (a template made before fonts came from the system may have one).
   */
  families: (fontsDir: string | null) => Promise<FontFamily[]>
  /**
   * Has the compiler make a project folder from a package's template (`typst init`); it fetches
   * the package when the computer does not have it. Without it no Typst template can be added
   * from a package.
   */
  init?: (spec: string, dir: string) => Promise<{ code: number | null; output: string }>
  /** Asks for the folder of a Typst template; the path, null when they cancel. */
  pickTemplateFolder?: (dialogTitle: string) => Promise<string | null>
}

/** The most a folder may hold that is added as a Typst template. */
const MAX_TEMPLATE_FILES = 2000
const MAX_TEMPLATE_BYTES = 200 * 1024 * 1024

/** The most each of a template file's two files may be: a template's values are a few kilobytes. */
const MAX_TEMPLATE_PART = 512 * 1024

/**
 * The two files of a template file (`.ezetta-template`, a zip): `custom.toml` and `style.toml`, in
 * the one folder of the archive or at its top; empty for one that is not there.
 */
async function templateFiles(zipPath: string): Promise<{ custom: string; style: string }> {
  // An archive with a name that leads out of its folder is no template file of the app's.
  const entries = (await listZip(zipPath)).map((entry) => {
    const path = safeEntryPath(entry.name)
    if (path === null) throw new ZipError(`An unsafe name in the archive: ${entry.name}`)
    return { entry, path }
  })
  const folders = new Set(
    entries.flatMap(({ path }) => (path.includes('/') ? [path.split('/')[0]!] : [])),
  )
  const prefix = folders.size === 1 ? `${[...folders][0]!}/` : ''
  const read = async (name: string): Promise<string> => {
    const found = entries.find(({ path }) => path === prefix + name)
    return found
      ? (await readZipEntry(zipPath, found.entry, MAX_TEMPLATE_PART)).toString('utf8')
      : ''
  }
  return { custom: await read('custom.toml'), style: await read('style.toml') }
}

/**
 * Copies a folder of a template: its files and folders, none that is hidden, and no link (which
 * could point anywhere on the computer).
 */
async function copyTree(from: string, to: string): Promise<void> {
  let files = 0
  let bytes = 0
  const walk = async (source: string, target: string): Promise<void> => {
    await mkdir(target, { recursive: true })
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const path = join(source, entry.name)
      if (entry.isDirectory()) await walk(path, join(target, entry.name))
      else if (entry.isFile()) {
        files += 1
        bytes += (await stat(path)).size
        if (files > MAX_TEMPLATE_FILES || bytes > MAX_TEMPLATE_BYTES)
          throw new IpcFailure('too_large', 'The folder is too large for a template')
        await copyFile(path, join(target, entry.name))
        await makeWritable(join(target, entry.name))
      }
    }
  }
  await walk(from, to)
}

/** What the compiler said went wrong, in one line. */
const problemOf = (output: string): string => {
  const lines = output.split(/\r?\n/).map((line) => line.trim())
  const line = lines.find((l) => /^error:/.test(l)) ?? lines.find((l) => l !== '') ?? ''
  return line.replace(/^error:\s*/, '').slice(0, 500)
}

export interface TemplateDetail {
  id: string
  name: string
  builtin: boolean
  base: string | null
  /** What the base template sets (for a bundled template: what it sets itself). */
  baseSets: Sets
  /** What the writer changed on top of the base. */
  overrides: Sets
  /** The families a property can name, with what each has. */
  families: FontFamily[]
  /** The options of the template, with the writer's changes. */
  options: OptionDetail[]
  /** For a Typst template: its main file, the one it came with, and the package it is made from. */
  typst: { main: string; starter: string; source: string } | null
}

/** An option as the editor shows it: what the base says, what the template says, and whether the dialog offers it. */
export type OptionDetail = TemplateOption & { baseDefault: string | boolean; hidden: boolean }

export function createTemplateStore(deps: TemplateStoreDeps): {
  list(): Promise<
    {
      id: string
      name: { de: string; en: string }
      builtin: boolean
      base: string | null
      /** A Typst template: one that is not made for the app. */
      typst: boolean
    }[]
  >
  get(id: string): Promise<TemplateDetail>
  create(baseId: string, name: string): Promise<string>
  rename(id: string, name: string): Promise<void>
  remove(id: string): Promise<void>
  set(id: string, element: string, prop: string, value: string | boolean | null): Promise<Sets>
  /** Sets several values in one write; nothing is written when one of them does not fit. */
  setMany(id: string, changes: readonly ValueChange[]): Promise<Sets>
  /** Writes the template as one file where the writer says (its values, no fonts); null when they cancel. */
  exportFile(
    id: string,
    dialogTitle: string,
    filterName: string,
    fileName: string,
  ): Promise<string | null>
  /** Adds the template in a file the writer picks as one of their own; null when they cancel. */
  importFile(dialogTitle: string, filterName: string): Promise<string | null>
  /** Changes the default of an option of the template, or whether the export dialog offers it; null takes a field back to the base's. */
  setOption(
    id: string,
    option: string,
    patch: { default?: string | boolean | null; hidden?: boolean | null },
  ): Promise<OptionDetail[]>
  /**
   * Adds a template of Typst Universe as a Typst template. `problem` is what the compiler said
   * when it could not make the template's project (no such package, no network).
   */
  addTypst(
    source: string,
    name: string,
  ): Promise<{ id: string; problem: null } | { id: null; problem: string }>
  /** Adds the folder the writer picks as a Typst template; null when they cancel. */
  addTypstFolder(dialogTitle: string, name: string): Promise<string | null>
  /** Writes the main file of a Typst template. */
  setMain(id: string, text: string): Promise<void>
  /** Puts the main file back to what the app proposes from the template's starter, and returns it. */
  resetMain(id: string): Promise<string>
} {
  const all = async (): Promise<Template[]> =>
    (await loadTemplates(deps.bundledDir, deps.customDir)).templates

  const find = async (id: string): Promise<{ template: Template; all: Template[] }> => {
    const templates = await all()
    const template = templates.find((t) => t.info.id === id)
    if (!template) throw new IpcFailure('not_found', `No template ${id}`)
    return { template, all: templates }
  }

  const custom = async (id: string): Promise<Template> => {
    const { template } = await find(id)
    if (!template.custom)
      throw new IpcFailure('forbidden', 'A bundled template cannot be changed; make a copy first')
    return template
  }

  /** A template of the writer's own, of either kind. */
  const own = async (id: string): Promise<Template> => {
    const { template } = await find(id)
    if (!template.custom && !template.typst)
      throw new IpcFailure('forbidden', 'A bundled template cannot be changed; make a copy first')
    return template
  }

  const typst = async (
    id: string,
  ): Promise<Template & { typst: NonNullable<Template['typst']> }> => {
    const { template } = await find(id)
    if (!template.typst) throw new IpcFailure('forbidden', 'Not a Typst template')
    return template as Template & { typst: NonNullable<Template['typst']> }
  }

  /**
   * Changes run one after the other: each reads what is stored, changes it and writes it back, so
   * two at once (two fields left in quick succession) would lose the first.
   */
  let queue: Promise<unknown> = Promise.resolve()
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work)
    queue = run.catch(() => undefined)
    return run
  }

  const folder = (id: string): string => join(deps.customDir, id)

  /**
   * The ids a new template cannot have: those of the templates there are, and the name of
   * everything in the folder of the writer's own. A folder the list does not show (a template whose
   * base this version of the app lacks, one whose file cannot be read) is the writer's all the
   * same: a new template of that name gets a folder of its own and never writes into that one.
   */
  const takenIds = async (templates: readonly Template[]): Promise<string[]> => [
    ...templates.map((t) => t.info.id),
    ...(await readdir(deps.customDir).catch(() => [] as string[])).map((name) =>
      name.toLowerCase(),
    ),
  ]

  /**
   * Makes the folder `project` (a template's starter, as the compiler or the writer left it) a
   * Typst template: the starter's main file is kept under its own name, the app proposes one for
   * the project, and the file that says what the folder is comes last, before the folder moves
   * to its place. A failure before that leaves no half template.
   */
  const adopt = async (project: string, rawName: string, source: string): Promise<string> => {
    const name = cleanName(rawName)
    if (!name) throw new IpcFailure('invalid_name', 'A template needs a name')
    const candidates: { name: string; text: string }[] = []
    for (const entry of await readdir(project, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.typ')) continue
      if ((await stat(join(project, entry.name))).size > MAX_MAIN_LENGTH) continue
      candidates.push({
        name: entry.name,
        text: await readFile(join(project, entry.name), 'utf8'),
      })
    }
    const starter = starterFile(candidates)
    if (!starter)
      throw new IpcFailure('invalid_request', 'The template has no Typst file to start from')
    if (starter.name !== TYPST_STARTER_FILE)
      await rename(join(project, starter.name), join(project, TYPST_STARTER_FILE))
    await writeFileAtomic(join(project, TYPST_MAIN_FILE), proposeMain(starter.text))
    const id = newTemplateId(name, await takenIds(await all()))
    await writeFileAtomic(
      join(project, TYPST_TEMPLATE_FILE),
      typstTemplateToToml({ id, name, source }),
    )
    await renameRetrying(project, folder(id))
    return id
  }
  const fontsFolder = (id: string): string => join(folder(id), FONTS_DIR)

  const fontFiles = async (id: string): Promise<string[]> =>
    (await readdir(fontsFolder(id)).catch(() => [] as string[]))
      .filter((file) => fontFileName(file) === file)
      .sort((a, b) => a.localeCompare(b))

  /** The families a property can name in a template. */
  const familiesOf = async (id: string): Promise<FontFamily[]> => {
    const fonts = await fontFiles(id)
    return deps.families(fonts.length > 0 ? fontsFolder(id) : null)
  }

  /** The options of a template as the editor shows them. */
  const optionsOf = (template: Template, templates: readonly Template[]): OptionDetail[] => {
    const base = template.custom
      ? (templates.find((t) => t.info.id === template.custom!.base) ?? template)
      : template
    return template.info.options.map((option) => ({
      ...option,
      hidden: option.hidden === true,
      baseDefault: base.info.options.find((o) => o.id === option.id)?.default ?? option.default,
    }))
  }

  /** The changes in `options` that the base's options can take. */
  const validOptions = (
    base: readonly TemplateOption[],
    options: Readonly<Record<string, OptionOverride>>,
  ): Record<string, OptionOverride> => {
    const out: Record<string, OptionOverride> = {}
    for (const option of base) {
      const change = options[option.id]
      if (!change) continue
      const kept: OptionOverride = {}
      if (change.default !== undefined && optionAccepts(option, change.default))
        kept.default = change.default
      if (change.hidden === true) kept.hidden = true
      if (Object.keys(kept).length > 0) out[option.id] = kept
    }
    return out
  }

  const methods: ReturnType<typeof createTemplateStore> = {
    async list() {
      return (await all()).map((t) => ({
        id: t.info.id,
        name: t.info.name,
        builtin: t.custom === null && t.typst === null,
        base: t.custom?.base ?? null,
        typst: t.typst !== null,
      }))
    },

    async get(id) {
      const { template, all: templates } = await find(id)
      const baseOf = template.custom
        ? templates.find((t) => t.info.id === template.custom!.base)
        : template
      const baseSets = parseSets(baseOf?.files.find((f) => f.path === 'style.toml')?.content ?? '')
      return {
        id,
        name: template.info.name.de,
        builtin: template.custom === null && template.typst === null,
        base: template.custom?.base ?? null,
        typst: template.typst
          ? {
              main: template.typst.main,
              starter: template.typst.starter,
              source: template.typst.source,
            }
          : null,
        baseSets,
        overrides: template.custom?.overrides ?? {},
        options: optionsOf(template, templates),
        families: template.custom ? await familiesOf(id) : await deps.families(null),
      }
    },

    async create(baseId, rawName) {
      const name = cleanName(rawName)
      if (!name) throw new IpcFailure('invalid_name', 'A template needs a name')
      const { template: source, all: templates } = await find(baseId)
      if (source.typst) {
        // A copy of a Typst template is its folder again, under another name.
        const id = newTemplateId(name, await takenIds(templates))
        const temp = join(deps.customDir, `.adding-${randomBytes(4).toString('hex')}`)
        try {
          await copyTree(source.typst.dir, temp)
          await writeFileAtomic(
            join(temp, TYPST_TEMPLATE_FILE),
            typstTemplateToToml({ id, name, source: source.typst.source }),
          )
          await renameRetrying(temp, folder(id))
        } finally {
          await rm(temp, { recursive: true, force: true }).catch(() => undefined)
        }
        return id
      }
      // A copy of a copy is a copy of the bundled template, with the values changed so far.
      const base = source.custom ? source.custom.base : source.info.id
      const overrides = source.custom?.overrides ?? {}
      const id = newTemplateId(name, await takenIds(templates))
      await mkdir(folder(id), { recursive: true })
      await writeFileAtomic(join(folder(id), 'style.toml'), setsToToml(overrides))
      await writeFileAtomic(
        join(folder(id), 'custom.toml'),
        customToToml({ id, name, base, options: source.custom?.options ?? {} }),
      )
      return id
    },

    async rename(id, rawName) {
      const template = await own(id)
      const name = cleanName(rawName)
      if (!name) throw new IpcFailure('invalid_name', 'A template needs a name')
      if (template.typst) {
        await writeFileAtomic(
          join(folder(id), TYPST_TEMPLATE_FILE),
          typstTemplateToToml({ id, name, source: template.typst.source }),
        )
        return
      }
      await writeFileAtomic(
        join(folder(id), 'custom.toml'),
        customToToml({
          id,
          name,
          base: template.custom!.base,
          options: template.custom!.options,
        }),
      )
    },

    async remove(id) {
      await own(id)
      await deps.trash(folder(id))
    },

    async exportFile(id, dialogTitle, filterName, fileName) {
      await custom(id)
      const target = await deps.pickSavePath(dialogTitle, filterName, fileName)
      if (target === null) return null
      const mtime = Date.now()
      const entries: ZipEntry[] = [
        { name: `${id}/custom.toml`, path: join(folder(id), 'custom.toml'), mtime },
        { name: `${id}/style.toml`, path: join(folder(id), 'style.toml'), mtime },
      ]
      const temp = `${target}.${randomBytes(4).toString('hex')}.tmp`
      try {
        const { gone } = await writeZip(temp, entries)
        // A template whose files went meanwhile (deleted in another window) is no template.
        if (gone.length > 0) throw new Error(`${gone.join(', ')} is gone`)
        await renameRetrying(temp, target)
      } catch (cause) {
        await unlink(temp).catch(() => undefined)
        throw ioFailure(cause)
      }
      return target
    },

    async importFile(dialogTitle, filterName) {
      const source = await deps.pickTemplateFile(dialogTitle, filterName)
      if (source === null) return null
      // Only the two files a template has are read from the archive, into memory: nothing else
      // in it is unpacked, however large it says it is.
      let files: { custom: string; style: string }
      try {
        files = await templateFiles(source)
      } catch (cause) {
        // Why the archive cannot be read is for the log: the writer is told that it is no
        // template file.
        throw new IpcFailure('not_a_template', cause instanceof ZipError ? cause.message : '')
      }
      const info = parseCustom(files.custom)
      if (!info) throw new IpcFailure('not_a_template', 'No custom.toml that can be read')
      const templates = await all()
      if (!templates.some((t) => t.info.id === info.base && t.custom === null && !t.typst))
        // The message is the name of the template it is based on, which the writer is told.
        throw new IpcFailure('unknown_base', info.base)
      const id = newTemplateId(info.name, await takenIds(templates))
      await mkdir(folder(id), { recursive: true })
      // The values are read and written again, so only valid ones arrive.
      await writeFileAtomic(join(folder(id), 'style.toml'), setsToToml(parseSets(files.style)))
      // The file that makes it a template comes last: a failure before leaves no half template.
      await writeFileAtomic(
        join(folder(id), 'custom.toml'),
        customToToml({
          id,
          name: info.name,
          base: info.base,
          options: validOptions(
            templates.find((t) => t.info.id === info.base)!.info.options,
            info.options,
          ),
        }),
      )
      return id
    },

    async setOption(id, optionId, patch) {
      const template = await custom(id)
      const { all: templates } = await find(id)
      const base = templates.find((t) => t.info.id === template.custom!.base)!
      const next = setOptionOverride(template.custom!.options, base.info.options, optionId, patch)
      if (!next) throw new IpcFailure('invalid_request', `Not a value of the option ${optionId}`)
      await writeFileAtomic(
        join(folder(id), 'custom.toml'),
        customToToml({
          id,
          name: template.info.name.de,
          base: template.custom!.base,
          options: next,
        }),
      )
      const reloaded = (await find(id)).template
      return optionsOf(reloaded, templates)
    },

    async addTypst(given, rawName) {
      const spec = packageSpec(given)
      if (!spec) throw new IpcFailure('invalid_request', 'This names no package of Typst Universe')
      if (!deps.init) throw new IpcFailure('forbidden', 'No compiler to fetch the template with')
      await mkdir(deps.customDir, { recursive: true })
      const temp = join(deps.customDir, `.adding-${randomBytes(4).toString('hex')}`)
      try {
        await mkdir(temp)
        // The compiler wants a folder that is not there yet.
        const project = join(temp, 'project')
        const run = await deps.init(spec, project)
        if (run.code !== 0) return { id: null, problem: problemOf(run.output) }
        return {
          id: await adopt(project, rawName.trim() || packageName(spec), spec),
          problem: null,
        }
      } finally {
        await rm(temp, { recursive: true, force: true }).catch(() => undefined)
      }
    },

    async addTypstFolder(dialogTitle, rawName) {
      const source = await deps.pickTemplateFolder?.(dialogTitle)
      if (!source) return null
      await mkdir(deps.customDir, { recursive: true })
      const temp = join(deps.customDir, `.adding-${randomBytes(4).toString('hex')}`)
      try {
        const project = join(temp, 'project')
        await copyTree(source, project)
        return await adopt(project, rawName.trim() || basename(source), '')
      } finally {
        await rm(temp, { recursive: true, force: true }).catch(() => undefined)
      }
    },

    async setMain(id, text) {
      await typst(id)
      if (text.length > MAX_MAIN_LENGTH)
        throw new IpcFailure('too_large', 'The main file is too long')
      await writeFileAtomic(join(folder(id), TYPST_MAIN_FILE), text)
    },

    async resetMain(id) {
      const template = await typst(id)
      const main = template.typst.starter === '' ? PLAIN_MAIN : proposeMain(template.typst.starter)
      await writeFileAtomic(join(folder(id), TYPST_MAIN_FILE), main)
      return main
    },

    async set(id, element, prop, value) {
      const template = await custom(id)
      const { all: templates } = await find(id)
      const base = templates.find((t) => t.info.id === template.custom!.base)
      const baseSets = parseSets(base?.files.find((f) => f.path === 'style.toml')?.content ?? '')
      // A value of "Alle Überschriften" reaches every level, also one that sets its own.
      const result = setValueForAll(baseSets, template.custom!.overrides, element, prop, value)
      if (!result.ok) throw new IpcFailure('invalid_request', result.message)
      await writeFileAtomic(join(folder(id), 'style.toml'), setsToToml(result.sets))
      return result.sets
    },

    async setMany(id, changes) {
      const template = await custom(id)
      const result = applyChanges(template.custom!.overrides, changes)
      if (!result.ok) throw new IpcFailure('invalid_request', result.message)
      await writeFileAtomic(join(folder(id), 'style.toml'), setsToToml(result.sets))
      return result.sets
    },
  }

  return {
    ...methods,
    create: (...args) => exclusive(() => methods.create(...args)),
    rename: (...args) => exclusive(() => methods.rename(...args)),
    remove: (...args) => exclusive(() => methods.remove(...args)),
    set: (...args) => exclusive(() => methods.set(...args)),
    setMany: (...args) => exclusive(() => methods.setMany(...args)),
    setOption: (...args) => exclusive(() => methods.setOption(...args)),
    importFile: (...args) => exclusive(() => methods.importFile(...args)),
    addTypst: (...args) => exclusive(() => methods.addTypst(...args)),
    addTypstFolder: (...args) => exclusive(() => methods.addTypstFolder(...args)),
    setMain: (...args) => exclusive(() => methods.setMain(...args)),
    resetMain: (...args) => exclusive(() => methods.resetMain(...args)),
  }
}
