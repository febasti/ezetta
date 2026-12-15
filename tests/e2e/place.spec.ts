import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, fileText, launch, launchAt, MOD, TO_END, uncaughtErrors } from './helpers'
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
const tool = (page: Page, name: string) =>
  page.locator('.toolbar').getByRole('button', { name, exact: true })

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

test('a sheet keeps its undo history and its caret while another sheet is looked at', async () => {
  const { app, page } = await launchAt(sandbox, DESIGN)
  try {
    await text(page).click()
    await page.keyboard.press(TO_END)
    await page.keyboard.type('Neu getippt.')
    for (let n = 0; n < 4; n += 1) await page.keyboard.press('ArrowLeft')
    await expect.poll(fileText(join(sandbox.projectDir, 'content', DESIGN))).toContain('Neu getip')

    await card(page, AUSWERTUNG).click()
    await expect(text(page)).toContainText('Die Auswertung folgt')
    await card(page, DESIGN).click()
    await expect(text(page)).toContainText('Neu getippt.')

    // The caret is where it was left, and what was typed before can be taken back.
    await expect(tool(page, 'Zurück')).toBeEnabled()
    await page.keyboard.type('X')
    await expect(text(page)).toContainText('Neu getiXppt.')
    await page.keyboard.press(`${MOD}+z`)
    await page.keyboard.press(`${MOD}+z`)
    await expect(text(page)).not.toContainText('Neu geti')
    await expect.poll(() => read(`content/${DESIGN}`)).not.toContain('Neu geti')

    // A sheet whose file changed meanwhile starts anew: its history is of another text.
    await card(page, AUSWERTUNG).click()
    await expect(text(page)).toContainText('Die Auswertung folgt')
    await page.keyboard.type('Vorn. ')
    await expect.poll(fileText(join(sandbox.projectDir, 'content', AUSWERTUNG))).toContain('Vorn.')
    await card(page, DESIGN).click()
    await expect(text(page)).toContainText('Das Design der Studie')
    await writeFile(join(sandbox.projectDir, 'content', AUSWERTUNG), 'Von außen neu.\n')
    await card(page, AUSWERTUNG).click()
    await expect(text(page)).toContainText('Von außen neu.')
    await expect(tool(page, 'Zurück')).toBeDisabled()
  } finally {
    await app.close()
  }
})

test('a project opens where it was left: its sheet with the caret, or the group that was read', async () => {
  let { app, page } = await launchAt(sandbox, DESIGN)
  await text(page).click()
  await page.keyboard.press(TO_END)
  // Before "Übung." in the last line.
  await page.keyboard.press('ArrowLeft')
  for (let n = 0; n < 6; n += 1) await page.keyboard.press('ArrowLeft')
  await app.close()

  ;({ app, page } = await launch(sandbox))
  try {
    await expect(text(page)).toContainText('Das Design der Studie')
    await expect(text(page)).toBeFocused()
    await expect(group(page, 'methoden')).toHaveAttribute('aria-selected', 'true')
    await expect(card(page, DESIGN)).toHaveAttribute('aria-current', 'true')
    await page.keyboard.type('viel ')
    await expect.poll(() => read(`content/${DESIGN}`)).toContain('Öl und viel Übung.')

    // Left while a group was read: it is read again.
    await group(page, 'einleitung').click()
    await expect(flow(page)).toContainText('Die Größe der Stichprobe')
  } finally {
    await app.close()
  }
  ;({ app, page } = await launch(sandbox))
  try {
    await expect(flow(page)).toContainText('Die Größe der Stichprobe')
    await expect(group(page, 'einleitung')).toHaveAttribute('aria-selected', 'true')
  } finally {
    await app.close()
  }

  // A sheet that is gone meanwhile is left out: its group is read.
  ;({ app } = await launchAt(sandbox, AUSWERTUNG))
  await app.close()
  await rm(join(sandbox.projectDir, 'content', AUSWERTUNG))
  ;({ app, page } = await launch(sandbox))
  try {
    await expect(group(page, 'methoden')).toHaveAttribute('aria-selected', 'true')
    await expect(flow(page)).toContainText('Das Design der Studie')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
