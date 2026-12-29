import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createSandbox, fileText, launchAt, MOD, openSheet, launch, settingsFile } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: 'Ein Satz.\n' })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const bar = (page: Page): Locator => page.locator('.toolbar')
const tool = (page: Page, id: string): Locator => bar(page).locator(`[data-tool="${id}"]`)
const tools = (page: Page): Promise<string[]> =>
  bar(page)
    .locator('[data-tool]')
    .evaluateAll((all) => all.map((one) => one.getAttribute('data-tool')!))
const dialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Einstellungen' })
const box = (page: Page, name: string): Locator =>
  dialog(page).getByRole('checkbox', { name, exact: true })
const menuItem = (page: Page, name: string): Locator =>
  page.locator('.menu').getByRole('menuitem', { name, exact: true })
const stored = async (): Promise<unknown> => (await settingsFile(sandbox)).view?.['toolbar'] ?? null

const DEFAULT = [
  'groups',
  'sheets',
  'undo',
  'redo',
  'heading',
  'emphasis',
  'strong',
  'format',
  'link',
  'list',
  'quote',
  'citation',
  'crossRef',
  'footnote',
  'table',
  'image',
  'formula',
  'code',
  'highlight',
  'comment',
  'search',
  'more',
  'sidebar',
]

async function openPage(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+,`)
  await dialog(page).getByRole('tab', { name: 'Symbolleiste' }).click()
}

const close = (page: Page): Promise<void> =>
  dialog(page).getByRole('button', { name: 'Schließen' }).click()

test('switches buttons on and off in the settings, keeps that, and restores the defaults', async () => {
  const first = await launchAt(sandbox)
  try {
    const { page } = first
    expect(await tools(page)).toEqual(DEFAULT)
    await openPage(page)
    await expect(box(page, 'Link anzeigen')).toBeChecked()
    await expect(box(page, 'Trenner anzeigen')).not.toBeChecked()
    // A button that is not in the toolbar has no name to show there.
    await expect(box(page, 'Trenner mit Name')).toBeDisabled()
    await box(page, 'Link anzeigen').uncheck()
    await box(page, 'Trenner anzeigen').check()
    await box(page, 'Trenner mit Name').check()
    // The toolbar over the list is drawn as it is now.
    const drawn = dialog(page).getByRole('img', { name: 'Symbolleiste' })
    await expect(drawn.locator('[data-drawn="link"]')).toHaveCount(0)
    await expect(drawn.locator('[data-drawn="divider"]')).toHaveText('Trenner')
    await close(page)
    await expect(tool(page, 'link')).toHaveCount(0)
    await expect(tool(page, 'divider').locator('.label')).toHaveText('Trenner')
    await expect
      .poll(stored)
      .toEqual({ link: { shown: false }, divider: { shown: true, named: true } })
  } finally {
    await first.app.close()
  }

  const second = await launch(sandbox)
  try {
    const { page } = second
    await openSheet(page)
    await expect(tool(page, 'divider')).toBeVisible()
    await expect(tool(page, 'link')).toHaveCount(0)
    await openPage(page)
    // Asked first, and Enter leaves the toolbar as it is.
    const question = page.getByRole('alertdialog', {
      name: 'Symbolleiste auf den Standard zurücksetzen?',
    })
    await dialog(page).getByRole('button', { name: 'Standard wiederherstellen' }).click()
    await page.keyboard.press('Enter')
    await expect(question).toHaveCount(0)
    await expect(tool(page, 'divider')).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Standard wiederherstellen' }).click()
    await question.getByRole('button', { name: 'Wiederherstellen' }).click()
    await close(page)
    expect(await tools(page)).toEqual(DEFAULT)
    await expect.poll(stored).toBeNull()
  } finally {
    await second.app.close()
  }
})

test('hides and names a button from its right click, also a disabled one', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await expect(tool(page, 'table').locator('.label')).toHaveCount(0)
    await tool(page, 'table').click({ button: 'right' })
    await menuItem(page, 'Name anzeigen').click()
    await expect(tool(page, 'table').locator('.label')).toHaveText('Tabelle')

    // Nothing was typed yet, so there is nothing to undo.
    await expect(tool(page, 'undo').getByRole('button')).toBeDisabled()
    await tool(page, 'undo').click({ button: 'right', force: true })
    await menuItem(page, '„Zurück“ ausblenden').click()
    await expect(tool(page, 'undo')).toHaveCount(0)

    // Redo is a symbol only.
    await tool(page, 'redo').click({ button: 'right', force: true })
    await expect(menuItem(page, '„Vor“ ausblenden')).toBeVisible()
    await expect(menuItem(page, 'Name anzeigen')).toHaveCount(0)
    await page.keyboard.press('Escape')
    // The buttons of the side columns are fixed.
    for (const id of ['groups', 'sheets', 'sidebar']) {
      await tool(page, id).click({ button: 'right' })
      await expect(menuItem(page, 'Symbolleiste anpassen …')).toBeVisible()
      await expect(page.locator('.menu').getByRole('menuitem')).toHaveCount(1)
      await page.keyboard.press('Escape')
    }

    await tool(page, 'table').click({ button: 'right' })
    await menuItem(page, 'Symbolleiste anpassen …').click()
    await expect(box(page, 'Vor anzeigen')).toBeChecked()
    for (const name of ['Zurück', 'Vor']) await expect(box(page, `${name} mit Name`)).toHaveCount(0)
    for (const name of ['Gruppen', 'Blätter', 'Seitenleiste'])
      await expect(box(page, `${name} anzeigen`)).toHaveCount(0)
    await expect(box(page, 'Zurück anzeigen')).not.toBeChecked()
    await expect(box(page, 'Tabelle mit Name')).toBeChecked()
  } finally {
    await app.close()
  }
})

test('offers under Mehr what is not in the toolbar', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await openPage(page)
    await box(page, 'Mehr anzeigen').check()
    await box(page, 'Format anzeigen').uncheck()
    await box(page, 'Tabelle anzeigen').uncheck()
    await close(page)

    const more = tool(page, 'more').getByRole('button')
    await more.click()
    const menu = page.locator('.menu')
    await expect(menu.locator('.heading')).toHaveText([
      'Format',
      'Einfügen',
      'Prüfen',
      'Ansicht',
      'Projekt',
    ])
    // What each does, in the menu's own words.
    for (const name of ['Gliederung', 'Rechtschreibung prüfen', 'Als PDF exportieren …'])
      await expect(menuItem(page, name)).toBeVisible()
    await expect(menuItem(page, 'Hochgestellt')).toBeVisible()
    await expect(menuItem(page, 'Link')).toHaveCount(0)

    await menuItem(page, 'Tabelle …').click()
    await expect(page.locator('.table-picker, [role="grid"]').first()).toBeVisible()
    await page.keyboard.press('Escape')

    await page.locator('.cm-content').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
    await more.click()
    await menuItem(page, 'Trenner').click()
    await expect.poll(fileText(join(sandbox.projectDir, SHEET))).toContain('#divider()')
  } finally {
    await app.close()
  }
})

test('has the new buttons do their work', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await openPage(page)
    for (const name of ['Gliederung', 'Zeilenumbruch', 'Prüfung', 'Suchen'])
      await box(page, `${name} anzeigen`).check()
    await close(page)

    const button = (id: string): Locator => tool(page, id).getByRole('button')
    await button('outline').click()
    await expect(button('outline')).toHaveAttribute('aria-pressed', 'true')
    await button('outline').click()
    await expect(button('outline')).toHaveAttribute('aria-pressed', 'false')

    await button('proof').click()
    await expect(page.getByRole('tab', { name: /Prüfung/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await button('proof').click()
    await expect(page.getByRole('tab', { name: /Prüfung/ })).toHaveCount(0)

    await openSheet(page)
    await button('search').click()
    await expect(button('search')).toHaveAttribute('aria-pressed', 'true')
    await button('search').click()
    await expect(button('search')).toHaveAttribute('aria-pressed', 'false')

    await page.locator('.cm-content').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
    await button('lineBreak').click()
    await expect.poll(() => readFile(join(sandbox.projectDir, SHEET), 'utf8')).toContain('\\')
  } finally {
    await app.close()
  }
})
