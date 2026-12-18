import { rm } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD } from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ': '= Methoden\n\nText.\n\n== Design\n\nMehr.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

/** The items of a list or a bar that Tab comes to. */
const stops = (page: Page, items: string) =>
  page
    .locator(items)
    .evaluateAll((all) =>
      all.filter((e) => (e as HTMLElement).tabIndex >= 0 && !(e as HTMLButtonElement).disabled),
    )
    .then((list) => list.length)
const focusedName = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
const focusIn = (page: Page, selector: string) =>
  page.evaluate((s) => document.activeElement?.closest(s) != null, selector)

test('the toolbar is one Tab stop, and the arrow keys go from tool to tool', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const tools = '.toolbar button'
    await expect.poll(() => stops(page, tools)).toBe(1)
    const groups = page.locator('.toolbar').getByRole('button', { name: 'Gruppen', exact: true })
    await groups.focus()
    await page.keyboard.press('ArrowRight')
    expect(await focusedName(page)).toBe('Blätter')
    // Tools that are switched off now are passed over: nothing can be undone yet.
    await page.keyboard.press('ArrowRight')
    expect(await focusedName(page)).toBe('Überschrift')
    await page.keyboard.press('End')
    expect(await focusedName(page)).toBe('Seitenleiste')
    await page.keyboard.press('ArrowRight')
    expect(await focusedName(page)).toBe('Seitenleiste')
    await expect.poll(() => stops(page, tools)).toBe(1)
    // One Tab leaves it, and Shift+Tab comes back to the tool that had the focus last.
    await page.keyboard.press('Tab')
    expect(await focusIn(page, '.toolbar')).toBe(false)
    await page.keyboard.press('Shift+Tab')
    expect(await focusedName(page)).toBe('Seitenleiste')
    await page.keyboard.press('Home')
    expect(await focusedName(page)).toBe('Gruppen')
    // A tool still does its work from the keys.
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tree', { name: 'Gruppen' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('groups, sheets and the Titelei are one Tab stop each, at what is open or chosen', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const group = page.locator('[role=treeitem][data-path="methoden"]')
    await group.click()
    const rows = '[role=tree] [data-row]'
    const cards = '[role=listbox] [data-row]'
    await expect.poll(() => stops(page, rows)).toBe(1)
    await expect.poll(() => stops(page, cards)).toBe(1)
    await expect(group).toHaveAttribute('tabindex', '0')

    // From the group the arrow keys go up to the Titelei's row and back, and Home and End to the ends.
    await group.focus()
    await page.keyboard.press('Home')
    const titelei = page.locator('[role=treeitem]', { hasText: 'Titelei' }).first()
    await expect(titelei).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[role=treeitem]', { hasText: 'Alle Blätter' })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(titelei).toBeFocused()
    await page.keyboard.press('Enter')

    // The Titelei's cards and empty slots are one list as well.
    const slots = page.getByRole('region', { name: 'Titelei' }).locator('[data-row]')
    await expect(slots).toHaveCount(5)
    await expect
      .poll(() => slots.evaluateAll((all) => all.filter((e) => (e as HTMLElement).tabIndex >= 0)))
      .toHaveLength(1)
    await slots.first().focus()
    await page.keyboard.press('End')
    await expect(slots.last()).toBeFocused()

    // After the focus has left, the stop is the group that is chosen, not the row last visited.
    await group.click()
    await titelei.focus()
    await page.locator('.toolbar').getByRole('button', { name: 'Gruppen', exact: true }).focus()
    await expect(group).toHaveAttribute('tabindex', '0')
    await expect(titelei).toHaveAttribute('tabindex', '-1')
  } finally {
    await app.close()
  }
})

test('Tab comes to the card of the open sheet, and a name being typed keeps its arrow keys', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const card = page.locator('[role=option][data-path="methoden/design.typ"]')
    await expect(card).toHaveAttribute('tabindex', '0')
    await expect.poll(() => stops(page, '[role=listbox] [data-row]')).toBe(1)

    const group = page.locator('[role=treeitem][data-path="methoden"]')
    await group.focus()
    await page.keyboard.press('F2')
    const field = group.getByRole('textbox')
    await expect(field).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowDown')
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
  } finally {
    await app.close()
  }
})

test('the Gliederung is one Tab stop, at the open sheet, with arrow keys inside', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.keyboard.press(`${MOD}+3`)
    const rows = page.locator('.outline [data-row]')
    await expect.poll(() => stops(page, '.outline [data-row]')).toBe(1)
    const first = rows.filter({ hasText: 'Methoden' }).first()
    await expect(first).toHaveAttribute('tabindex', '0')
    await first.focus()
    await page.keyboard.press('ArrowDown')
    await expect(rows.filter({ hasText: 'Design' }).first()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(rows.first()).toBeFocused()
  } finally {
    await app.close()
  }
})

test('the pictures of the templates are one Tab stop, and the arrow keys go by line and column', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
    const dialog = page.getByRole('dialog', { name: 'Export und Vorlagen' })
    await dialog.getByRole('button', { name: 'Andere Vorlage' }).click()
    const cards = dialog.locator('.templates .card')
    await expect.poll(() => stops(page, '.templates .card')).toBe(1)
    // Tab comes to the one that is chosen.
    await expect(dialog.locator('.templates .card.selected')).toHaveJSProperty('tabIndex', 0)
    await cards.first().focus()
    await page.keyboard.press('ArrowRight')
    await expect(cards.nth(1)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const columns = await cards.evaluateAll(
      (all) =>
        all.filter((card) => (card as HTMLElement).offsetTop === (all[0] as HTMLElement).offsetTop)
          .length,
    )
    await expect(cards.nth(1 + columns)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(cards.nth(columns)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(cards.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(cards.last()).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a menu has a name, says which item the keys are on, and Tab closes it', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const opener = page.getByRole('button', { name: 'Projektmenü' })
    await opener.click()
    const menu = page.getByRole('menu', { name: 'Projektmenü' })
    await expect(menu).toBeFocused()
    // Nothing is marked when it opens.
    await expect(menu).not.toHaveAttribute('aria-activedescendant', /./)
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp']) {
      await page.keyboard.press(key)
      const id = await menu.getAttribute('aria-activedescendant')
      expect(id).not.toBeNull()
      await expect(menu.locator('.item.active')).toHaveAttribute('id', id!)
    }
    await page.keyboard.press('Tab')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(opener).toBeFocused()
  } finally {
    await app.close()
  }
})
