/**
 * The thread one call of Pandoc runs in (`services/pandocProgram.ts` starts it, and stops it when
 * it takes too long). A file of its own in the build.
 */
import { randomFillSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { createProgram } from '@core/wasi/program'
import type { Instance } from '@core/wasi/program'
import { createTree } from '@core/wasi/tree'
import type { PandocAnswer, PandocJob } from './services/pandocProgram'
import { readable } from './services/readable'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

async function convert({ wasmFile, args, cwd, files, folders }: PandocJob): Promise<PandocAnswer> {
  const module = await WebAssembly.compile(readFileSync(wasmFile))
  const tree = createTree({
    files,
    mounts: Object.fromEntries(
      Object.entries(folders).map(([place, path]) => [place, readable(path)]),
    ),
  })
  const program = createProgram({
    tree,
    host: {
      encode: (text) => encoder.encode(text),
      decode: (bytes) => decoder.decode(bytes),
      now: () => Date.now(),
      elapsed: () => performance.now(),
      random: (bytes) => void randomFillSync(bytes),
    },
    args: ['pandoc', ...args],
    // The folder it works in; it looks for the writer's own settings in a home that is not there.
    env: { PWD: cwd, HOME: '/home', LANG: 'C.UTF-8' },
  })
  const imports: Record<string, Record<string, unknown>> = {}
  const wanted = WebAssembly.Module.imports(module)
  for (const from of new Set(wanted.map((item) => item.module)))
    imports[from] = program.imports(
      wanted.filter((item) => item.module === from).map((item) => item.name),
    )
  const instance = await WebAssembly.instantiate(module, imports)
  const code = program.run(instance.exports as unknown as Instance)
  return {
    code,
    stdout: decoder.decode(program.stdout()),
    stderr: decoder.decode(program.stderr()),
    written: tree.written(),
    missed: tree.missed(),
  }
}

void convert(workerData as PandocJob).then(
  (answer) =>
    parentPort?.postMessage(
      answer,
      // Handed over, not copied: a book with its pictures is large.
      [...new Set([...answer.written.values()].map(({ buffer }) => buffer as ArrayBuffer))],
    ),
  (cause: unknown) =>
    parentPort?.postMessage({ broken: cause instanceof Error ? cause.message : String(cause) }),
)
