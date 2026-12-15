import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt } from './helpers'
import type { Sandbox } from './helpers'

// Where the writer is: the card of the sheet in the editor, the place a project is left at, the
// place of a new sheet, and what a sheet keeps while another one is looked at.

const DESIGN = 'methoden/design.typ'
const AUSWERTUNG = 'methoden/auswertung.typ'
const EINLEITUNG = 'einleitung/einleitung.typ'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox()
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path: string) => readFile(join(sandbox.projectDir, path), 'utf8')
const group = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`)
const card = (page: Page, path: string) => page.locator(`[role=option][data-path="${path}"]`)
const text = (page: Page) => page.locator('.cm-editor:not([data-testid=flow] *) .cm-content')
const flow = (page: Page) => page.locator('[data-testid=flow] .cm-content')

/** The order list of a folder as the project file has it (a plain name stands without marks). */
async function order(folder: string): Promise<string[]> {
  const manifest = await read('project.toml')
  const line = manifest
    .split('\n')
    .find((l) => l.startsWith(`"${folder}" = [`) || l.startsWith(`${folder} = [`))
  if (line === undefined) return []
  return [...line.slice(line.indexOf('[')).matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
}

test('the card of the sheet in the editor is marked, whichever card is chosen and however the sheet was opened', async () => {
  const { app, page } = await launchAt(sandbox, DESIGN)
  try {
    await expect(card(page, DESIGN)).toHaveAttribute('aria-current', 'true')
    await expect(card(page, DESIGN)).toHaveClass(/\bopen\b/)
    // Its ground is the selection's, not the plain card's.
    const ground = (path: string) =>
      card(page, path).evaluate((element) => getComputedStyle(element).backgroundColor)
    expect(await ground(DESIGN)).not.toBe(await ground(AUSWERTUNG))

    // A right click chooses another card for its menu: the ring moves, the mark stays.
    await card(page, AUSWERTUNG).click({ button: 'right' })
    await expect(card(page, AUSWERTUNG)).toHaveAttribute('aria-selected', 'true')
    await expect(card(page, DESIGN)).toHaveAttribute('aria-selected', 'false')
    await expect(card(page, DESIGN)).toHaveAttribute('aria-current', 'true')
    await expect(card(page, AUSWERTUNG)).not.toHaveAttribute('aria-current', 'true')
    await page.keyboard.press('Escape')

    // A click into the continuous view opens that sheet: its card is the marked and chosen one.
    await group(page, 'methoden').click()
    await flow(page).locator('.cm-line', { hasText: 'Die Auswertung folgt' }).click()
    await expect(text(page)).toContainText('Die Auswertung folgt')
    await expect(card(page, AUSWERTUNG)).toHaveAttribute('aria-current', 'true')
    await expect(card(page, AUSWERTUNG)).toHaveAttribute('aria-selected', 'true')
    await expect(card(page, DESIGN)).not.toHaveAttribute('aria-current', 'true')

    // A heading of the outline in a sheet the list does not hold: back in the columns, the list
    // is one that holds it.
    await page
      .getByRole('region', { name: 'Gruppen' })
      .getByRole('button', { name: 'Gliederung', exact: true })
      .click()
    const outline = page.getByRole('region', { name: 'Gliederung' })
    await outline.locator('.outline [role=button]').filter({ hasText: 'Einleitung' }).click()
    await expect(text(page)).toContainText('Die Größe der Stichprobe')
    await outline.getByRole('button', { name: 'Gliederung ein-/ausblenden' }).click()
    await expect(card(page, EINLEITUNG)).toHaveAttribute('aria-current', 'true')
    await expect(card(page, EINLEITUNG)).toHaveAttribute('aria-selected', 'true')
  } finally {
    await app.close()
  }
})

test('a new sheet goes right behind the one in the editor, and without one to the end of the list, in sight', async () => {
  // A list longer than the column is high.
  const many = Object.fromEntries(
    Array.from({ length: 16 }, (_, n) => [
      `content/einleitung/x${String(n).padStart(2, '0')}.typ`,
      `Ein Blatt mit der Nummer ${n}, das zwei Zeilen im Kasten füllt, damit die Liste lang wird.\n`,
    ]),
  )
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox(many)
  const { app, page } = await launch(sandbox)
  try {
    // "Alle Blätter", no sheet open: the new one is the last of the top level, and its card shows.
    await page.getByRole('button', { name: 'Neues Blatt' }).click()
    const last = page.locator('[role=option][data-path^="s-"]')
    await expect(last).toHaveCount(1)
    await expect(last).toBeInViewport()
    await expect(last).toHaveAttribute('aria-current', 'true')
    await expect.poll(async () => (await order('')).at(-1)).toMatch(/^s-[a-z0-9]{6}\.typ$/)

    // With a sheet in the editor the new one stands right behind it, in its folder, and the list
    // stays the one it was.
    await card(page, DESIGN).click()
    await expect(text(page)).toContainText('Das Design der Studie')
    await page.getByRole('button', { name: 'Neues Blatt' }).click()
    const behind = page.locator('[role=option][data-path^="methoden/s-"]')
    await expect(behind).toHaveCount(1)
    await expect(behind).toHaveAttribute('aria-current', 'true')
    await expect
      .poll(() => order('methoden'))
      .toEqual([
        'design.typ',
        expect.stringMatching(/^s-[a-z0-9]{6}\.typ$/),
        'daten',
        'auswertung.typ',
      ])
    await expect(group(page, '')).toHaveAttribute('aria-selected', 'true')
    await expect(text(page)).toBeFocused()
  } finally {
    await app.close()
  }
})
