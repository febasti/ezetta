// Runs before a package is signed (`afterPack` in electron-builder.yml) and empties the parts of
// Electron's `resources.pak` that the app never asks for: a set of sounds (5 MB) and Chromium's
// developer tools (4 MB). Both are packed already, so they count in full in every download.
//
// The parts are found by what they hold, since their numbers change from one version of Electron to
// the next. A part keeps its number and holds nothing, so all others are found as before. Where a
// part is not found the file is left as it is and the build says so; `trim-electron.test.mjs` fails
// first, on the Electron that is installed.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

const HEAD = 12
const ENTRY = 6
const ALIAS = 4

/** The resources of a pak file (version 5): its numbers in order, each with what it holds. */
export function readPak(file) {
  if (file.readUInt32LE(0) !== 5)
    throw new Error('resources.pak has a form this script does not know')
  const count = file.readUInt16LE(8)
  const aliases = file.readUInt16LE(10)
  const at = (index) => file.readUInt32LE(HEAD + index * ENTRY + 2)
  const entries = Array.from({ length: count }, (_, index) => ({
    id: file.readUInt16LE(HEAD + index * ENTRY),
    data: file.subarray(at(index), at(index + 1)),
  }))
  const table = HEAD + (count + 1) * ENTRY
  return {
    encoding: file.readUInt32LE(4),
    entries,
    /** Numbers that stand for the same resource as another, by its place in the list */
    aliases: file.subarray(table, table + aliases * ALIAS),
  }
}

export function writePak({ encoding, entries, aliases }) {
  const head = Buffer.alloc(HEAD + (entries.length + 1) * ENTRY)
  head.writeUInt32LE(5, 0)
  head.writeUInt32LE(encoding, 4)
  head.writeUInt16LE(entries.length, 8)
  head.writeUInt16LE(aliases.length / ALIAS, 10)
  let offset = head.length + aliases.length
  entries.forEach(({ id, data }, index) => {
    head.writeUInt16LE(id, HEAD + index * ENTRY)
    head.writeUInt32LE(offset, HEAD + index * ENTRY + 2)
    offset += data.length
  })
  head.writeUInt32LE(offset, HEAD + entries.length * ENTRY + 2)
  return Buffer.concat([head, aliases, ...entries.map((entry) => entry.data)])
}

/** The entries whose numbers follow each other without a gap: one part of Chromium each. */
function groups(entries) {
  const found = []
  for (const entry of entries) {
    const last = found.at(-1)
    if (last && entry.id === last.at(-1).id + 1) last.push(entry)
    else found.push([entry])
  }
  return found
}

const isSound = ({ data }) => data.subarray(0, 4).toString('latin1') === 'fLaC'

/** The text of a resource packed with Brotli: two bytes that say so, six with its length, the rest. */
function unpacked({ data }) {
  if (data.length < 8 || data[0] !== 0x1e || data[1] !== 0x9b) return ''
  try {
    return brotliDecompressSync(data.subarray(8)).toString('utf8')
  } catch {
    return ''
  }
}

/** The group that begins with the description of the protocol the developer tools speak. */
const isDeveloperTools = (group) =>
  group.length > 100 && /^\s*\{\s*"version"[^]{0,200}"domains"/.test(unpacked(group[0]))

/** More than one, and nothing else: a single sound among other files belongs to the page's engine. */
const isSounds = (group) => group.length > 1 && group.every(isSound)

/** The file without those parts, and how many bytes each of them had (0: not found). */
export function trimPak(file) {
  const pak = readPak(file)
  const all = groups(pak.entries)
  const cut = { sounds: 0, developerTools: 0 }
  const empty = new Set()
  for (const group of all) {
    const part = isSounds(group) ? 'sounds' : isDeveloperTools(group) ? 'developerTools' : undefined
    if (!part) continue
    for (const entry of group) {
      cut[part] += entry.data.length
      empty.add(entry)
    }
  }
  const entries = pak.entries.map((entry) =>
    empty.has(entry) ? { id: entry.id, data: Buffer.alloc(0) } : entry,
  )
  return { file: writePak({ ...pak, entries }), cut }
}

/** Where the file lies in an unpacked Electron or a packaged app. */
export function pakIn(folder, app = 'Electron') {
  const mac = join(
    folder,
    `${app}.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/resources.pak`,
  )
  return existsSync(mac) ? mac : join(folder, 'resources.pak')
}

export default function trimElectron({ appOutDir, packager }) {
  const path = pakIn(appOutDir, packager.appInfo.productFilename)
  const { file, cut } = trimPak(readFileSync(path))
  for (const [part, size] of Object.entries(cut)) {
    if (size === 0) console.warn(`  ! resources.pak: ${part} not found, nothing taken out`)
  }
  writeFileSync(`${path}.new`, file)
  renameSync(`${path}.new`, path)
  console.log(
    `  • resources.pak is ${Math.round((cut.sounds + cut.developerTools) / 1e5) / 10} MB smaller`,
  )
}
