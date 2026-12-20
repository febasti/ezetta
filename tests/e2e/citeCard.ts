import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/** The card a citation is composed in, for the tests of every place that opens it. */

export const card = (page: Page): Locator => page.getByRole('dialog', { name: 'Beleg bearbeiten' })
/** The works of the citation as chips, and the names on them. */
export const works = (page: Page): Locator => card(page).locator('.cm-cite-work')
export const names = (page: Page): Locator => card(page).locator('.cm-cite-name')
/** The blank of a work without a place; a press on it begins the place. */
export const blank = (page: Page, index = 0): Locator =>
  works(page).nth(index).locator('.cm-cite-blank')
/** The kind of place in a work's chip, which opens the menu of kinds. */
export const kind = (page: Page, index = 0): Locator =>
  works(page).nth(index).locator('.cm-cite-kind')
/** The works found, with what stands under them ("Beleg fehlt"). */
export const results = (page: Page): Locator => card(page).getByRole('listbox').getByRole('option')
export const chosen = (page: Page): Locator => card(page).locator('.cm-cite-work.chosen')
export const checkButton = (page: Page): Locator =>
  card(page).getByRole('button', { name: 'Zu prüfen' })
export const removeButton = (page: Page): Locator =>
  card(page).getByRole('button', { name: 'Werk entfernen' })
export const formButton = (page: Page): Locator => card(page).locator('.cm-cite-form')

/**
 * The line as it is read, each work in brackets: `vgl. [Smith 2020 S. 7] und [Jones 2019]`. The
 * spaces that only the look makes (around a chip, in it) count as one.
 */
export const line = (page: Page): Promise<string> =>
  card(page)
    .locator('.cm-cite-line .cm-line')
    .evaluate((shown) => {
      const copy = shown.cloneNode(true) as Element
      for (const hint of Array.from(copy.querySelectorAll('.cm-cite-ghost'))) hint.remove()
      for (const word of Array.from(copy.querySelectorAll('.cm-cite-kind'))) word.prepend(' ')
      for (const word of Array.from(copy.querySelectorAll('.cm-cite-kind'))) word.append(' ')
      for (const place of Array.from(copy.querySelectorAll('.cm-cite-place'))) place.prepend(' ')
      for (const work of Array.from(copy.querySelectorAll('.cm-cite-work'))) {
        work.prepend(' [')
        work.append('] ')
      }
      return (copy.textContent ?? '')
        .replace(/[\u200b\ufeff\u2060]/g, '')
        .replace(/\s+/g, ' ')
        .replace(/ (?=[\],;])/g, '')
        .trim()
    })

export async function expectLine(page: Page, text: string): Promise<void> {
  await expect.poll(() => line(page)).toBe(text)
}

/** Chooses an item of the menu that is open (the tests draw the system's menus in the page). */
export async function chooseItem(page: Page, name: string): Promise<void> {
  await page.getByRole('menu').getByRole('menuitem', { name, exact: true }).click()
}
export async function chooseForm(page: Page, name: string): Promise<void> {
  await formButton(page).click()
  await chooseItem(page, name)
}
