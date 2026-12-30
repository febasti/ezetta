import { defineConfig } from '@playwright/test'

// The build for Haiku (`src/haiku`), without Haiku: its host runs in Node, and a bare window of
// Electron's Chromium stands in for the one of Haiku's WebKit. `npm run test:haiku` builds it first.
export default defineConfig({
  testDir: 'tests/haiku',
  // Apart from the end-to-end tests' results, which a run of these would clear away.
  outputDir: 'test-results/haiku',
  // Each test goes on where the one before it stopped.
  maxFailures: 1,
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
})
