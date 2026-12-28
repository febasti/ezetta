import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@core': resolve('src/core'), '@shared': resolve('src/shared') } },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    environment: 'node',
    // A runner of the CI service is at times many times slower than a Mac, Windows' most of all.
    testTimeout: process.env['CI'] ? 30_000 : 5_000,
  },
})
