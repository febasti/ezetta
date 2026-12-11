import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'

export interface ZipFileEntry {
  /** The name inside the archive, with "/". */
  name: string
  method: number
  flags: number
  crc: number
  packed: number
  size: number
  /** Where the entry's local header is. */
  offset: number
}

/** More than this, and a zip is not a backup of a writing project. */
const MAX_ENTRIES = 200_000
const MAX_TOTAL_BYTES = 20 * 1024 * 1024 * 1024
/** More than this, and the list of a zip's files is not one of a backup (200,000 files need about 20 MB). */
const MAX_DIRECTORY_BYTES = 512 * 1024 * 1024
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
/** The long form (Zip64): where four bytes are all ones (or two, for a count), the value stands elsewhere in eight. */
const LONG_END_SIGNATURE = 0x06064b50
const LONG_END_LOCATOR_SIGNATURE = 0x07064b50
const LONG_FIELD = 0x0001
const ALL_32 = 0xffffffff
const ALL_16 = 0xffff

/** Eight bytes as a number. A value JavaScript cannot count with exactly is not one of a real archive. */
function eightAt(buffer: Buffer, at: number): number {
  if (at + 8 > buffer.length) throw new ZipError('The zip file is damaged')
  const value = buffer.readBigUInt64LE(at)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError('The zip file is damaged')
  return Number(value)
}

export class ZipError extends Error {}

/**
 * The relative path an entry's name stands for, or null when it must not be written: an absolute
 * path, a `..` segment, an empty name, and on Windows a drive or a backslash, which parts folders
 * there. This is the guard against an archive that tries to write outside the folder it is unpacked
 * into. On macOS and Linux a backslash and a colon are characters of a name like any other: a
 * project can have them, a backup of it is written with them, and must be read again.
 */
export function safeEntryPath(name: string, platform: string = process.platform): string | null {
  if (name === '' || name.includes('\u0000') || name.startsWith('/')) return null
  if (platform === 'win32' && (name.includes('\\') || /^[A-Za-z]:/.test(name))) return null
  const parts = name.split('/').filter((part, i, all) => part !== '' || i === all.length - 1)
  if (parts.some((part) => part === '..' || part === '.')) return null
  return parts.join('/')
}

/**
 * The entries of a zip file, from its central directory. Only what a backup needs: stored and
 * deflated files, no encryption; in the short form or the long one (Zip64: more than 4 GB, or more
 * than 65,535 files).
 */
