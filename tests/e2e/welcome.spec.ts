import { readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, TO_END } from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
const SHEET = 'content/methoden/design.typ'
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Methoden\n\nDie Stichprobe war _klein_.\n\n== Design\n\nMehr.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const title = 'Dissertation'
const recentPage = (page: Page) => page.getByRole('navigation', { name: 'Zuletzt geöffnet' })
const closeProject = async (page: Page) => {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Projekt schließen' }).click()
}

test('before the first project the welcome page is the app’s own cover', async () => {
  const { app, page } = await launch(sandbox, { project: false })
  try {
    await expect(page.getByRole('heading', { name: 'Ezetta' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Beispielprojekt ansehen' })).toBeVisible()
    await expect(recentPage(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the welcome page shows the project left last with the lines written last, and leads back to them', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await page.locator('.cm-line', { hasText: 'Stichprobe' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Hier höre ich auf')
    await closeProject(page)

    const welcome = recentPage(page)
    await expect(welcome.getByRole('heading')).toHaveText(title)
    const lines = welcome.locator('.lines p')
    await expect(lines).toHaveText('Die Stichprobe war klein. Hier höre ich auf')
    await expect(lines.locator('.italic')).toHaveText('klein')
    await expect(welcome.locator('.facts')).toHaveText(/^Heute, [\d.]+ (von [\d.]+ )?W/)

    // The same again in the next start, and the button goes to where the writer stopped.
    await welcome.getByRole('button', { name: 'Weiterschreiben' }).click()
    await expect(page.locator('.cm-content')).toContainText('Hier höre ich auf')
    await page.locator('.cm-content').focus()
    await page.keyboard.type(' und hier weiter')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, SHEET), 'utf8'))
      .toContain('Hier höre ich auf und hier weiter')
  } finally {
    await app.close()
  }
  const again = await launch(sandbox, { project: false })
  try {
    await expect(recentPage(again.page).locator('.lines')).toContainText('und hier weiter')
    // Who does not want them seen switches them off.
    await again.page.keyboard.press(`${MOD}+,`)
    const dialog = again.page.getByRole('dialog', { name: 'Einstellungen' })
    await dialog.getByRole('checkbox', { name: 'Die zuletzt geschriebenen Zeilen zeigen' }).click()
    await again.page.keyboard.press('Escape')
    await expect(recentPage(again.page).locator('.lines')).toHaveCount(0)
    await expect(recentPage(again.page).getByRole('heading')).toBeVisible()
  } finally {
    await again.app.close()
  }
})

test('a project whose folder is away still has its title on the welcome page', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_END)
    await closeProject(page)
    await expect(recentPage(page).locator('.lines')).toBeVisible()
  } finally {
    await app.close()
  }
  await rename(sandbox.projectDir, `${sandbox.projectDir} weg`)
  const again = await launch(sandbox, { project: false })
  try {
    await expect(recentPage(again.page).getByRole('heading')).toHaveText(title)
    await expect(recentPage(again.page).locator('.lines')).toHaveCount(0)
  } finally {
    await again.app.close()
  }
})
