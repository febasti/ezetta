import { createWriteStream } from 'node:fs'
import type { WriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import zlib from 'node:zlib'

/** A file to put in the archive: where it is, and what it is called inside (with "/"). */
export interface ZipEntry {
  name: string
  path: string
  /** Modification time in milliseconds. */
  mtime: number
  /** Put the file in as it is, without compressing it: for files that are compressed already (images, other archives). */
  store?: boolean
  /** The file's size in bytes, where the caller has it: it is asked for otherwise. */
  size?: number
}

const STORED = 0
const DEFLATED = 8

/** Whether compressing a file would only cost time: it is an image, a PDF, an archive or a stored git object. */
export function isCompressedAlready(name: string): boolean {
  return (
    /\.(png|jpe?g|gif|webp|heic|avif|pdf|zip|gz|bz2|xz|7z|mp3|mp4|m4a|mov|woff2?)$/i.test(name) ||
    /(^|\/)\.ezetta\/history\.git\/objects\//.test(name)
  )
}

const LOCAL_SIGNATURE = 0x04034b50
const DESCRIPTOR_SIGNATURE = 0x08074b50
const CENTRAL_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
const LONG_END_SIGNATURE = 0x06064b50
const LONG_END_LOCATOR_SIGNATURE = 0x07064b50
/** Bit 3: sizes and checksum follow the data. Bit 11: the name is UTF-8. */
const FLAGS = 0x0808
/**
 * The zip format as it was has four bytes for a size and for a place in the archive, and two for
 * the number of files. A value that does not fit is written as all ones there, and in full (eight
 * bytes) in an extra field: the Zip64 form, which every current zip program reads.
 */
const MAX_32 = 0xffffffff
const MAX_16 = 0xffff
/** The version of the format a reader needs: 2.0, or 4.5 for the long form. */
const VERSION = 20
const LONG_VERSION = 45
/** The id of the extra field that holds sizes and places in eight bytes each. */
const LONG_FIELD = 0x0001
/**
 * A file that is compressed is written in the long form from this much below the four-byte limit:
 * its compressed size is known only after its header is written, and can come out a little above
 * the file's own.
 */
const LONG_MARGIN = 16 * 1024 * 1024

/** Where the short form ends. Tests lower these, to see the long form on a small archive. */
export interface ZipLimits {
  max32?: number
  max16?: number
}

const eight = (value: number): Buffer => {
  const out = Buffer.alloc(8)
  out.writeBigUInt64LE(BigInt(value))
  return out
}

/** The extra field with `values` in eight bytes each, or nothing for none. */
const longField = (values: readonly number[]): Buffer => {
  if (values.length === 0) return Buffer.alloc(0)
  const head = Buffer.alloc(4)
  head.writeUInt16LE(LONG_FIELD, 0)
  head.writeUInt16LE(values.length * 8, 2)
  return Buffer.concat([head, ...values.map(eight)])
}

/** A file opened for reading, or null when it is not there (any other failure is raised). */
async function openUnlessGone(path: string): Promise<FileHandle | null> {
  try {
    return await open(path, 'r')
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw cause
  }
}

/** The whole file from its start, through a handle that stays open for another reading. */
const read = (file: FileHandle) => file.createReadStream({ start: 0, autoClose: false })

/** The date and time of a file in the two 16-bit words of the zip format (local time, 2-second steps). */
function dosTime(ms: number): { time: number; date: number } {
  const d = new Date(Math.max(ms, Date.UTC(1980, 0, 2)))
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

async function write(out: WriteStream, data: Buffer): Promise<void> {
  if (!out.write(data)) await once(out, 'drain')
}

/**
 * Writes a zip archive of files, one after the other, without holding a file in memory: each is
 * compressed as a stream, and its size and checksum are written behind it (a data descriptor), as
 * every zip program reads. An archive of more than 4 GB or 65,535 files, and a file of more than
 * 4 GB in it, are written in the long form (Zip64); everything else is byte for byte the short
 * form. The archive is written to `destination` directly: the caller makes it a temporary name
 * and renames it when this has finished. `signal` stops it.
 *
 * A file that is no longer there when its turn comes (it was removed or renamed after the list was
 * made) is left out and named in `gone`: the caller decides what that means. A file that is opened
 * is read whole, also when it is removed meanwhile.
 */
export async function writeZip(
  destination: string,
  entries: readonly ZipEntry[],
  signal?: AbortSignal,
  limits: ZipLimits = {},
): Promise<{ files: number; bytes: number; gone: string[] }> {
  const max32 = limits.max32 ?? MAX_32
  const max16 = limits.max16 ?? MAX_16
  /** Whether a size or a place needs the long form: the short form's largest value means "see the long one". */
  const long = (value: number): boolean => value >= max32
  signal?.throwIfAborted()
  const out = createWriteStream(destination)
  const failed = new Promise<never>((_, reject) => out.once('error', reject))
  failed.catch(() => undefined)
  const central: Buffer[] = []
  const gone: string[] = []
  let offset = 0
  let bytes = 0
  const put = async (data: Buffer): Promise<void> => {
    await Promise.race([write(out, data), failed])
    offset += data.length
  }
  try {
    for (const entry of entries) {
      signal?.throwIfAborted()
      // Opened before its header is written: a file that is gone leaves nothing in the archive.
      const file = await openUnlessGone(entry.path)
      if (file === null) {
        gone.push(entry.name)
        continue
      }
      try {
        const name = Buffer.from(entry.name, 'utf8')
        const { time, date } = dosTime(entry.mtime)
        const headerOffset = offset
        const stored = entry.store === true
        // A stored file's checksum is read first, so its header is complete and every reader can follow
        // it; a compressed one has its checksum and sizes written behind it.
        let storedCrc = 0
        let storedSize = 0
        if (stored) {
          for await (const chunk of read(file)) {
            storedCrc = zlib.crc32(chunk as Buffer, storedCrc)
            storedSize += (chunk as Buffer).length
          }
        }
        // Whether the file's own header is in the long form. A stored file's size is known; one that
        // is compressed is taken for long with a margin (see `LONG_MARGIN`).
        const longFile = stored
          ? long(storedSize)
          : long((entry.size ?? (await file.stat()).size) + LONG_MARGIN)
        const flags = stored ? 0x0800 : FLAGS
        // In the long form the sizes stand in the extra field: a stored file's in full, and nothing
        // yet for one whose sizes follow its data, which are then eight bytes each there too.
        const localExtra = longFile ? longField(stored ? [storedSize, storedSize] : [0, 0]) : null
        const local = Buffer.alloc(30)
        local.writeUInt32LE(LOCAL_SIGNATURE, 0)
        local.writeUInt16LE(longFile ? LONG_VERSION : VERSION, 4) // version needed
        local.writeUInt16LE(flags, 6)
        local.writeUInt16LE(stored ? STORED : DEFLATED, 8)
        local.writeUInt16LE(time, 10)
        local.writeUInt16LE(date, 12)
        if (stored) local.writeUInt32LE(storedCrc, 14)
        if (longFile) {
          local.writeUInt32LE(MAX_32, 18)
          local.writeUInt32LE(MAX_32, 22)
        } else if (stored) {
          local.writeUInt32LE(storedSize, 18)
          local.writeUInt32LE(storedSize, 22)
        } // otherwise the checksum and sizes (offsets 14 to 25) follow the data
        local.writeUInt16LE(name.length, 26)
        local.writeUInt16LE(localExtra?.length ?? 0, 28)
        await put(Buffer.concat([local, name, ...(localExtra ? [localExtra] : [])]))

        let crc = 0
        let size = 0
        let packed = 0
        const measure = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            crc = zlib.crc32(chunk, crc)
            size += chunk.length
            done(null, chunk)
          },
        })
        const count = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            packed += chunk.length
            done(null, chunk)
          },
        })
        // The compressed data goes to the archive in pieces, written through `put` so the offset is right.
        const sink = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            put(Buffer.from(chunk)).then(
              () => done(),
              (cause) => done(cause as Error),
            )
          },
        })
        if (stored) {
          await pipeline(read(file), measure, count, sink, { signal })
          // The file changed while it was being read: the header's checksum no longer fits.
          if (size !== storedSize || crc >>> 0 !== storedCrc >>> 0)
            throw new Error(`${entry.name} changed while it was being backed up`)
        } else {
          await pipeline(read(file), measure, zlib.createDeflateRaw({ level: 6 }), count, sink, {
            signal,
          })
          if (longFile) {
            const descriptor = Buffer.alloc(8)
            descriptor.writeUInt32LE(DESCRIPTOR_SIGNATURE, 0)
            descriptor.writeUInt32LE(crc, 4)
            await put(Buffer.concat([descriptor, eight(packed), eight(size)]))
          } else {
            // It grew past the margin while it was read: its header says the short form.
            if (size >= MAX_32 || packed >= MAX_32)
              throw new Error(`${entry.name} changed while it was being backed up`)
            const descriptor = Buffer.alloc(16)
            descriptor.writeUInt32LE(DESCRIPTOR_SIGNATURE, 0)
            descriptor.writeUInt32LE(crc, 4)
            descriptor.writeUInt32LE(packed, 8)
            descriptor.writeUInt32LE(size, 12)
            await put(descriptor)
          }
        }
        bytes += size

        // The directory's record: what does not fit its four bytes is all ones there, and stands in
        // full in the extra field, in this order.
        const extra = longField([
          ...(long(size) ? [size] : []),
          ...(long(packed) ? [packed] : []),
          ...(long(headerOffset) ? [headerOffset] : []),
        ])
        const version = longFile || extra.length > 0 ? LONG_VERSION : VERSION
        const entryRecord = Buffer.alloc(46)
        entryRecord.writeUInt32LE(CENTRAL_SIGNATURE, 0)
        entryRecord.writeUInt16LE(version, 4) // made by
        entryRecord.writeUInt16LE(version, 6) // version needed
        entryRecord.writeUInt16LE(flags, 8)
        entryRecord.writeUInt16LE(stored ? STORED : DEFLATED, 10)
        entryRecord.writeUInt16LE(time, 12)
        entryRecord.writeUInt16LE(date, 14)
        entryRecord.writeUInt32LE(crc, 16)
        entryRecord.writeUInt32LE(long(packed) ? MAX_32 : packed, 20)
        entryRecord.writeUInt32LE(long(size) ? MAX_32 : size, 24)
        entryRecord.writeUInt16LE(name.length, 28)
        entryRecord.writeUInt16LE(extra.length, 30)
        entryRecord.writeUInt32LE(long(headerOffset) ? MAX_32 : headerOffset, 42)
        central.push(Buffer.concat([entryRecord, name, extra]))
      } finally {
        await file.close()
      }
    }
    const directoryOffset = offset
    const directory = Buffer.concat(central)
    await put(directory)
    const count = central.length
    // The end of the archive in the long form, before the one every reader looks for, which then
    // says "all ones" where a value does not fit and so points at it.
    if (count >= max16 || long(directory.length) || long(directoryOffset)) {
      const longEndOffset = offset
      const longEnd = Buffer.alloc(24)
      longEnd.writeUInt32LE(LONG_END_SIGNATURE, 0)
      longEnd.writeBigUInt64LE(44n, 4) // the length of the rest of this record
      longEnd.writeUInt16LE(LONG_VERSION, 12) // made by
      longEnd.writeUInt16LE(LONG_VERSION, 14) // version needed
      // the numbers of this disk and of the directory's (8 bytes): zero
      const locator = Buffer.alloc(20)
      locator.writeUInt32LE(LONG_END_LOCATOR_SIGNATURE, 0)
      locator.writeBigUInt64LE(BigInt(longEndOffset), 8)
      locator.writeUInt32LE(1, 16) // disks in all
      await put(
        Buffer.concat([
          longEnd,
          eight(count),
          eight(count),
          eight(directory.length),
          eight(directoryOffset),
          locator,
        ]),
      )
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(END_SIGNATURE, 0)
    end.writeUInt16LE(count >= max16 ? MAX_16 : count, 8)
    end.writeUInt16LE(count >= max16 ? MAX_16 : count, 10)
    end.writeUInt32LE(long(directory.length) ? MAX_32 : directory.length, 12)
    end.writeUInt32LE(long(directoryOffset) ? MAX_32 : directoryOffset, 16)
    await put(end)
    out.end()
    await Promise.race([once(out, 'finish'), failed])
    return { files: central.length, bytes, gone }
  } catch (cause) {
    // Closed before the caller removes the file: a stream that is still opening would make it again.
    const closed = out.closed ? Promise.resolve() : once(out, 'close')
    out.destroy()
    await closed.catch(() => undefined)
    throw cause
  }
}
