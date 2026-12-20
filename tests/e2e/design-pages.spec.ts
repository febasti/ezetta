import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, POINTER, TYPST, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

// The pages are made by the real Typst compiler (`brew install typst`).
test.skip(!TYPST, 'Typst is not installed')
test.describe.configure({ timeout: 90_000 })

const SHEET = 'content/methoden/design.typ'
let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: [
      '= Design',
      '',
      'Das Design der Studie ist qualitativ, und dieser Absatz ist lang genug für eine zweite Zeile auf der Seite.',
      '',
      '== Vorgehen',
      '',
      'Ein Satz darunter.',
      '',
      '#figure(',
      '  table(',
      '    columns: 2,',
      '    table.header[Gruppe][Anteil],',
      '    [Kontrolle], [40 %],',
      '    [Versuch], [60 %],',
      '  ),',
      '  caption: [Werte],',
      ') <tbl-werte>',
      '',
    ].join('\n'),
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })
const style = (id: string) =>
  readFile(join(sandbox.userData, 'templates', id, 'style.toml'), 'utf8').catch(() => '')
const list = (page: Page) => dialog(page).getByRole('navigation', { name: 'Elemente' })

/** Opens the design of a copy of the template, with the pages made. */
async function design(page: Page, name: string) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  await dialog(page).getByRole('radio', { name: 'Gestaltung' }).click()
  await dialog(page).getByRole('button', { name: 'Kopie anlegen …' }).click()
  const prompt = page.getByRole('dialog', { name: 'Kopie anlegen' })
  await prompt.getByLabel('Name der Vorlage').fill(name)
  await prompt.getByRole('button', { name: /^(Anlegen|Umbenennen|Hinzufügen)$/ }).click()
  await expect(dialog(page).getByText('Zeig auf die Seite')).toBeVisible()
  await expect(dialog(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
}
/** Chooses an element or a part in the list, opening the row it is folded under. */
async function choose(page: Page, key: string, under?: string) {
  if (under) await list(page).locator(`[data-row="${under}"] .arrow`).click()
  await list(page).locator(`[data-row="${key}"]`).click()
}

test(
  'what is under the pointer is named beside the paper, and a click opens its values',
  POINTER,
  async () => {
    const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
    const errors = uncaughtErrors(page)
    try {
      await design(page, 'Klicken')
      // The header of the table, from the list: its part of the table's column comes to the top.
      await choose(page, 'table/head', 'table')
      const heading = dialog(page).getByRole('heading', { level: 3 })
      await expect(heading).toHaveText('Tabelle')
      const name = dialog(page).locator('.overlay .name.strong')
      await expect(name).toHaveText('Tabelle: Kopfzeile')
      await expect(name).toBeInViewport()
      await expect(dialog(page).locator('#prop-table-header_bold')).toBeInViewport()

      // The caption over it, on the page: named while the pointer is on it, opened by a click.
      const paper = dialog(page)
        .locator('[data-paper]')
        .filter({ has: page.locator('.name.strong') })
      const box = (await paper.boundingBox())!
      const row = (await name.boundingBox())!
      const at = { x: box.x + box.width / 2, y: row.y - 10 }
      const pointed = dialog(page).locator('.overlay .name:not(.strong)')
      await expect
        .poll(async () => {
          at.y -= 3
          await page.mouse.move(at.x, at.y)
          return (await pointed.count()) > 0 ? pointed.textContent() : null
        })
        .toBe('Tabelle: Beschriftung')
      await page.mouse.click(at.x, at.y)
      await expect(name).toHaveText('Tabelle: Beschriftung')
      await expect(heading).toHaveText('Tabelle')
      await expect(dialog(page).locator('#prop-table_caption-caption_gap')).toBeAttached()

      // In the margin it is the paper: the margins.
      await page.mouse.click(box.x + 12, at.y)
      await expect(heading).toHaveText('Ränder und Spalten')
      expect(errors).toEqual([])
    } finally {
      await app.close()
    }
  },
)

test('a distance is measured on the page and can be dragged, as one change', POINTER, async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await design(page, 'Ziehen')
    await choose(page, 'heading_2', 'heading')
    const field = dialog(page).locator('#prop-heading_2-above')
    await expect(field).toHaveValue('2')
    // Beside the field stands how long it is on the paper, which the page says too.
    const row = dialog(page).locator('[data-row="heading_2.above"]')
    const real = (await row.locator('.real').textContent())!.trim()
    expect(real).toMatch(/^\d+(,\d+)? (mm|cm)$/)
    const measure = dialog(page).locator('[data-measure="heading_2.above"]')
    await expect(measure).toBeVisible()
    await expect(measure).toContainText(real)
    // Pointing at the row marks the distance on the page, and pointing there lights the row up.
    await row.locator('label').hover()
    await expect(measure).toHaveClass(/hot/)
    await expect(dialog(page).locator('.overlay .band')).toBeVisible()
    await dialog(page).locator('[data-measure="heading_2.below"]').hover()
    await expect(dialog(page).locator('[data-row="heading_2.below"]')).toHaveClass(/lit/)

    const pages = dialog(page).locator('img.page')
    const sources = () => pages.evaluateAll((all) => all.map((img) => img.getAttribute('src')))
    const before = await sources()
    const box = (await measure.boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x, from.y + 5 * i)
    // The measure and the field follow the hand at once.
    await expect.poll(() => field.inputValue()).not.toBe('2')
    const dragged = (await measure.boundingBox())!
    expect(dragged.height - box.height).toBeGreaterThan(36)
    expect(dragged.height - box.height).toBeLessThan(44)
    await page.mouse.up()
    const value = (await field.inputValue()).replace(',', '.')
    await expect.poll(() => style('ziehen')).toContain(`above = "${value}em"`)
    // The pages follow; a page the change does not reach keeps its picture.
    await expect.poll(sources, { timeout: 30_000 }).not.toEqual(before)
    expect((await sources())[0]).toBe(before[0])

    // However far it was dragged, it is one change to take back.
    await page.keyboard.press(`${MOD}+z`)
    await expect(field).toHaveValue('2')
    await expect.poll(() => style('ziehen')).not.toContain('above')
  } finally {
    await app.close()
  }
})

