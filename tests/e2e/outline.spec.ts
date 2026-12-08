import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, TO_END } from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ':
      '= Methoden\n\nText.\n\n== Design\n\nMehr.\n\n==== Zu tief\n\nNoch mehr.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

/** The switch at the top of the sidebar (beside + of the groups column). */
const toggle = (page: Page) =>
  page
    .getByRole('region', { name: 'Gruppen' })
    .getByRole('button', { name: 'Gliederung', exact: true })
const pane = (page: Page) => page.getByRole('region', { name: 'Gliederung' })

test('the Gliederung lists the headings of the project, numbered, and a click opens the sheet there', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await toggle(page).click()
    // It takes the place of the two columns.
    await expect(page.getByRole('tree', { name: /Gruppen/ })).toHaveCount(0)
    await expect(pane(page)).toBeVisible()

    // The headings in export order, numbered as the export's template does, each with its level.
    const rows = pane(page).locator('.outline [role=button]')
    await expect(rows.filter({ hasText: 'Methoden' }).first()).toContainText('2')
    await expect(rows.filter({ hasText: 'Design' }).first()).toContainText('2.1')
    // A heading that skips a level is flagged, and the header counts it.
    const deep = rows.filter({ hasText: 'Zu tief' })
    await expect(deep.locator('[aria-label^="Ebene übersprungen"]')).toHaveCount(1)
    await expect(pane(page)).toContainText('1 übersprungene Ebene')

    // A click opens the sheet with the cursor on the heading's line.
    await rows.filter({ hasText: 'Design' }).first().click()
    await expect(page.locator('.cm-content')).toContainText('Design')
    await expect
      .poll(() =>
        page.evaluate(() => {
          const node = window.getSelection()?.anchorNode
          const element = node instanceof Element ? node : node?.parentElement
          return element?.closest('.cm-line')?.textContent ?? ''
        }),
      )
      .toContain('Design')

    // The groups button brings the columns back.
    await page.locator('.toolbar').getByRole('button', { name: 'Gruppen', exact: true }).click()
    await expect(pane(page)).toHaveCount(0)
    await expect(toggle(page)).toBeVisible()
    // Cmd+3 switches it too, and its close button goes back.
    await page.keyboard.press(`${MOD}+3`)
    await expect(pane(page)).toBeVisible()
    await pane(page).getByRole('button', { name: 'Gliederung ein-/ausblenden' }).click()
    await expect(pane(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a click on a heading of the open sheet keeps what was typed and its undo history', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_END)
    await page.keyboard.type('Neu getippt.')
    await toggle(page).click()
    await pane(page).locator('.outline [role=button]').filter({ hasText: 'Design' }).first().click()
    // The caret is on the heading's line, in the same editor: the typed words are there,
    await expect
      .poll(() =>
        page.evaluate(() => {
          const node = window.getSelection()?.anchorNode
          const element = node instanceof Element ? node : node?.parentElement
          return element?.closest('.cm-line')?.textContent ?? ''
        }),
      )
      .toContain('Design')
    await expect(page.locator('.cm-content')).toContainText('Neu getippt.')
    // and they can still be taken back.
    await page.keyboard.press(`${MOD}+z`)
    await expect(page.locator('.cm-content')).not.toContainText('Neu getippt.')
    await expect(page.locator('.cm-content')).toContainText('Noch mehr.')
  } finally {
    await app.close()
  }
})

test('a heading of a sheet with Windows line endings opens at its own line', async () => {
  // The headings are found in the file's text, where each line ending is two characters; the
  // editor counts one.
  const lines = ['= Methoden', 'A', 'B', 'C', 'D', 'E', 'F', '== Ziel', 'Ende des Abschnitts.', '']
  await writeFile(join(sandbox.projectDir, 'content/methoden/design.typ'), lines.join('\r\n\r\n'))
  const { app, page } = await launch(sandbox)
  try {
    await toggle(page).click()
    await pane(page).locator('.outline [role=button]').filter({ hasText: 'Ziel' }).first().click()
    await expect(page.locator('.cm-content')).toContainText('Ende des Abschnitts.')
    await expect
      .poll(() =>
        page.evaluate(() => {
          const node = window.getSelection()?.anchorNode
          const element = node instanceof Element ? node : node?.parentElement
          return element?.closest('.cm-line')?.textContent ?? ''
        }),
      )
      .toContain('Ziel')
  } finally {
    await app.close()
  }
})
