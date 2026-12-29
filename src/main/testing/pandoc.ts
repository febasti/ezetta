import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { pandocFile } from '../services/pandocProgram'

/** Pandoc, as `npm run fetch:dev-data` puts it into a checkout; null without it. */
const file = pandocFile({ appPath: process.cwd() })
export const PANDOC_WASM: string | null = existsSync(file) ? file : null

/** Builds the thread Pandoc runs in into `dir`, as the app's build does it: tests run no build. */
export async function buildPandocWorker(dir: string): Promise<string> {
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@core': resolve('src/core'), '@shared': resolve('src/shared') } },
    build: {
      ssr: resolve('src/main/pandocWorker.ts'),
      outDir: dir,
      emptyOutDir: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: 'pandocWorker.cjs' } },
    },
  })
  return join(dir, 'pandocWorker.cjs')
}
