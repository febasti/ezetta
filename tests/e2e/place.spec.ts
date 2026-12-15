import { rm } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt } from './helpers'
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

const group = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`)
const card = (page: Page, path: string) => page.locator(`[role=option][data-path="${path}"]`)
const text = (page: Page) => page.locator('.cm-editor:not([data-testid=flow] *) .cm-content')
const flow = (page: Page) => page.locator('[data-testid=flow] .cm-content')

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
