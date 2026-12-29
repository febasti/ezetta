// Writes THIRD-PARTY-NOTICES.txt: the licenses of everything Ezetta ships that is not its own code.
//
//   1. The programs and data the package carries besides the app (Typst, Pandoc, the checker with
//      LanguageTool's rules and dictionaries, the thesaurus files, Marginalia, Electron), described
//      below by hand.
//   2. The libraries and fonts bundled into the app's code (out/), found by reading the source:
//      a package counts when the app's code imports it, with everything it depends on. Each
//      one's license text comes from its own folder in node_modules.
//   3. The libraries built into the checker, which is written in Rust. `--proof` writes them to
//      native/proof/THIRD-PARTY-NOTICES.txt (that needs Rust, and its packages fetched); the file
//      names the Cargo.lock it was made from, so an update of a library is not forgotten.
//   4. The libraries built into Pandoc. scripts/pandoc-notices.mjs writes them to
//      licenses/Pandoc.txt (that needs the module and the network); the file names the Pandoc it is of.
//
// The file is committed so that it can be read in a checkout and is shown by the About tab in
// development; the package ships it as well. `node scripts/notices.mjs` writes it, and
// `--check` (run by `npm run check`) fails when it is out of date, for example after a dependency
// was added or updated.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PANDOC_NOTICES, pandocMark } from './pandoc-notices.mjs'

const root = resolve(import.meta.dirname, '..')
const OUTPUT = join(root, 'THIRD-PARTY-NOTICES.txt')
const PROOF = join(root, 'native', 'proof')
const PROOF_OUTPUT = join(PROOF, 'THIRD-PARTY-NOTICES.txt')
const read = (path) => readFileSync(join(root, path), 'utf8')

/** Declared packages that are build tools, shipped separately, or covered by hand below. */
const NOT_BUNDLED = new Set(['electron'])
/**
 * Parts a library can use and that are not there in the app: pdfjs-dist draws pages with the
 * canvas, and the app only reads their text (and the package holds no node_modules).
 */
const NOT_SHIPPED = /^@napi-rs\/canvas/
/** Where the app's own code lives; tests and the component gallery are not part of the package. */
const SOURCE = 'src'
const SKIPPED = /\/(testing|gallery)\/|(\.test\.ts|\.spec\.ts|gallery\.html|\.d\.ts)$/

function* sourceFiles(dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (/\.(ts|svelte|css|html)$/.test(entry.name) && !SKIPPED.test(path)) yield path
  }
}

const manifest = JSON.parse(read('package.json'))
const declared = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
const code = [...sourceFiles(SOURCE)].map(read).join('\n')

/** Whether the app's code names the package in an import, a CSS import or a dynamic import. */
const imported = (name) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`['"]${escaped}(['"/])`).test(code)
}

const packageDir = (name) => join(root, 'node_modules', name)
const packageJson = (name) =>
  JSON.parse(readFileSync(join(packageDir(name), 'package.json'), 'utf8'))