export async function listZip(path: string): Promise<ZipFileEntry[]> {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const tailLength = Math.min(size, 22 + 0xffff)
    const tail = Buffer.alloc(tailLength)
    await handle.read(tail, 0, tailLength, size - tailLength)
    let end = -1
    for (let i = tailLength - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        end = i
        break
      }
    }
    if (end < 0) throw new ZipError('Not a zip file')
    let count = tail.readUInt16LE(end + 10)
    let directorySize = tail.readUInt32LE(end + 12)
    let directoryOffset = tail.readUInt32LE(end + 16)
    if (count === ALL_16 || directorySize === ALL_32 || directoryOffset === ALL_32) {
      // The long form: a locator right before this record says where the long end record is.
      const locator = Buffer.alloc(20)
      const locatorAt = size - tailLength + end - 20
      if (locatorAt < 0) throw new ZipError('The zip file is damaged')
      await handle.read(locator, 0, 20, locatorAt)
      if (locator.readUInt32LE(0) !== LONG_END_LOCATOR_SIGNATURE)
        throw new ZipError('The zip file is damaged')
      const longEndAt = eightAt(locator, 8)
      const longEnd = Buffer.alloc(56)
      if (longEndAt + 56 > size) throw new ZipError('The zip file is damaged')
      await handle.read(longEnd, 0, 56, longEndAt)
      if (longEnd.readUInt32LE(0) !== LONG_END_SIGNATURE)
        throw new ZipError('The zip file is damaged')
      count = eightAt(longEnd, 32)
      directorySize = eightAt(longEnd, 40)
      directoryOffset = eightAt(longEnd, 48)
    }
    if (count > MAX_ENTRIES) throw new ZipError('Too many files')
    if (directoryOffset + directorySize > size || directorySize > MAX_DIRECTORY_BYTES)
      throw new ZipError('The zip file is damaged')
    const directory = Buffer.alloc(directorySize)
    await handle.read(directory, 0, directorySize, directoryOffset)
    const entries: ZipFileEntry[] = []
    let at = 0
    for (let i = 0; i < count; i += 1) {
      if (at + 46 > directory.length || directory.readUInt32LE(at) !== CENTRAL_SIGNATURE)
        throw new ZipError('The zip file is damaged')
      const nameLength = directory.readUInt16LE(at + 28)
      const extra = directory.readUInt16LE(at + 30)
      const comment = directory.readUInt16LE(at + 32)
      if (at + 46 + nameLength + extra > directory.length)
        throw new ZipError('The zip file is damaged')
      const entry: ZipFileEntry = {
        flags: directory.readUInt16LE(at + 8),
        method: directory.readUInt16LE(at + 10),
        crc: directory.readUInt32LE(at + 16),
        packed: directory.readUInt32LE(at + 20),
        size: directory.readUInt32LE(at + 24),
        offset: directory.readUInt32LE(at + 42),
        name: directory.subarray(at + 46, at + 46 + nameLength).toString('utf8'),
      }
      if (entry.size === ALL_32 || entry.packed === ALL_32 || entry.offset === ALL_32)
        readLongField(directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extra), entry)
      entries.push(entry)
      at += 46 + nameLength + extra + comment
    }
    return entries
  } finally {
    await handle.close()
  }
}

/**
 * Fills in what an entry has in the long form: in its extra field with the id 1, eight bytes for
 * each of the size, the packed size and the offset that is all ones in the record itself, in that
 * order.
 */
function readLongField(extra: Buffer, entry: ZipFileEntry): void {
  for (let at = 0; at + 4 <= extra.length;) {
    const id = extra.readUInt16LE(at)
    const length = extra.readUInt16LE(at + 2)
    if (id === LONG_FIELD) {
      const field = extra.subarray(at + 4, at + 4 + length)
      let next = 0
      if (entry.size === ALL_32) {
        entry.size = eightAt(field, next)
        next += 8
      }
      if (entry.packed === ALL_32) {
        entry.packed = eightAt(field, next)
        next += 8
      }
      if (entry.offset === ALL_32) entry.offset = eightAt(field, next)
      return
    }
    at += 4 + length
  }
  throw new ZipError('The zip file is damaged')
}

/** Where the data of an entry starts: behind its local header, whose name and extra field can differ from the directory's. */
async function dataStart(zipPath: string, entry: ZipFileEntry): Promise<number> {
  const handle = await open(zipPath, 'r')
  try {
    const header = Buffer.alloc(30)
    await handle.read(header, 0, 30, entry.offset)
    if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new ZipError('The zip file is damaged')
    return entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
  } finally {
    await handle.close()
  }
}

/**
 * Unpacks a zip into `destination` (which must not hold the files already). Every name is checked
 * (`safeEntryPath`), every file's size and checksum are verified, and nothing is written outside
 * the folder. Throws on the first problem; the caller removes what was written (it unpacks into a
 * temporary folder).
 */
