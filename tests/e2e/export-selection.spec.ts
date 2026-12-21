import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, MOD, openSheet, TYPST } from './helpers'
import type { Sandbox } from './helpers'

// The export runs the real Typst compiler (`brew install typst`).
test.skip(!TYPST, 'Typst is not installed')
test.describe.configure({ timeout: 90_000 })

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ': '= Design <sec-design>\n\nEin Text mit /* offen */ Kommentar.\n',
    'content/methoden/auswertung.typ':
      '= Auswertung\n\nSiehe @sec-design und @sec-einleitung.#footnote[Eine Note.]\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const target = () => join(sandbox.base, 'Teil.pdf')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })
const row = (page: Page, path: string) => page.locator(`[role=option][data-path="${path}"]`)
const build = (path: string) => readFile(join(sandbox.projectDir, '_build', path), 'utf8')

test('exports the sheets chosen in the sidebar, with the numbers of the whole document', async () => {
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_EXPORT: target() } })
  try {
    await openSheet(page, 'methoden/design.typ')
    // One sheet: its own menu offers it alone.
    await row(page, 'methoden/auswertung.typ').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Blatt exportieren › Als PDF …' }).click()
    await expect(dialog(page)).toBeVisible()
    await expect(dialog(page)).toContainText('1 ausgewähltes Blatt')
    // What is open is counted in that sheet only: the comment is in another.
    await expect(dialog(page)).toContainText('Nichts Offenes')
    // The front matter is left out, and its options are not offered while it is.
    const front = dialog(page).getByRole('checkbox', { name: 'Titelei und Verzeichnisse' })
    await expect(front).not.toBeChecked()
    await expect(dialog(page).locator('#export-option-title_place')).toHaveCount(0)

    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page)).toContainText('PDF gespeichert', { timeout: 60_000 })
    const pdf = await readFile(target())
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    // Only that sheet is printed, after the counters of the four before it, and its references to
    // them are what the whole document would say.
    const main = await build('main.typ')
    expect(main).toContain(
      '#{ counter(heading).step(level: 1); counter(heading).step(level: 1); counter(footnote).update(n => n + 1); counter("marginalia-note").update(n => n + 1) }\n#include "content/methoden/auswertung.typ"',
    )
    expect(main).not.toContain('design.typ')
    expect(await build('content/methoden/auswertung.typ')).toContain(
      'Siehe Abschnitt 2 und Abschnitt 1.',
    )

    // With the front matter, its options are there again.
    await front.check()
    await expect(dialog(page).locator('#export-option-title_place')).toBeVisible()
    // And back to the whole project: the comment in the other sheet counts again.
    await dialog(page).getByRole('button', { name: 'Ganzes Projekt exportieren' }).click()
    await expect(dialog(page)).not.toContainText('ausgewähltes Blatt')
    await expect(dialog(page)).toContainText(/Kommentar\s*Design, Zeile 3/)
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()

    // Several sheets chosen with Cmd (the right click chose the second one): the menu offers the selection.
    await row(page, 'methoden/design.typ').click({ modifiers: [MOD] })
    await row(page, 'methoden/auswertung.typ').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Auswahl exportieren › Als PDF …' }).click()
    await expect(dialog(page)).toContainText('2 ausgewählte Blätter')
    await expect(dialog(page)).toContainText(/Kommentar\s*Design, Zeile 3/)
    // The project menu exports the whole project, whatever was chosen before.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
    await expect(dialog(page)).toBeVisible()
    await expect(dialog(page)).not.toContainText('ausgewählte Blätter')
  } finally {
    await app.close()
  }
})

test('offers no export for a scrapsheet', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden/design.typ')
    const sheet = row(page, 'methoden/auswertung.typ')
    await sheet.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Als Notizblatt markieren' }).click()
    await expect(sheet).toHaveClass(/scratch/)
    await sheet.click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Als Schreibblatt markieren' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /exportieren/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
  } finally {
    await app.close()
  }
})
