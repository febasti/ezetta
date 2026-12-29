import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { haikuIcons } from './vite.haiku-icons'

/**
 * The build for Haiku, which has no Electron: `npm run build:haiku` runs it once for each part
 * (`--mode main`, `page`, `renderer`) into `out-haiku/`. The main process is `src/main` as it is,
 * with `src/haiku/electron.ts` in the place of Electron.
 */
const alias = {
  '@shared/icons': resolve('src/haiku/icons.ts'),
  '@shared/system': resolve('src/haiku/system.ts'),
  '@core': resolve('src/core'),
  '@shared': resolve('src/shared'),
}

export default defineConfig(({ mode }) => {
  if (mode === 'renderer')
    return {
      root: resolve('src/renderer'),
      base: './',
      resolve: { alias },
      plugins: [haikuIcons(), svelte({ configFile: resolve('svelte.config.mjs') })],
      build: {
        outDir: resolve('out-haiku/renderer'),
        emptyOutDir: true,
        modulePreload: { polyfill: false },
        minify: 'esbuild' as const,
        // See electron.vite.config.ts: the page's policy refuses fonts in data: URLs.
        assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
        rollupOptions: { input: resolve('src/renderer/index.html') },
      },
    }
  if (mode === 'page')
    return {
      resolve: { alias },
      build: {
        outDir: resolve('out-haiku/page'),
        emptyOutDir: true,
        lib: {
          entry: resolve('src/haiku/page.ts'),
          formats: ['iife' as const],
          name: 'ezettaPage',
          fileName: () => 'page.js',
        },
      },
    }
  return {
    resolve: {
      alias: { ...alias, electron: resolve('src/haiku/electron.ts') },
      // As in Electron's build: the packages' versions for Node.
      conditions: ['node', 'module', 'default'],
      mainFields: ['module', 'jsnext:main', 'jsnext', 'main'],
    },
    ssr: { noExternal: true },
    build: {
      ssr: true,
      target: 'node22',
      outDir: resolve('out-haiku/main'),
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          searchWorker: resolve('src/main/searchWorker.ts'),
          pdfPagesWorker: resolve('src/main/pdfPagesWorker.ts'),
          pandocWorker: resolve('src/main/pandocWorker.ts'),
        },
        external: [...builtinModules, /^node:/],
        output: { format: 'cjs' as const, entryFileNames: '[name].js' },
      },
    },
  }
})