export async function extractZip(
  zipPath: string,
  destination: string,
  signal?: AbortSignal,
): Promise<{ files: number; bytes: number }> {
  const entries = await listZip(zipPath)
  const root = resolve(destination)
  let total = 0
  let files = 0
  for (const entry of entries) {
    signal?.throwIfAborted()
    const relative = safeEntryPath(entry.name)
    if (relative === null) throw new ZipError(`An unsafe name in the archive: ${entry.name}`)
    if (relative.endsWith('/')) continue // a folder: made when a file needs it
    if (entry.flags & 1) throw new ZipError('The archive is encrypted')
    if (entry.method !== 0 && entry.method !== 8)
      throw new ZipError(`Unsupported compression in ${entry.name}`)
    total += entry.size
    if (total > MAX_TOTAL_BYTES) throw new ZipError('The archive is too large')
    const target = resolve(root, ...relative.split('/'))
    if (target !== root && !target.startsWith(root + sep))
      throw new ZipError(`An unsafe name in the archive: ${entry.name}`)
    await mkdir(dirname(target), { recursive: true })

    let crc = 0
    let written = 0
    const check = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        crc = zlib.crc32(chunk, crc)
        written += chunk.length
        // A bomb: more data than the directory says.
        if (written > entry.size) done(new ZipError(`${entry.name} is larger than it says`))
        else done(null, chunk)
      },
    })
    const start = await dataStart(zipPath, entry)
    if (entry.packed === 0) {
      // An empty file stored without data: nothing to read.
      await writeFile(target, '', { flag: 'wx' })
    } else {
      const input = createReadStream(zipPath, { start, end: start + entry.packed - 1 })
      const stages: (NodeJS.ReadableStream | NodeJS.WritableStream)[] =
        entry.method === 8 ? [input, zlib.createInflateRaw(), check] : [input, check]
      await pipeline([...stages, createWriteStream(target, { flags: 'wx' })] as never, { signal })
    }
    if (written !== entry.size || crc >>> 0 !== entry.crc)
      throw new ZipError(`${entry.name} is damaged`)
    files += 1
  }
  return { files, bytes: total }
}

/**
 * The content of one file of a zip, read into memory and never written to the disk, with its size
 * and checksum verified. Throws when the file is larger than `limit` (by what the directory says,
 * or by what inflating it gives) or cannot be read.
 */
export async function readZipEntry(
  zipPath: string,
  entry: ZipFileEntry,
  limit: number,
): Promise<Buffer> {
  if (entry.flags & 1) throw new ZipError('The archive is encrypted')
  if (entry.method !== 0 && entry.method !== 8)
    throw new ZipError(`Unsupported compression in ${entry.name}`)
  if (entry.size > limit) throw new ZipError(`${entry.name} is too large`)
  if (entry.packed === 0) {
    if (entry.size !== 0) throw new ZipError(`${entry.name} is damaged`)
    return Buffer.alloc(0)
  }
  const chunks: Buffer[] = []
  let crc = 0
  let read = 0
  const collect = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      crc = zlib.crc32(chunk, crc)
      read += chunk.length
      // A bomb: more data than the directory says.
      if (read > entry.size) return done(new ZipError(`${entry.name} is larger than it says`))
      chunks.push(chunk)
      done()
    },
  })
  const start = await dataStart(zipPath, entry)
  const input = createReadStream(zipPath, { start, end: start + entry.packed - 1 })
  const stages: (NodeJS.ReadableStream | NodeJS.WritableStream)[] =
    entry.method === 8 ? [input, zlib.createInflateRaw(), collect] : [input, collect]
  await pipeline(stages as never)
  if (read !== entry.size || crc >>> 0 !== entry.crc) throw new ZipError(`${entry.name} is damaged`)
  return Buffer.concat(chunks)
}

/**
 * Where in the archive the one folder is that holds `marker` (a project's `project.toml`): a folder at
 * its top, or `''` for the archive itself. Null when there is none, or more than one, and so no
 * telling which is meant. What a Mac's Finder adds to an archive it makes (`__MACOSX/`) and loose
 * files beside the folder do not count.
 */
export function folderHolding(entries: readonly ZipFileEntry[], marker: string): string | null {
  const found = new Set<string>()
  for (const entry of entries) {
    const path = safeEntryPath(entry.name)
    if (path === null || path.split('/')[0] === '__MACOSX') continue
    if (path === marker) found.add('')
    else if (path.split('/').length === 2 && path.endsWith(`/${marker}`))
      found.add(path.split('/')[0]!)
  }
  return found.size === 1 ? [...found][0]! : null
}
