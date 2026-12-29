import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, openSheet, quietFor } from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox()
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const panel = (page: Page) => page.getByRole('tabpanel', { name: /Statistik/ })

async function open() {
  const { app, page } = await launch(sandbox)
  await openSheet(page, 'methoden/design.typ')
  await page.getByRole('button', { name: 'Seitenleiste', exact: true }).click()
  await page.getByRole('tab', { name: 'Statistik' }).click()
  return { app, page }
}

test('the Statistik tab counts the open sheet, the group, and the project', async () => {
  const { app, page } = await open()
  try {
    const sheet = panel(page).getByRole('region', { name: 'Dieses Blatt' })
    await expect(sheet).toContainText('13 Wörter')
    // The sheet has a goal of 1.200 words.
    await expect(sheet.getByRole('progressbar')).toBeVisible()
    await expect(sheet).toContainText('von 1.200')
    await expect(sheet).toContainText('weniger als 1 Seite')
    await expect(panel(page).getByRole('region', { name: 'Gruppe' })).toContainText('24 Wörter')
    const whole = panel(page).getByRole('region', { name: 'Projekt' })
    // The note sheet is not in the export and is not counted.
    await expect(whole).toContainText('36 Wörter')
    await expect(whole).toContainText('von 80.000')
    await expect(whole).toContainText('Überarbeitet')
    await expect(whole).toContainText('Nicht im Export')
  } finally {
    await app.close()
  }
})

/** Answers the word goal prompt. */
async function answerGoal(page: Page, title: string | RegExp, words: string) {
  const prompt = page.getByRole('dialog', { name: title })
  await prompt.getByRole('textbox').fill(words)
  await prompt.getByRole('textbox').press('Enter')
  await expect(prompt).toHaveCount(0)
}

test('an answer that is no number is refused and the goal stays; an empty one takes it away', async () => {
  const { app, page } = await open()
  const manifest = () => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
  try {
    await page.locator('[role=option][data-path="methoden/design.typ"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Wortziel festlegen …' }).click()
    const prompt = page.getByRole('dialog', { name: 'Wortziel' })
    await prompt.getByRole('textbox').fill('viel')
    await prompt.getByRole('textbox').press('Enter')
    await expect(prompt.getByRole('alert')).toContainText('keine Zahl')
    await expect(prompt).toBeVisible()
    expect(await manifest()).toContain('goal = 1200')
    await prompt.getByRole('textbox').fill('')
    await prompt.getByRole('textbox').press('Enter')
    await expect(prompt).toHaveCount(0)
    await expect.poll(manifest).not.toContain('goal = 1200')
  } finally {
    await app.close()
  }
})

test('a group and the project get a word goal from their menus, shown in the status bar and here', async () => {
  const { app, page } = await open()
  try {
    // A group's goal: its menu (the app's own in the tests), then its continuous view.
    const methoden = page.locator('[role=treeitem][data-path="methoden"]')
    await methoden.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Wortziel festlegen …' }).click()
    await answerGoal(page, /Wortziel für/, '20')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toMatch(/\[items\.methoden\]\s+goal = 20/)
    await methoden.click()
    await expect(page.locator('footer')).toContainText('4 Blätter, 24 Wörter')
    // The goal is reached: a check that says which, and the tab goes on naming it.
    await expect(page.locator('footer .reached')).toHaveAccessibleName('Ziel erreicht: 20 Wörter')
    await expect(panel(page).getByRole('region', { name: 'Gruppe' })).toContainText('von 20')

    // The project's goal: the project menu, and the row of all sheets shows it.
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    // The menu says what the goal is now.
    const goal = page.getByRole('menuitem', { name: 'Wortziel …' })
    await expect(goal).toContainText('80.000')
    await goal.click()
    await answerGoal(page, 'Wortziel des Projekts', '50.000')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toMatch(/\[goals\]\s+words = 50000/)
    await expect(panel(page).getByRole('region', { name: 'Projekt' })).toContainText('von 50.000')
    // And its head says how far the project is, in words and as a bar.
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await expect(page.getByRole('menu')).toContainText('36 von 50.000 Wörtern')
    await expect(page.getByRole('menuitem', { name: 'Wortziel …' })).toContainText('50.000')
    await page.keyboard.press('Escape')
    await page.locator('[role=treeitem][data-path=""]').click()
    await expect(page.locator('footer')).toContainText('36 von 50.000 Wörtern')
    // An empty answer takes the goal away.
    await page.locator('[role=treeitem][data-path=""]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Wortziel des Projekts festlegen …' }).click()
    await answerGoal(page, 'Wortziel des Projekts', '')
    await expect(page.locator('footer')).toContainText('36 Wörter')
    await expect(page.locator('footer')).not.toContainText(' von ')
  } finally {
    await app.close()
  }
})

test('the sheet count follows what is typed', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' Eins zwei drei vier.')
    await expect(panel(page).getByRole('region', { name: 'Dieses Blatt' })).toContainText(
      '17 Wörter',
    )
  } finally {
    await app.close()
  }
})

test('another sheet opened right after a keystroke shows its own count, not the one left', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const status = page.getByRole('group', { name: 'Status und Wörter' })
    await expect(status).toContainText('13 von 1.200')
    await page.locator('.cm-content').getByText('qualitativ').click()
    await page.keyboard.press('End')
    // A word, and at once the other sheet: the count of the first is still due.
    await page.keyboard.type(' x')
    await page.locator('[role=option][data-path="methoden/auswertung.typ"]').dispatchEvent('click')
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung folgt später.')
    await quietFor(page, 800)
    // Four words, not the fourteen of the sheet that was left ("14 Wörter" holds "4 Wörter").
    const four = /(?<!\d)4 Wörter/
    await expect(status).toContainText(four)
    await page.getByRole('button', { name: 'Seitenleiste', exact: true }).click()
    await page.getByRole('tab', { name: 'Statistik' }).click()
    await expect(panel(page).getByRole('region', { name: 'Dieses Blatt' })).toContainText(four)
  } finally {
    await app.close()
  }
})

test('the pages are estimated from the words, 300 a page', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.insertText(' Wort'.repeat(900))
    // 13 words and 900 more make 3,04 pages, rounded to 3.
    const sheet = panel(page).getByRole('region', { name: 'Dieses Blatt' })
    await expect(sheet).toContainText('913 Wörter')
    await expect(sheet).toContainText('ca. 3 Seiten')
    await expect(sheet).toContainText('Zeichen')
    await expect(sheet).toContainText('Ohne Leerzeichen')
  } finally {
    await app.close()
  }
})
