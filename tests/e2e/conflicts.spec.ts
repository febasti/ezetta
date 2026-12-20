import { readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt } from './helpers'
import type { Sandbox } from './helpers'

// A project in a folder that is synced between two computers: both changed a sheet before the
// folder was synced, and the service kept the second text beside the first as a conflict copy.

const SHEET = 'content/methoden/design.typ'
const COPY = 'content/methoden/design.sync-conflict-20261128-130501-ABCDEFG.typ'
const SAME = ['Eins.', 'Zwei.', 'Drei.', 'Vier.', 'Fünf.'].join('\n\n')
const MINE = '= Design\n\nDas Design der Studie ist qualitativ.\n\n' + SAME + '\n'
const THEIRS = '= Design\n\nDas Design der Studie ist quantitativ und groß.\n\n' + SAME + '\n'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: MINE, [COPY]: THEIRS })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path: string) => readFile(join(sandbox.projectDir, path), 'utf8').catch(() => null)
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Zwei Fassungen' })
const indicator = (page: Page) => page.getByRole('button', { name: /^\d+ Konflikte?$/ })

test('a conflict copy is no sheet: the status bar says so, and the dialog shows the two texts', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await expect(page.getByText('sync-conflict')).toHaveCount(0)
    await expect(indicator(page)).toHaveText('1 Konflikt')
    await indicator(page).click()
    await expect(dialog(page)).toBeVisible()
    await expect(dialog(page).locator('.text .lost')).toContainText('qualitativ.')
    await expect(dialog(page).locator('.text .back')).toContainText('quantitativ und groß.')
    // The paragraphs that are the same are folded into a line, which shows them.
    const fold = dialog(page).getByRole('button', { name: /unverändert/ })
    await expect(fold).toHaveCount(1)
    await expect(dialog(page).locator('.text')).not.toContainText('Vier.')
    await fold.click()
    await expect(dialog(page).locator('.text')).toContainText('Vier.')

    // The other text is taken: it is the sheet's now, the copy is gone, and the editor shows it.
    await dialog(page).getByRole('button', { name: 'Die andere nehmen' }).click()
    await expect.poll(() => read(SHEET)).toBe(THEIRS)
    await expect.poll(() => existsSync(join(sandbox.projectDir, COPY))).toBe(false)
    await expect(dialog(page)).toHaveCount(0)
    await expect(indicator(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('quantitativ und groß.')
    // What the sheet said before is in a version: the one taken before the copy was written over
    // it, or, when nothing had changed since the one taken after opening, that one (a version is
    // never taken for nothing).
    const kept = await page.evaluate(async (path) => {
      const list = await window.api.history.list({})
      const texts: (string | null)[] = []
      for (const version of list.ok ? list.value.versions : []) {
        const compared = await window.api.history.compare({ id: version.id, path })
        texts.push(compared.ok ? compared.value.version : null)
      }
      return texts
    }, SHEET)
    expect(kept).toContain(MINE)
  } finally {
    await app.close()
  }
})

test('a copy that arrives while the project is open is shown, and both texts can be kept', async () => {
  await rm(join(sandbox.projectDir, COPY))
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await expect(indicator(page)).toHaveCount(0)
    await writeFile(join(sandbox.projectDir, COPY), THEIRS)
    await expect(indicator(page)).toHaveText('1 Konflikt')
    await indicator(page).click()
    await dialog(page).getByRole('button', { name: 'Beide behalten' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect.poll(() => existsSync(join(sandbox.projectDir, COPY))).toBe(false)
    expect(await read(SHEET)).toBe(MINE)
    // The other text is a sheet of its own in the same group.
    const sheets = await page.evaluate(async () => {
      const result = await window.api.project.current({})
      return result.ok ? JSON.stringify(result.value.snapshot?.tree) : ''
    })
    expect(sheets).toMatch(/methoden\/s-[a-z0-9]{6}\.typ/)
  } finally {
    await app.close()
  }
})
