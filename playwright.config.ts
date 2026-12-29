import { defineConfig } from '@playwright/test'

// End-to-end tests drive the real, built Electron app (run `npm run build` first, or use
// `npm run test:e2e`). Browser-only component tests for the gallery are added later.

/**
 * CI's Windows machines stand still now and then for ten to twenty seconds: every test that runs just
 * then is late, and a save reaches the disk only afterwards. What a test waits for may take that
 * long there; a wait that is over earlier costs nothing.
 */
const stalls = process.platform === 'win32' && !!process.env['CI']

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: stalls ? 90_000 : 30_000,
  expect: { timeout: stalls ? 25_000 : 5_000 },
  // Every test has its own sandbox and its own app, so the tests of a file can run on different
  // workers; the long files then no longer decide when the run ends.
  fullyParallel: true,
  reporter: [['list']],
  projects: [
    { name: 'app', grepInvert: /@pointer/ },
    // The tests whose pointer rests on an element or drags it (`POINTER` in helpers.ts), one at a time. On
    // Windows and Linux, where the test windows are shown, CI runs this project after the other,
    // so no window of another test opens or closes under the screen's cursor meanwhile.
    { name: 'pointer', grep: /@pointer/, workers: 1 },
  ],
})
