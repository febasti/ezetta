import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const alias = {
  '@core': resolve('src/core'),
  '@shared': resolve('src/shared'),
}

// Main and preload are built as CommonJS on purpose: a sandboxed preload script cannot be an ES
// module. All dependencies live in devDependencies and are bundled, so the packaged app needs no
// node_modules. Only `electron` and Node built-ins stay external.
export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      externalizeDeps: false,
      rollupOptions: {
        // The search by regular expression, the reading of PDFs, the search for passages and Pandoc run
        // in threads of their own, started from these files.
        input: {
          index: resolve('src/main/index.ts'),
          searchWorker: resolve('src/main/searchWorker.ts'),
          pdfPagesWorker: resolve('src/main/pdfPagesWorker.ts'),
          passageSearchWorker: resolve('src/main/passageSearchWorker.ts'),
          pandocWorker: resolve('src/main/pandocWorker.ts'),
          modelWorker: resolve('src/main/modelWorker.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias },
    build: { externalizeDeps: false, rollupOptions: { input: resolve('src/preload/index.ts') } },
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: { alias },
    plugins: [svelte({ configFile: resolve('svelte.config.mjs') })],
    build: {
      modulePreload: { polyfill: false },
      // electron-vite leaves the renderer unminified; minified it is half the size (1.5 MB to
      // 740 KB), which the window parses at every start.
      minify: 'esbuild',
      // A font is never inlined as a data: URL, which the Content Security Policy (`font-src
      // 'self'`) refuses; small ones (the low quote faces, `ui/lowQuote.css`) would be.
      assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
      rollupOptions: {
        // The page that runs the model for the passages has a window of its own, which is not shown.
        input: {
          index: resolve('src/renderer/index.html'),
          engine: resolve('src/renderer/engine.html'),
        },
      },
    },
  },
})
