import { randomBytes } from 'node:crypto'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  rmdir,
  stat,
  unlink,
  utimes,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { TYPST_DIR, TYPST_PROJECT_FILE } from '@core/export/typstProject'
import type { TypstProject } from '@core/export/typstProject'
import { TYPST_STARTER_FILE, TYPST_TEMPLATE_FILE } from '@core/export/typstTemplate'
import { isSafeRelativePath } from '@core/project/paths'
import { isInside, realFileInside } from '../security/paths'
import { renameRetrying, writeFileAtomic } from './rootedFs'
import { makeWritable } from './writable'

/**
 * Writes a project as a plain Typst project into a folder (`core/export/typstProject.ts` says what
 * is in it). Only the app's part, the folder `ezetta/`, is written: `main.typ` and whatever else
 * stands beside it belong to the template and to the writer, and are never touched.
 *
 * The folder is written again for every preview, so a file is written only when its text changed
 * and a picture is copied only when its size or its date changed.
 */

export interface TypstFolderResult {
  /** Files written, pictures copied, and what was taken out of `ezetta/`. */
  written: number
  copied: number
  removed: number
  /** Pictures a sheet names that are not files of the project. */
  missing: string[]
}

/** A name as file systems that ignore case and the form of an umlaut compare it. */
const key = (path: string): string => path.normalize('NFC').toLowerCase()

/** True for a path the app may write in the folder: a plain relative one inside `ezetta/`. */
const own = (path: string): boolean => path.startsWith(`${TYPST_DIR}/`) && isSafeRelativePath(path)

/** Whether the file has this text already. */
async function holds(path: string, content: string): Promise<boolean> {
  try {
    return (await readFile(path, 'utf8')) === content
  } catch {
    return false
  }
}

/**
 * Whether a copy that was given the date of its original (`copyAtomic`) is still the same as it:
 * the size and the date, to the millisecond a date is given in. Whole seconds are not enough: a
 * main file that was corrected at once, with as many characters, would never be copied. Where a
 * file system keeps less of a date, a file is copied once too often.
 */
async function isCopyOf(path: string, original: { size: number; mtime: Date }): Promise<boolean> {
  const copy = await stat(path).catch(() => null)
  return (
    copy !== null &&
    copy.isFile() &&
    copy.size === original.size &&
    Math.abs(copy.mtimeMs - original.mtime.getTime()) < 2
  )
}

