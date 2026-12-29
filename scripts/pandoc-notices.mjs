// Writes licenses/Pandoc.txt: the licenses of the libraries built into Pandoc's WebAssembly module,
// which the app ships (`npm run notices:pandoc`; `scripts/notices.mjs` takes the file in).
//
// The module names each Haskell package it was made from, with its version. What each is under, and
// its license text, are read from Hackage, where the packages are published. The libraries in C
// leave no such name, so they stand below by hand. The file names the version and the checksum of
// the module's archive (the pins in scripts/fetch-dev-data.sh), so a new Pandoc is not forgotten.
//
// It needs the module (`npm run fetch:dev-data`) and the network.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
export const PANDOC_NOTICES = join(root, 'licenses', 'Pandoc.txt')
const THIN = '-'.repeat(78)

/** The first line of the file: which Pandoc it is of. */
export function pandocMark() {
  const script = readFileSync(join(root, 'scripts', 'fetch-dev-data.sh'), 'utf8')
  const pin = (name) => {
    const value = new RegExp(`^${name}=(\\S+)$`, 'm').exec(script)?.[1]
    if (!value) throw new Error(`scripts/fetch-dev-data.sh names no ${name}`)
    return value
  }
  return `Made by scripts/pandoc-notices.mjs of Pandoc ${pin('PANDOC_VERSION')}, whose archive has the SHA-256 ${pin('PANDOC_SHA256')}`
}

/**
 * The packages named in the module: a name, a version, and the mark of the build. Without the mark
 * the names of licenses and standards would count too; what is left of these is named here.
 */
const NO_PACKAGE = new Set(['CVE', 'D5CDD505-2E9C-101B', 'C5EF2332-01BF-834F'])
function packagesIn(module) {
  const text = readFileSync(module, 'latin1')
  const found = new Map()
  const names =
    /(?<![A-Za-z0-9.-])((?:[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*-)+)(\d+(?:\.\d+)*)-(?:inplace|[0-9a-f]{4,})/g
  for (const [, name, version] of text.matchAll(names))
    if (!NO_PACKAGE.has(name.slice(0, -1))) found.set(name.slice(0, -1), version)
  if (!found.has('pandoc') || !found.has('base'))
    throw new Error(`${module} does not name its packages as before`)
  return [...found].sort(([a], [b]) => a.localeCompare(b, 'en'))
}

async function fetchText(url) {
  const answer = await fetch(url)
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`)
  return (await answer.text()).replace(/\r\n/g, '\n').trim()
}

const HACKAGE = 'https://hackage.haskell.org/package'

/** A field of a package's description, whose value can go on in the indented lines below it. */
function field(description, name) {
  const value = new RegExp(`^${name}:[ \\t]*(.*(?:\\n[ \\t]+.*)*)`, 'im').exec(description)?.[1]
  return value
    ?.split(/[\s,]+/)
    .filter(Boolean)
    .join(' ')
}

/** Its license as it is said today: the older names of Hackage in those of SPDX. */
const SPDX = { BSD3: 'BSD-3-Clause', BSD2: 'BSD-2-Clause' }
/** texmath says "GPL-2" on Hackage and "any later version" in each of its files. */
const CORRECTIONS = { texmath: 'GPL-2.0-or-later' }

async function haskellPackage([name, version]) {
  const at = `${HACKAGE}/${name}-${version}`
  const description = await fetchText(`${at}/${name}.cabal`)
  const said = field(description, 'license')
  if (!said) throw new Error(`${name} ${version} does not say its license`)
  const license = CORRECTIONS[name] ?? SPDX[said] ?? said
  const label = `${name} ${version} (${license})`
  // The text of the GPL is in the module's own folder and in the app's license: only named here.
  if (license === 'GPL-2.0-or-later') return { label, text: null }
  const files = (field(description, 'license-files?') ?? 'LICENSE').split(' ')
  const texts = await Promise.all(files.map((file) => fetchText(`${at}/src/${file}`)))
  return { label, text: texts.join(`\n\n${THIN}\n\n`) }
}

const WASI = 'https://raw.githubusercontent.com/WebAssembly/wasi-libc/wasi-sdk-29'
/** The libraries in C, with the files their license texts are in. */
const IN_C = [
  {
    label: 'LPeg 1.1.0 (MIT)',
    files: [`${HACKAGE}/lpeg-1.1.0.1/src/LICENSE`],
  },
  {
    label: 'zlib (Zlib)',
    files: ['https://raw.githubusercontent.com/madler/zlib/v1.3.1/LICENSE'],
  },
  {
    label: 'simdutf, in the package text (MIT OR Apache-2.0; used here under the MIT License)',
    files: [`${HACKAGE}/text-2.1.4/src/simdutf/LICENSE-MIT`],
  },
  {
    label:
      'wasi-libc (Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT; used here under the MIT License), with parts of others',
    files: [
      `${WASI}/LICENSE`,
      `${WASI}/LICENSE-MIT`,
      `${WASI}/libc-top-half/musl/COPYRIGHT`,
      `${WASI}/libc-bottom-half/cloudlibc/LICENSE`,
      `${WASI}/fts/musl-fts/COPYING`,
    ],
  },
  {
    label: 'The runtime libraries of LLVM (Apache-2.0 WITH LLVM-exception)',
    files: [`${WASI}/LICENSE-APACHE-LLVM`],
  },
]

export async function pandocLibraries() {
  const packages = packagesIn(join(root, '.dev', 'pandoc', 'pandoc.wasm'))
  const entries = []
  // A few at a time: Hackage is a service of volunteers.
  for (let at = 0; at < packages.length; at += 6)
    entries.push(...(await Promise.all(packages.slice(at, at + 6).map(haskellPackage))))
  for (const { label, files } of IN_C)
    entries.push({ label, text: (await Promise.all(files.map(fetchText))).join(`\n\n${THIN}\n\n`) })
  const groups = Map.groupBy(
    entries.filter((entry) => entry.text !== null),
    (entry) => entry.text,
  )
  const named = entries.filter((entry) => entry.text === null)
  const blocks = [
    `${named.map((entry) => entry.label).join('\n')}\n\nThe GNU General Public License, version 2, is in resources/pandoc/COPYING.md.`,
    `GMP (LGPL-3.0-or-later OR GPL-2.0-or-later; used here under the latter)\n\nThe GNU MP Library, Copyright (C) 1991-2023 Free Software Foundation, Inc. The license is the one\nabove. https://gmplib.org`,
    ...[...groups].map(
      ([text, members]) => `${members.map((entry) => entry.label).join('\n')}\n\n${text}`,
    ),
  ]
  writeFileSync(PANDOC_NOTICES, `${pandocMark()}\n\n${blocks.join(`\n\n${THIN}\n\n`)}\n`)
  return packages.length
}

if (process.argv[1] === import.meta.filename) {
  const count = await pandocLibraries()
  console.log(`Wrote ${PANDOC_NOTICES} (${count} packages).`)
}