test('an unset length says how long it is and steps on from there', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await design(page, 'Schritt')
    // The text has no list: the sample shows one, and says so.
    await choose(page, 'list')
    await expect(dialog(page).getByText('deshalb siehst du die Musterseite')).toBeVisible({
      timeout: 30_000,
    })
    await expect(dialog(page).getByRole('radio', { name: 'Musterseite' })).toBeChecked()
    const row = dialog(page).locator('[data-row="list.item_spacing"]')
    const field = row.locator('input')
    await expect(field).toHaveValue('')
    await expect(field).toHaveAttribute('placeholder', 'auto')
    await expect(row.locator('.real')).toHaveText(/^\d+(,\d+)? mm$/)
    await field.focus()
    await page.keyboard.press('ArrowUp')
    // One step more than what it is now, not one step from nothing.
    await expect.poll(() => field.inputValue()).toMatch(/^0,[45]$/)

    // An element the text has brings the writer's own pages back.
    await dialog(page).getByRole('button', { name: 'Alle Elemente' }).click()
    await choose(page, 'body')
    await expect(dialog(page).getByRole('radio', { name: 'Dein Text' })).toBeChecked()
    await expect(dialog(page).getByText('deshalb siehst du die Musterseite')).toHaveCount(0)
    // The document's half never shows the sample.
    await dialog(page).getByRole('radio', { name: 'Musterseite' }).click()
    await dialog(page).getByRole('radio', { name: 'Dokument' }).click()
    await dialog(page).getByRole('radio', { name: 'Gestaltung' }).click()
    await expect(dialog(page).getByRole('radio', { name: 'Dein Text' })).toBeChecked()
  } finally {
    await app.close()
  }
})

test('the three places of a header stand beside each other, and the pages follow the choice', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await design(page, 'Kopf')
    await choose(page, 'footer')
    const places = dialog(page).getByRole('group', { name: 'Was in der Zeile steht' })
    const boxes = await places
      .locator('select')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect()))
    expect(boxes).toHaveLength(3)
    expect(new Set(boxes.map((b) => b.top)).size).toBe(1)
    await places.getByLabel('Links', { exact: true }).selectOption({ label: 'Titel der Arbeit' })
    await expect.poll(() => style('kopf')).toContain('slot_left = "title"')
    // Pointing at a place marks what stands there on the page.
    await places.getByLabel('Links', { exact: true }).hover()
    await expect(dialog(page).locator('.overlay .tint').first()).toBeVisible({ timeout: 30_000 })
  } finally {
    await app.close()
  }
})

test('a level of heading is put beside the text, and its column gets a width', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  const errors = uncaughtErrors(page)
  try {
    await design(page, 'Daneben')
    // With every heading above the text there is no column to set.
    await choose(page, 'heading')
    await expect(dialog(page).locator('#prop-heading-heading_place')).toHaveValue('above')
    await expect(dialog(page).locator('#prop-heading-heading_column')).toHaveCount(0)

    await dialog(page).getByRole('button', { name: 'Alle Elemente' }).click()
    await choose(page, 'heading_2', 'heading')
    await expect(dialog(page).locator('#prop-heading_2-below')).toBeAttached()
    await dialog(page).locator('#prop-heading_2-heading_place').selectOption('beside')
    await expect.poll(() => style('daneben')).toContain('heading_place = "beside"')
    // Nothing stands under a heading beside the text, so there is no space to set there.
    await expect(dialog(page).locator('#prop-heading_2-below')).toHaveCount(0)
    // On the page it stands in its column, level with its text.
    const name = dialog(page).locator('.overlay .name.strong')
    await expect(name).toHaveText('Überschrift 2')

    // All headings together have the column now; their own places differ.
    await dialog(page).getByRole('button', { name: 'Alle Elemente' }).click()
    await choose(page, 'heading')
    await expect(dialog(page).locator('#prop-heading-heading_place')).toHaveValue('')
    const width = dialog(page).locator('#prop-heading-heading_column')
    await expect(width).toBeVisible()
    await width.fill('25%')
    await width.press('Enter')
    await expect.poll(() => style('daneben')).toContain('heading_column = "25%"')
    await expect(dialog(page).locator('[data-row="heading.heading_column"] .real')).toHaveText(
      '5,25 cm',
    )
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