/** Copies a file through a temporary one beside the target, and gives the copy the date of the original. */
async function copyAtomic(from: string, to: string, modified: Date): Promise<void> {
  await mkdir(dirname(to), { recursive: true })
  const temp = join(dirname(to), `.${basename(to)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await copyFile(from, temp)
    await makeWritable(temp)
    await utimes(temp, modified, modified)
    await renameRetrying(temp, to)
  } catch (cause) {
    await unlink(temp).catch(() => undefined)
    throw cause
  }
}

/** Every file below `dir`, relative to it with "/", and every folder, the deepest first. */
async function listed(dir: string): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = []
  const folders: string[] = []
  const walk = async (rel: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(join(dir, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(path)
        folders.push(path)
      } else files.push(path)
    }
  }
  await walk('')
  return { files, folders }
}

export async function writeTypstFolder(options: {
  /** The project folder, where the pictures are. */
  projectRoot: string
  /** The folder of the Typst project. */
  target: string
  project: TypstProject
  /**
   * Takes out of `ezetta/` what this export does not have: a sheet that left the export, a picture
   * that is no longer used. Nothing outside `ezetta/` is ever taken out.
   */
  prune?: boolean
}): Promise<TypstFolderResult> {
  const target = resolve(options.target)
  const result: TypstFolderResult = { written: 0, copied: 0, removed: 0, missing: [] }
  const kept = new Set<string>()

  for (const file of options.project.files) {
    if (!own(file.path)) throw new Error(`Not a file of the Typst project: ${file.path}`)
    kept.add(key(file.path))
    const path = join(target, file.path)
    if (await holds(path, file.content)) continue
    await writeFileAtomic(path, file.content)
    result.written += 1
  }

  for (const asset of options.project.assets) {
    if (!own(asset.to)) throw new Error(`Not a file of the Typst project: ${asset.to}`)
    // A link in the project folder may point anywhere: only a file that is really in it is copied.
    const source = isSafeRelativePath(asset.from)
      ? await realFileInside(options.projectRoot, asset.from)
      : null
    const original = source === null ? null : await stat(source).catch(() => null)
    if (source === null || original === null || !original.isFile()) {
      result.missing.push(asset.from)
      continue
    }
    kept.add(key(asset.to))
    const path = join(target, asset.to)
    if (await isCopyOf(path, original)) continue
    await copyAtomic(source, path, original.mtime)
    result.copied += 1
  }

  if (options.prune) {
    const folder = join(target, TYPST_DIR)
    const { files, folders } = await listed(folder)
    for (const file of files) {
      if (kept.has(key(`${TYPST_DIR}/${file}`))) continue
      const path = join(folder, file)
      if (!isInside(folder, path)) continue
      await rm(path, { force: true })
      result.removed += 1
    }
    // A folder that is empty now goes too; one that still holds something stays (`rmdir` refuses).
    for (const dir of folders) await rmdir(join(folder, dir)).catch(() => undefined)
  }
  return result
}

/** True for a file of a template's folder that is the app's own, hidden, or in the place of the app's folder. */
const apart = (path: string): boolean =>
  path === TYPST_TEMPLATE_FILE ||
  path === TYPST_STARTER_FILE ||
  path.split('/').some((part) => part.startsWith('.')) ||
  path === TYPST_DIR ||
  path.startsWith(`${TYPST_DIR}/`)

/**
 * The files of a Typst template that go into a project's folder: its main file and what its starter
 * brought, each with where it is and when it was changed. A link is not followed.
 */
async function templateFiles(
  templateDir: string,
): Promise<{ file: string; source: string; size: number; modified: Date }[]> {
  const out: { file: string; source: string; size: number; modified: Date }[] = []
  for (const file of (await listed(templateDir)).files) {
    if (apart(file) || !isSafeRelativePath(file)) continue
    const source = join(templateDir, file)
    const original = await lstat(source).catch(() => null)
    if (original?.isFile())
      out.push({ file, source, size: original.size, modified: original.mtime })
  }
  return out
}

/**
 * Puts the files of a Typst template into a folder the writer keeps (`Als Typst-Ordner
 * speichern`): a file that is not there is added, and one that is there is left as it is, since
 * the writer may have changed it. Gives the files that were left and are not the template's.
 */
export async function addTemplateFiles(templateDir: string, targetDir: string): Promise<string[]> {
  const target = resolve(targetDir)
  const kept: string[] = []
  for (const { file, source, modified } of await templateFiles(templateDir)) {
    const path = join(target, file)
    const there = await readFile(path).catch(() => null)
    if (there === null) await copyAtomic(source, path, modified)
    else if (!there.equals(await readFile(source))) kept.push(file)
  }
  return kept.sort((a, b) => a.localeCompare(b))
}

/**
 * What a folder is that a Typst project is to be saved in: not there, empty, a Typst project the
 * app wrote before, or something else (a folder with other files, a file), which is left alone.
 */
export async function typstFolderState(
  targetDir: string,
): Promise<'new' | 'empty' | 'typst' | 'other'> {
  const info = await stat(targetDir).catch(() => null)
  if (info === null) return 'new'
  if (!info.isDirectory()) return 'other'
  // What the system puts into every folder it shows does not count.
  const names = (await readdir(targetDir)).filter(
    (name) => name !== '.DS_Store' && name !== 'Thumbs.db' && name !== 'desktop.ini',
  )
  if (names.length === 0) return 'empty'
  const own = await stat(join(targetDir, TYPST_PROJECT_FILE)).catch(() => null)
  return own?.isFile() ? 'typst' : 'other'
}

/**
 * Puts the files of a Typst template (its main file and what its starter brought) into the folder
 * its project is compiled in, beside `ezetta/`, and takes out what another template left there.
 * The file that says what the template is, and the starter's main file kept beside the writer's,
 * are the app's and stay behind. A link is not followed.
 */
export async function syncTemplateFiles(templateDir: string, targetDir: string): Promise<void> {
  const target = resolve(targetDir)
  const kept = new Set<string>()
  for (const { file, source, size, modified } of await templateFiles(templateDir)) {
    kept.add(key(file))
    const path = join(target, file)
    if (!(await isCopyOf(path, { size, mtime: modified }))) await copyAtomic(source, path, modified)
  }
  const { files, folders } = await listed(target)
  for (const file of files) {
    if (file.startsWith(`${TYPST_DIR}/`) || kept.has(key(file))) continue
    await rm(join(target, file), { force: true })
  }
  for (const dir of folders)
    if (dir !== TYPST_DIR && !dir.startsWith(`${TYPST_DIR}/`))
      await rmdir(join(target, dir)).catch(() => undefined)
}
