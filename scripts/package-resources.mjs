// Gathers what the packaged app ships besides its own code, into `dist-resources/` (not
// in git), for electron-builder to copy into the app's Resources folder:
//
//   typst/typst     the Typst compiler (the one in EZETTA_TYPST, else on the PATH; 0.15.1, the
//                   version the golden tests pin); `typst.exe` on Windows
//   pandoc/         Pandoc as WebAssembly, one file for every system, from `.dev/pandoc`, with its
//                   license and the names of its authors
//   proof/          the checker for spelling, grammar and the forms of words: `ezetta-proof`, built
//                   here from `native/proof` with Rust, or the one in EZETTA_PROOF; its data and
//                   their licenses from `.dev/proof`, in `proof/data`
//   thesaurus/      the thesaurus files from `.dev/thesaurus`, compressed with Brotli (4 MB in place
//                   of 50), and their licenses as they are
//
// At the end Pandoc makes a Word file of a sentence and reads it again, through the app's own code
// (`out/`, so build first), and the checker is asked to check a sentence in each language and to
// find a base form: a package that cannot do either is never made. Run `npm run fetch:dev-data`
// first.
//
// With `--linux` the resources are those of the Linux package. On a Mac or on Windows EZETTA_TYPST
// and EZETTA_PROOF then have to name Linux programs, and the checker is not tried at the end, since
// they cannot run there. Pandoc's module runs everywhere.
//
// On Windows the script runs as it is (the release workflow builds the installer on a Windows
// runner): the programs are named with `.exe`.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'dist-resources')
const TYPST_VERSION = '0.15.1'

/** Whether the package is for a Linux this script does not run on. */
const foreign = process.argv.includes('--linux') && process.platform !== 'linux'
const windows = process.platform === 'win32'
/** A program's file name here: Windows names it with `.exe`. */
const exe = (name) => (windows ? `${name}.exe` : name)
const step = (text) => console.log(`· ${text}`)
const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options })

/** The program a variable names for a Linux package made elsewhere: it has to be one for Linux. */
function linuxProgram(variable) {
  const path = process.env[variable]
  if (!path) throw new Error(`Set ${variable} to a Linux program (x64) for a Linux package`)
  const head = Buffer.alloc(20)
  const file = openSync(path)
  readSync(file, head)
  closeSync(file)
  // The mark of a Linux program, and its processor (0x3e: x86-64).
  if (head.toString('latin1', 0, 4) !== '\x7fELF' || head.readUInt16LE(18) !== 0x3e)
    throw new Error(`${path} (${variable}) is no Linux program for x64`)
  return path
}

function typst() {
  const given = foreign ? linuxProgram('EZETTA_TYPST') : process.env.EZETTA_TYPST
  const binary =
    given ||
    (windows ? run('where', ['typst']).split(/\r?\n/)[0] : run('/usr/bin/which', ['typst'])).trim()
  // A Linux program cannot be run here: the maintainer who gives one vouches for its version.
  const version = foreign ? `${TYPST_VERSION}, not run` : run(binary, ['--version']).trim()
  if (!version.includes(TYPST_VERSION))
    throw new Error(`Typst ${TYPST_VERSION} is needed, ${binary} is "${version}"`)
  mkdirSync(join(out, 'typst'), { recursive: true })
  // Homebrew's is a link into its cellar: the file itself is copied.
  const target = join(out, 'typst', exe('typst'))
  copyFileSync(realpathSync(binary), target)
  chmodSync(target, 0o755)
  step(`Typst: ${version} from ${binary}`)
}

function proof() {
  const folder = join(root, 'native', 'proof')
  let binary = foreign ? linuxProgram('EZETTA_PROOF') : process.env.EZETTA_PROOF
  if (!binary) {
    execFileSync('cargo', ['build', '--release', '--locked', '-p', 'ezetta-proof'], {
      cwd: folder,
      stdio: 'inherit',
    })
    binary = join(folder, 'target', 'release', exe('ezetta-proof'))
  }
  const from = join(root, '.dev', 'proof')
  if (!existsSync(join(from, 'VERSION')))
    throw new Error("The checker's data are missing: run `npm run fetch:dev-data`")
  const data = join(out, 'proof', 'data')
  mkdirSync(data, { recursive: true })
  const files = readdirSync(from).filter((name) => name.endsWith('.bin'))
  for (const name of files) copyFileSync(join(from, name), join(data, name))
  cpSync(join(from, 'licenses'), join(data, 'licenses'), { recursive: true })
  const target = join(out, 'proof', foreign ? 'ezetta-proof' : exe('ezetta-proof'))
  copyFileSync(binary, target)
  chmodSync(target, 0o755)
  step(`Checker: ${relative(root, binary)}, with ${files.join(', ')}`)
}

