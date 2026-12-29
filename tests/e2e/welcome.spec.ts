import { cp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt } from './helpers'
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

test('the welcome page lists the projects with their words, place and symbol, and leads back to where the writer was', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await page.locator('.cm-line', { hasText: 'Stichprobe' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Hier höre ich auf')
    await page.evaluate(() =>
      window.api.project.setItem({ path: '', icon: 'flask', color: 'teal' }),
    )
    await closeProject(page)

    const row = recentPage(page).getByRole('button', { name: title })
    await expect(row).toHaveCount(1)
    await expect(row.locator('.fact')).toHaveText([/^[\d.]+ Wörter$/, 'Heute'])
    // The folder the project lies in, not the project's own.
    const parts = sandbox.projectDir.split(/[\\/]/)
    await expect(row.locator('.folder').last()).toHaveText(parts.at(-2)!)
    await expect(row).toHaveAttribute('title', `${title}\n${sandbox.projectDir}`)
    await expect(row.locator('.sign')).toHaveAttribute('style', /--color-tag-teal/)

    // Return opens the project left last, where the writer stopped.
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('.cm-content')).toContainText('Hier höre ich auf')
    await page.locator('.cm-content').focus()
    await page.keyboard.type(' und hier weiter')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, SHEET), 'utf8'))
      .toContain('Hier höre ich auf und hier weiter')
  } finally {
    await app.close()
  }
})

test('the arrow keys go through the projects, and the chosen one is the one that opens', async () => {
  const second = join(sandbox.base, 'Aufsatz')
  await cp(sandbox.projectDir, second, { recursive: true })
  await writeFile(
    join(second, 'project.toml'),
    (await readFile(join(second, 'project.toml'), 'utf8')).replace(title, 'Aufsatz'),
  )
  const { app, page } = await launchAt(sandbox)
  try {
    await page.evaluate((path) => window.api.project.openRecent({ path }), second)
    await page.evaluate(() => window.api.project.close({}))
    await page.reload()
    const rows = recentPage(page).getByRole('button')
    await expect(rows.locator('.name')).toHaveText(['Aufsatz', title])
    await expect(rows.nth(0)).toBeFocused()
    await expect(rows.nth(0)).toHaveClass(/chosen/)
    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toHaveClass(/chosen/)
    await expect(rows.nth(0)).not.toHaveClass(/chosen/)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Projektmenü' })).toContainText(title)
  } finally {
    await app.close()
  }
})

test('a project whose folder is away stays in the list with what is known of it', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await closeProject(page)
    await expect(recentPage(page).getByRole('button', { name: title })).toBeVisible()
  } finally {
    await app.close()
  }
  await rename(sandbox.projectDir, `${sandbox.projectDir} weg`)
  const again = await launch(sandbox, { project: false })
  try {
    const row = recentPage(again.page).getByRole('button', { name: title })
    await expect(row.locator('.fact')).toHaveText([/^[\d.]+ Wörter$/, 'Heute'])
  } finally {
    await again.app.close()
  }
})