/** The packages the code imports, and everything they need to run. */
function bundled() {
  const found = new Set()
  const visit = (name) => {
    if (found.has(name) || NOT_SHIPPED.test(name) || !existsSync(packageDir(name))) return
    found.add(name)
    const info = packageJson(name)
    for (const dependency of Object.keys({
      ...info.dependencies,
      ...info.optionalDependencies,
    })) {
      visit(dependency)
    }
  }
  for (const name of declared) if (!NOT_BUNDLED.has(name) && imported(name)) visit(name)
  return [...found].sort()
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i

/**
 * Where a package's own description is wrong or its license text has another name. citeproc-js
 * says "AGPL-1.0" in its package.json, but its license is the AGPL in version 3 or later (or the
 * CPAL); the app uses it under the AGPL, whose text the package has in a file of that name.
 */
const CORRECTIONS = {
  citeproc: {
    spdx: 'CPAL-1.0 OR AGPL-3.0-or-later; used here under the AGPL',
    files: ['AGPLv3'],
  },
  // Their packages leave out the license text of the repository they are from.
  'onnxruntime-web': { text: 'licenses/ONNX-Runtime-MIT.txt' },
  'onnxruntime-common': { text: 'licenses/ONNX-Runtime-MIT.txt' },
}

function licenseOf(name) {
  const info = packageJson(name)
  const correction = CORRECTIONS[name]
  const spdx =
    correction?.spdx ??
    (typeof info.license === 'string' ? info.license : (info.license?.type ?? 'see the package'))
  const texts = readdirSync(packageDir(name))
    .filter((file) => LICENSE_FILE.test(file) || correction?.files?.includes(file))
    .sort(
      (a, b) => Number(LICENSE_FILE.test(b)) - Number(LICENSE_FILE.test(a)) || a.localeCompare(b),
    )
    .map((file) =>
      readFileSync(join(packageDir(name), file), 'utf8')
        .replace(/\r\n/g, '\n')
        .trim(),
    )
  if (correction?.text) texts.push(read(correction.text).trim())
  const author = typeof info.author === 'string' ? info.author : (info.author?.name ?? '')
  return { name, version: info.version, spdx, author, texts }
}

const RULE = '='.repeat(78)
const THIN = '-'.repeat(78)

function section(title) {
  return `${RULE}\n${title}\n${RULE}\n`
}

const HEADER = `Third-party notices for Ezetta

Copyright (C) 2026 Felix Schorn

Ezetta is free software, released under the GNU General Public License, version 3 or (at your
option) any later version. The license text is in the file LICENSE.
Source code: https://github.com/febasti/ezetta

Ezetta ships with other software and data, each under its own license. This file names them, says
where their source code and license texts are, and reproduces the licenses of the libraries and
fonts that are built into the app. It is generated by scripts/notices.mjs.
`

const PROGRAMS = `${section('1. Programs and data shipped with the app')}
Typst 0.15.1 (the typesetting compiler; resources/typst/typst)
  Apache License 2.0, reproduced in full at the end of this file.
  Source code: https://github.com/typst/typst
  Typst is run as a separate program. It carries its own libraries, which have their own licenses
  (listed in the repository above), and the fonts Libertinus Serif and New Computer Modern (SIL
  Open Font License 1.1) and DejaVu Sans Mono (Bitstream Vera license / public domain additions).

Pandoc 3.15 (converts texts between formats; resources/pandoc/pandoc.wasm)
  Copyright (C) 2006-2024 John MacFarlane and others. GNU General Public License, version 2 or
  later. resources/pandoc/COPYRIGHT names its parts with other authors or licenses, and
  resources/pandoc/COPYING.md has the license text.
  Source code: https://github.com/jgm/pandoc/tree/3.15
  The module is the one Pandoc publishes, unchanged. It is made from that source with the folder
  wasm and its patches, and from the packages on https://hackage.haskell.org that section 4 names
  with their versions and licenses. Pandoc is run as a program of its own.
  It holds the syntax definitions of KDE's KSyntaxHighlighting, each under the license its file
  names, most of them the GNU Lesser General Public License 2 or later or the MIT License, some the
  GNU General Public License. https://invent.kde.org/frameworks/syntax-highlighting
  It holds the language files of the Citation Style Language and the style of the Chicago Manual of
  Style: Creative Commons Attribution-ShareAlike 3.0,
  https://creativecommons.org/licenses/by-sa/3.0/

ezetta-proof (spelling, grammar and the forms of words; resources/proof)
  A program of the app's own, run separately, with the source code in native/proof of the
  repository named above. Its engine is nlprule, changed for Ezetta:
  Copyright (c) 2021 Benjamin Minixhofer and the contributors of its fork by Tear4Pixelation.
  (MIT OR Apache-2.0) AND LGPL-2.1-or-later.
  https://github.com/bminixhofer/nlprule and https://github.com/Tear4Pixelation/nlprule
  The way it takes German compounds apart follows jWordSplitter by Daniel Naber and others, Apache
  License 2.0. https://github.com/danielnaber/jwordsplitter
  The libraries built into it are in section 3.

LanguageTool 6.6, the rules and dictionaries of the checker (resources/proof/data)
  Copyright (C) 2005-2025 the LanguageTool community and Daniel Naber. GNU Lesser General Public
  License 2.1 or later. The rules, messages and words for German, English, French, Spanish,
  Italian, Dutch and Polish, in the form ezetta-proof reads; the scripts that make it are in
  native/proof/build.
  https://github.com/languagetool-org/languagetool and https://languagetool.org
  They include the German spelling dictionary igerman98 with the words of frami (GNU General Public
  License, version 2 or 3; used here under version 3), the German forms and tags of german-pos-dict
  (Creative Commons Attribution-ShareAlike 4.0), the English word lists of Kevin Atkinson and Alan
  Beale, the French forms and spelling dictionary of Dicollecte by Olivier R. (Mozilla Public
  License 2.0) in the version of french-pos-dict (Creative Commons Attribution-ShareAlike 4.0), the
  Spanish forms and spelling dictionary of spanish-pos-dict by Jaume Ortolà (GNU Lesser General
  Public License 2.1), the Italian forms and tags of Morph-it! by Marco Baroni and Eros Zanchetta
  (GNU Lesser General Public License), the Italian spelling dictionary of Andrea Pescetti and others
  (GNU General Public License, version 3), the Dutch forms and spelling dictionary of dutch-pos-dict
  by Ruud Baars, TaalTik (Creative Commons Attribution 3.0, and GNU Lesser General Public License 2.1
  or later), the Polish forms of Morfologik by Marcin Miłkowski (BSD 2-Clause), the Polish spelling
  dictionary of Marek Futrega (GNU Lesser General Public License), the words of jWordSplitter (Apache
  License 2.0), and the word frequencies of wordfreq (Apache License 2.0 and Creative Commons
  Attribution-ShareAlike 4.0).
  resources/proof/data/licenses/ says for each who made it and has the license texts.

OpenThesaurus, the German thesaurus (resources/thesaurus/th_de_DE_v2.dat.br)
  Copyright (C) 2003-2017 Daniel Naber. GNU Lesser General Public License 2.1 or later, or
  Creative Commons Attribution-ShareAlike 4.0 (see resources/thesaurus/README_thesaurus_de.txt).
  https://www.openthesaurus.de
  The file is the snapshot in the dictionaries of LibreOffice:
  https://github.com/LibreOffice/dictionaries
  Compressed with Brotli, unchanged otherwise: the program brotli gives the text file (brotli -d).

WordNet 2.1, the English thesaurus (resources/thesaurus/th_en_US_v2.dat.br)
  Copyright 2005 Princeton University. All rights reserved. The WordNet license is in
  resources/thesaurus/WordNet_license.txt and must stay with every copy.
  https://wordnet.princeton.edu
  Compressed with Brotli, unchanged otherwise: the program brotli gives the text file (brotli -d).

Libertinus Math 7.051, the math font of the templates (resources/templates/fonts/)
  Copyright 2012-2024 The Libertinus Project Authors. SIL Open Font License 1.1, unchanged; the
  text is in resources/templates/fonts/Libertinus-OFL.txt.
  https://github.com/alerque/libertinus

ET Book 001.001, a typeface of the templates (resources/templates/fonts/)
  The typeface of Edward Tufte's books, in the OpenType files of its repository, unchanged.
  Copyright (c) 2015 Dmitry Krasny, Bonnie Scranton, Edward Tufte. MIT License; the text is in
  resources/templates/fonts/ETBook-MIT.txt.
  https://github.com/edwardtufte/et-book

The typefaces of the templates (resources/templates/fonts/)
  The font files as their authors publish them through Google Fonts, unchanged but for their file
  names. Each is under the SIL Open Font License 1.1, whose text with the font's copyright notice
  is the file named with it, in the same folder.

  Alegreya 2.009
  Copyright 2011 The Alegreya Project Authors. Alegreya-OFL.txt
  https://github.com/huertatipografica/Alegreya

  Almendra 1.004
  Copyright 2011-2012 Ana Sanfelippo, with Reserved Font Name 'Almendra'. Almendra-OFL.txt
  https://github.com/google/fonts/tree/main/ofl/almendra

  Andada Pro 3.003
  Copyright 2011 The Andada Pro Project Authors. AndadaPro-OFL.txt
  https://github.com/huertatipografica/Andada

  Anton 2.116
  Copyright 2020 The Anton Project Authors. Anton-OFL.txt
  https://github.com/googlefonts/AntonFont

  Atkinson Hyperlegible Next 2.001
  Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors. AtkinsonHyperlegibleNext-OFL.txt
  https://github.com/googlefonts/atkinson-hyperlegible-next


  Baskervville 1.100
  Copyright 2018 The Baskervville Project Authors. Baskervville-OFL.txt
  https://github.com/anrt-type/ANRT-Baskervville

  Bodoni Moda 2.005
  Copyright 2020 The Bodoni Moda Project Authors. BodoniModa-OFL.txt
  https://github.com/indestructible-type/Bodoni

  Cardo 1.0451
  Copyright 2002-2011 David J. Perry. Cardo-OFL.txt
  https://github.com/google/fonts/tree/main/ofl/cardo


  Cormorant Garamond 4.001
  Copyright 2015 the Cormorant Project Authors. CormorantGaramond-OFL.txt
  https://github.com/CatharsisFonts/Cormorant

  Courier Prime 3.018
  Copyright 2015 The Courier Prime Project Authors. CourierPrime-OFL.txt
  https://github.com/quoteunquoteapps/CourierPrime

  Crimson Pro 1.003
  Copyright 2018 The Crimson Pro Project Authors. CrimsonPro-OFL.txt
  https://github.com/Fonthausen/CrimsonPro


  EB Garamond 1.003
  Copyright 2017 The EB Garamond Project Authors. EBGaramond-OFL.txt
  https://github.com/octaviopardo/EBGaramond12


  Fraunces 1.000
  Copyright 2018 The Fraunces Project Authors. Fraunces-OFL.txt
  https://github.com/undercasetype/Fraunces

  IBM Plex Mono 2.3
  Copyright 2017 IBM Corp., with Reserved Font Name "Plex". IBMPlexMono-OFL.txt
  https://github.com/IBM/plex

  IBM Plex Sans 3.201
  Copyright 2017 IBM Corp., with Reserved Font Name "Plex". IBMPlexSans-OFL.txt
  https://github.com/IBM/plex

  Inter 4.001
  Copyright 2020 The Inter Project Authors. Inter-OFL.txt
  https://github.com/rsms/inter

  JetBrains Mono 2.211
  Copyright 2020 The JetBrains Mono Project Authors. JetBrainsMono-OFL.txt
  https://github.com/JetBrains/JetBrainsMono

  Jost 3.710
  Copyright 2020 The Jost Project Authors. Jost-OFL.txt
  https://github.com/indestructible-type/Jost

  League Spartan 2.002
  Copyright 2020 The League Spartan Project Authors. LeagueSpartan-OFL.txt
  https://github.com/theleagueof/league-spartan



  Old Standard TT 3.000
  Copyright 2011 The Old Standard Project Authors. OldStandardTT-OFL.txt
  https://github.com/akryukov/oldstand


  Playfair Display 1.203
  Copyright 2017 The Playfair Display Project Authors, with Reserved Font Name
  "Playfair Display". PlayfairDisplay-OFL.txt
  https://github.com/clauseggers/Playfair-Display

  Poiret One 1.101
  Copyright 2011 The Poiret One Project Authors. PoiretOne-OFL.txt
  https://github.com/alexeiva/poiretone

  Source Serif 4 4.004
  Copyright 2014 The Source Serif 4 Project Authors. SourceSerif4-OFL.txt
  https://github.com/adobe-fonts/source-serif





  Work Sans 2.012
  Copyright 2019 The Work Sans Project Authors. WorkSans-OFL.txt
  https://github.com/weiweihuanghuang/Work-Sans

Marginalia 0.3.1, margin notes for Typst (resources/templates/marginalia.typ)
  By nleanba. Unlicense (public domain), unchanged; the text is in
  resources/templates/marginalia.UNLICENSE.
  https://typst.app/universe/package/marginalia

Chicago Manual of Style, notes and bibliography, a citation style
(resources/templates/chicago-notes-in-footnote.csl)
  By Andrew Dunning and the contributors of the Citation Style Language styles. Changed for
  citations inside a footnote, as the file says at its top. Creative Commons Attribution-ShareAlike
  3.0, https://creativecommons.org/licenses/by-sa/3.0/
  https://github.com/citation-style-language/styles

Citation styles and language files of the Citation Style Language (resources/templates/csl/)
  The styles apa, chicago-author-date, chicago-notes-bibliography, harvard-cite-them-right, ieee,
  modern-language-association, nature, nlm-citation-sequence and universitat-freiburg-geschichte,
  and the language files for German and English, unchanged. By the contributors of the Citation
  Style Language project, each named in its file. Creative Commons Attribution-ShareAlike 3.0,
  https://creativecommons.org/licenses/by-sa/3.0/
  https://github.com/citation-style-language/styles
  https://github.com/citation-style-language/locales

Electron and Chromium (the app's shell)
  Electron is MIT licensed. Chromium and the components it includes carry their own licenses.
  The files LICENSE.electron.txt and LICENSES.chromium.html that come with the app name them all.
  https://www.electronjs.org
`

function libraries() {
  const entries = bundled().map(licenseOf)
  // Packages whose license text is the same word for word are listed together.
  const groups = new Map()
  const noText = []
  for (const entry of entries) {
    if (entry.texts.length === 0) {
      noText.push(entry)
      continue
    }
    const text = entry.texts.join(`\n\n${THIN}\n\n`)
    const key = createHash('sha256').update(text).digest('hex')
    if (!groups.has(key)) groups.set(key, { text, members: [] })
    groups.get(key).members.push(entry)
  }
  const label = (entry) => `${entry.name} ${entry.version} (${entry.spdx})`
  const blocks = [...groups.values()]
    .sort((a, b) => label(a.members[0]).localeCompare(label(b.members[0])))
    .map(({ text, members }) => `${members.map(label).join('\n')}\n\n${text}`)
  const withoutText = noText.length
    ? `\nPackages without a license file of their own (the license is named in their package.json):\n${noText
        .map(
          (entry) =>
            `  ${entry.name} ${entry.version} (${entry.spdx})${entry.author ? `, ${entry.author}` : ''}`,
        )
        .join('\n')}\n`
    : ''
  return (
    `${section('2. Libraries and fonts built into the app')}
The app's code is bundled from the packages below, with the packages they depend on. The fonts
(Libertinus Serif, Libertinus Sans, IBM Plex Mono, Inter) are under the SIL Open Font License 1.1.
Source code and further notices of each package are on https://www.npmjs.com/package/<name>.

` +
    blocks.join(`\n\n${THIN}\n\n`) +
    `\n${withoutText}`
  )
}

/** What a library of the checker is under: the shorter text where it leaves the choice. */
function crateLicense(folder) {
  const files = readdirSync(folder)
  const pick = (pattern) =>
    files.filter((file) => pattern.test(file)).map((file) => join(folder, file))
  const nested = existsSync(join(folder, 'LICENSES', 'MIT.txt'))
    ? [join(folder, 'LICENSES', 'MIT.txt')]
    : []
  const mit = [...pick(/^licen[cs]e[-_]mit/i), ...nested]
  const texts = mit.length > 0 ? mit : pick(/^(licen[cs]e|copying)(\.|$)/i)
  // Oniguruma, the C library in onig_sys.
  const inside = join(folder, 'oniguruma', 'COPYING')
  const all = [
    ...texts,
    ...pick(/^licen[cs]e[-_]unicode/i),
    ...(existsSync(inside) ? [inside] : []),
  ]
  if (texts.length === 0) throw new Error(`No license text in ${folder}`)
  return all.map((path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim())
}

const lockHash = () =>
  createHash('sha256')
    .update(readFileSync(join(PROOF, 'Cargo.lock'), 'utf8').replace(/\r\n/g, '\n'))
    .digest('hex')

/** The libraries built into the checker on any system; those that only help to build it are not. */
function proofLibraries() {
  const cargo = (...args) =>
    execFileSync('cargo', args, { cwd: PROOF, encoding: 'utf8', maxBuffer: 1e8 })
  const used = new Set(
    cargo(
      ...['tree', '-p', 'ezetta-proof', '-e', 'normal,no-proc-macro', '--target', 'all'],
      ...['--prefix', 'none', '--locked', '-f', '{p}'],
    )
      .split('\n')
      .map((line) => line.split(' ').slice(0, 2).join(' ')),
  )
  const entries = JSON.parse(cargo('metadata', '--format-version', '1', '--locked'))
    .packages.filter((info) => info.source !== null && used.has(`${info.name} v${info.version}`))
    .map((info) => ({
      label: `${info.name} ${info.version} (${info.license})`,
      text: crateLicense(join(info.manifest_path, '..')).join(`\n\n${THIN}\n\n`),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'))
  const groups = Map.groupBy(entries, (entry) => entry.text)
  const blocks = [...groups].map(
    ([text, members]) => `${members.map((entry) => entry.label).join('\n')}\n\n${text}`,
  )
  return `${LOCK}${lockHash()}\n\n${blocks.join(`\n\n${THIN}\n\n`)}\n`
}
const LOCK = 'Made by scripts/notices.mjs --proof from the Cargo.lock with the SHA-256 '

/** The text of the file above, without its first line; it has to be of the libraries used now. */
function proofNotices() {
  const [first, ...rest] = readFileSync(PROOF_OUTPUT, 'utf8').split('\n')
  if (first !== `${LOCK}${lockHash()}`) {
    console.error(
      'native/proof/THIRD-PARTY-NOTICES.txt is out of date. Run `npm run notices:proof`, then `npm run notices`, and commit the results.',
    )
    process.exit(1)
  }
  return rest.join('\n').trim()
}

/** The same for the libraries of Pandoc: they have to be those of the Pandoc that is shipped. */
function pandocNotices() {
  const [first, ...rest] = readFileSync(PANDOC_NOTICES, 'utf8').split('\n')
  if (first !== pandocMark()) {
    console.error(
      'licenses/Pandoc.txt is out of date. Run `npm run notices:pandoc`, then `npm run notices`, and commit the results.',
    )
    process.exit(1)
  }
  return rest.join('\n').trim()
}

function build() {
  return [
    HEADER,
    PROGRAMS,
    libraries(),
    `${section('3. Libraries built into ezetta-proof')}
The packages are on https://crates.io/crates/<name>, with their source code. Where a package leaves
the choice between licenses, the MIT License is taken.

${proofNotices()}
`,
    `${section('4. Libraries built into Pandoc')}
The packages are on https://hackage.haskell.org/package/<name>-<version>, with their source code.
The libraries in C are at the end.

${pandocNotices()}
`,
    `${section('5. Apache License 2.0 (Typst, jWordSplitter, wordfreq)')}\n${read('licenses/Apache-2.0.txt').trim()}\n`,
  ].join('\n')
}

if (process.argv.includes('--proof')) {
  writeFileSync(PROOF_OUTPUT, proofLibraries())
  console.log(`Wrote ${PROOF_OUTPUT}.`)
  process.exit(0)
}

const text = build()
if (process.argv.includes('--check')) {
  const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, 'utf8') : ''
  if (current !== text) {
    console.error(
      'THIRD-PARTY-NOTICES.txt is out of date. Run `npm run notices` and commit the result.',
    )
    process.exit(1)
  }
  console.log('THIRD-PARTY-NOTICES.txt is up to date.')
} else {
  writeFileSync(OUTPUT, text)
  console.log(`Wrote ${OUTPUT} (${bundled().length} packages).`)
}