function thesaurus() {
  const from = join(root, '.dev', 'thesaurus')
  const to = join(out, 'thesaurus')
  mkdirSync(to, { recursive: true })
  for (const file of ['th_de_DE_v2.dat', 'th_en_US_v2.dat']) {
    if (!existsSync(join(from, file)))
      throw new Error(`${file} is missing: run \`npm run fetch:dev-data\``)
    const text = readFileSync(join(from, file))
    const packed = brotliCompressSync(text, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 9, // the highest, 11, takes a minute to save half a megabyte
        [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
        [constants.BROTLI_PARAM_SIZE_HINT]: text.length,
      },
    })
    if (!brotliDecompressSync(packed).equals(text)) throw new Error(`${file} was not packed whole`)
    writeFileSync(join(to, `${file}.br`), packed)
  }
  for (const file of ['README_thesaurus_de.txt', 'WordNet_license.txt'])
    copyFileSync(join(from, file), join(to, file))
  step('Thesaurus: German and English, compressed')
}

function pandoc() {
  const from = join(root, '.dev', 'pandoc')
  const pinned = /^PANDOC_VERSION=(\S+)$/m.exec(
    readFileSync(join(root, 'scripts', 'fetch-dev-data.sh'), 'utf8'),
  )?.[1]
  const version = existsSync(join(from, 'VERSION'))
    ? readFileSync(join(from, 'VERSION'), 'utf8').trim()
    : 'none'
  if (version !== pinned)
    throw new Error(
      `Pandoc ${pinned} is needed, there is ${version}: run \`npm run fetch:dev-data\``,
    )
  mkdirSync(join(out, 'pandoc'))
  for (const name of ['pandoc.wasm', 'COPYING.md', 'COPYRIGHT'])
    copyFileSync(join(from, name), join(out, 'pandoc', name))
  step(`Pandoc: ${version}`)
}

/** One call of Pandoc in the thread the app runs it in (`src/main/pandocWorker.ts`, built). */
function askPandoc(args, files) {
  const file = join(root, 'out', 'main', 'pandocWorker.js')
  if (!existsSync(file)) throw new Error('The app is not built: run `npm run build`')
  const wasmFile = join(out, 'pandoc', 'pandoc.wasm')
  return new Promise((settle, fail) => {
    const worker = new Worker(file, {
      workerData: { wasmFile, args, cwd: '/', files, folders: {} },
    })
    worker.once('message', settle)
    worker.once('error', fail)
    worker.once('exit', () => fail(new Error('Pandoc gave no answer')))
  })
}

/** Has Pandoc make a Word file and read it again. */
async function tryPandoc() {
  const text = 'Ein *kurzer* Satz.'
  const made = await askPandoc(['-f', 'markdown', '-t', 'docx', '-o', '/a.docx', '/a.md'], {
    '/a.md': new TextEncoder().encode(text),
  })
  const word = made.written?.get('/a.docx')
  if (!word) throw new Error(`Pandoc made no Word file: ${made.broken ?? made.stderr}`)
  const read = await askPandoc(['-f', 'docx', '-t', 'markdown', '/a.docx'], { '/a.docx': word })
  if (read.stdout?.trim() !== text)
    throw new Error(`Pandoc did not read its Word file: ${read.broken ?? read.stderr}`)
  step('Tried: Pandoc makes a Word file and reads it')
}

/** Asks the checker as the app does, one line a question, and sees that it ends with its input. */
function smokeTest() {
  const check = (id, language, text) => ({ id, check: { language, units: [[{ text }]] } })
  const questions = [
    check(1, 'de-DE', 'Das ist ein Tesst.'),
    check(2, 'en-US', 'This is a tset.'),
    check(3, 'fr', 'Cependent, la ville dort.'),
    check(4, 'es', 'La hipotesis no se confirmó.'),
    check(5, 'it', 'Pultroppo non lo sappiamo.'),
    check(6, 'nl-NL', 'Het onderzeok is klaar.'),
    check(7, 'pl', 'Wyniki sa dobre.'),
    {
      id: 8,
      analyze: { language: 'de-DE', text: 'Die Ergebnisse sind gut.', from: 4, to: 14 },
    },
  ]
  const answers = run(join(out, 'proof', exe('ezetta-proof')), [join(out, 'proof', 'data')], {
    input: questions.map((question) => `${JSON.stringify(question)}\n`).join(''),
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 60_000,
  })
  const [german, english, french, spanish, italian, dutch, polish, forms] = answers
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  for (const [answer, at, length] of [
    [german, 12, 5],
    [english, 10, 4],
    [french, 0, 9],
    [spanish, 3, 9],
    [italian, 0, 9],
    [dutch, 4, 9],
    [polish, 7, 2],
  ])
    if (!answer.result?.[0]?.some((match) => match.offset === at && match.length === length))
      throw new Error(`The checker did not find a typo: ${JSON.stringify(answer)}`)
  if (!forms.result?.some((reading) => reading.lemma === 'Ergebnis'))
    throw new Error(`The checker did not find a base form: ${JSON.stringify(forms)}`)
  step('Tried: the checker finds a typo in each language, and the base form of a word')
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out)
typst()
pandoc()
proof()
thesaurus()
await tryPandoc()
if (foreign) step('Not checked: the Linux programs cannot run on this machine')
else smokeTest()
/** The size of a folder in megabytes (`du` is not on every system). */
const megabytes = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0) / 1e6
console.log(`Resources are in ${relative(root, out)}/ (${Math.round(megabytes(out))} MB).`)
