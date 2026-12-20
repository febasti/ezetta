import { existsSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

// What stands at the text: the field for a link's address, the first sheet of a new project, the
// search's list as it is read, and menus and tools that keep to their place.

const SHEET = 'content/methoden/design.typ'
let sandbox: Sandbox
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const field = (page: Page) => page.getByRole('dialog', { name: 'Hyperlink' })

/** Where two boxes are, on the screen. */
const box = async (page: Page, selector: string) =>
  (await page.locator(selector).first().boundingBox())!

test('the address of a link is asked for at its words, with the text in sight', async () => {
  sandbox = await createSandbox({ [SHEET]: '= Design\n\nEine Seite im Netz und noch eine.\n' })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const line = page.locator('.cm-content').getByText('Eine Seite im Netz')
    await line.dblclick({ position: { x: 4, y: 8 } })
    await page.keyboard.press(`${MOD}+Shift+k`)
    await expect(field(page).getByRole('textbox')).toBeFocused()
    await expect(field(page).getByRole('textbox')).toHaveValue('https://')
    // It stands under the line, and the window behind it can still be worked in.
    const words = (await line.boundingBox())!
    const at = (await field(page).boundingBox())!
    expect(at.y).toBeGreaterThanOrEqual(words.y + words.height - 12)
    expect(at.y).toBeLessThan(words.y + words.height + 24)
    await expect(page.locator('[data-window]')).not.toHaveAttribute('inert', /.*/)

    // Escape leaves all as it was, and the words are still chosen.
    await page.keyboard.press('Escape')
    await expect(field(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toBeFocused()
    await page.keyboard.press(`${MOD}+Shift+k`)

    // A press somewhere else takes what was typed, and the caret is where the press was.
    await page.keyboard.type('example.org')
    await page.locator('.cm-content h1, .cm-content .cm-line').first().click()
    await expect(field(page)).toHaveCount(0)
    await expect.poll(read).toContain('#link("https://example.org")[Eine] Seite')
    await page.keyboard.press('End')
    await page.keyboard.type('!')
    await expect.poll(read).toContain('= Design!')

    // An address nobody typed makes no link.
    await line.dblclick({ position: { x: 60, y: 8 } })
    await page.keyboard.press(`${MOD}+Shift+k`)
    await expect(field(page)).toBeVisible()
    await page.locator('.cm-content .cm-line').first().click()
    await expect(field(page)).toHaveCount(0)
    expect((await read()).match(/#link/g)).toHaveLength(1)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a new project opens on its first sheet, ready to be written on', async () => {
  sandbox = await createSandbox()
  const made = join(sandbox.base, 'Neues Buch')
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_NEW_PROJECT: made } })
  try {
    await page.locator('[aria-haspopup="menu"]:has(.project-name)').click()
    await page.getByRole('menuitem', { name: 'Neues Projekt …' }).click()
    const content = page.locator('.cm-content')
    await expect(content).toBeFocused()
    await expect(content).toContainText('Schreib los.')
    await expect(page.locator('[role=option]')).toHaveCount(1)
    await page.keyboard.type('Der erste Satz.')
    await expect(content).not.toContainText('Schreib los.')
    await expect
      .poll(async () => {
        if (!existsSync(join(made, 'content'))) return []
        const names = await readdir(join(made, 'content'))
        return Promise.all(names.map((name) => readFile(join(made, 'content', name), 'utf8')))
      })
      .toEqual([expect.stringContaining('Der erste Satz.')])
  } finally {
    await app.close()
  }
})

test('the search lists the lines as they are read, and finds nothing in a hidden label', async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Belege und mehr <sec-belege>\n\nEin *Beleg* mit \\@ und `Beleg`.\n',
  })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    const bar = page.getByRole('search')
    await bar.getByRole('textbox', { name: 'Suchen', exact: true }).fill('Beleg')
    await bar.getByRole('button', { name: /^Suchen in:/ }).click()
    await page.getByRole('menuitem', { name: 'Projekt', exact: true }).click()
    const rows = bar
      .locator('.list section')
      .filter({ hasText: 'Belege und mehr' })
      .getByRole('button')
    await expect(rows).toHaveText([
      'Belege und mehr',
      'Ein Beleg mit @ und Beleg.',
      'Ein Beleg mit @ und Beleg.',
    ])
    // With Quelltext on the text is its source, the label too.
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect(rows).toHaveCount(4)
    await expect(rows.first()).toHaveText('= Belege und mehr <sec-belege>')
  } finally {
    await app.close()
  }
})

test('a menu of the status bar stands over the bar, and a wide table keeps to its pane', async () => {
  const wide = Array.from({ length: 8 }, (_, i) => `[Eine lange Spalte ${i}]`).join(', ')
  sandbox = await createSandbox({
    [SHEET]: `= Design\n\n${'Ein Satz, der länger ist als eine Zeile. '.repeat(6)}\n\n#table(\n  columns: 8,\n  ${wide},\n)\n`,
  })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.getByRole('button', { name: /^Absatz/ }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    const bar = (await page.getByRole('button', { name: /^Absatz/ }).boundingBox())!
    await expect
      .poll(async () => {
        const menu = await box(page, '[role=menu]')
        return menu.y + menu.height <= bar.y
      })
      .toBe(true)
    await page.keyboard.press('Escape')

    await page
      .locator('[role=option][data-path="methoden/auswertung.typ"]')
      .click({ modifiers: ['Alt'] })
    await expect(page.locator('.column.read .cm-content')).toBeVisible()
    const widths = () =>
      page.evaluate(() => {
        const pane = document.querySelector('.column:not(.read) .cm-scroller')!
        return pane.querySelector('.cm-content')!.getBoundingClientRect().width - pane.clientWidth
      })
    await expect.poll(widths).toBeLessThanOrEqual(1)
    await page.locator('.cm-table-block td').first().click()
    await expect(page.locator('.cm-table-toolbar')).toBeVisible()
    const pane = await box(page, '.column:not(.read) .cm-scroller')
    await expect
      .poll(async () => {
        const tools = await box(page, '.cm-table-toolbar')
        return tools.x >= pane.x && tools.x + tools.width <= pane.x + pane.width + 1
      })
      .toBe(true)
  } finally {
    await app.close()
  }
})
