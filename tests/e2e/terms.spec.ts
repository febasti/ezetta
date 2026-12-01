import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, fileText, launchAt, pastMenuGuard } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `= Methoden

Ein Absatz davor.

/ Validität: Die Gültigkeit einer Messung.
/ Reliabilität: Die Zuverlässigkeit einer Messung.

Ein Absatz danach.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const saved = () => fileText(join(sandbox.projectDir, SHEET))
const open = () => launchAt(sandbox, 'methoden/design.typ')
const line = (page: Page, text: string) => page.locator('.cm-content .cm-line', { hasText: text })
/** The terms of the items, each as it reads (a term may be drawn in pieces). */
const terms = (page: Page) => (): Promise<string[]> =>
  page.locator('.cm-content .cm-line.cm-term').evaluateAll((els) =>
    els.map((el) =>
      Array.from(el.querySelectorAll('.cm-term-name:not(.cm-term-placeholder)'))
        .map((name) => name.textContent)
        .join(''),
    ),
  )
/** Puts the caret at the end of the line with `text`. */
async function clickEnd(page: Page, text: string): Promise<void> {
  const box = (await line(page, text).boundingBox())!
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
}

test('a term list shows its terms in bold with their descriptions, without the slash and the colon', async () => {
  const { app, page } = await open()
  try {
    await expect(page.locator('.cm-content .cm-line.cm-term')).toHaveCount(2)
    await expect.poll(terms(page)).toEqual(['Validität', 'Reliabilität'])
    // Neither the slash nor the colon is drawn: a space stands between the two parts.
    await expect(line(page, 'Validität')).toHaveText('ValiditätDie Gültigkeit einer Messung.')
    const first = await line(page, 'Validität').evaluate((el) => {
      const name = el.querySelector('.cm-term-name')!
      const gap = el.querySelector('.cm-term-gap')!
      return {
        weight: Number(getComputedStyle(name).fontWeight),
        gap: gap.getBoundingClientRect().width,
        left: name.getBoundingClientRect().left - el.getBoundingClientRect().left,
      }
    })
    expect(first.weight).toBeGreaterThanOrEqual(600)
    expect(first.gap).toBeGreaterThan(4)
    // The term stands at the left edge of the text; the rows after the first are indented.
    expect(Math.abs(first.left)).toBeLessThan(1)
    // The style of the paragraph is the list's.
    await clickEnd(page, 'Reliabilität')
    await expect(page.getByRole('button', { name: /Absatz: Begriffsliste/ })).toBeVisible()
    // With Quelltext on, the items are lines as written.
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect(line(page, 'Validität')).toHaveText('/ Validität: Die Gültigkeit einer Messung.')
  } finally {
    await app.close()
  }
})

test('the slash menu starts a term list, and the keys go from the term to its description and on', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'Ein Absatz danach.')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/begr')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu.getByRole('option')).toHaveCount(1)
    await expect(menu.getByRole('option')).toContainText('Begriffsliste')
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    // A new item says what goes where, and the caret stands in its term.
    await expect(page.locator('.cm-term-placeholder')).toHaveText(['Begriff', 'Erklärung'])
    // "Term: " as it is written: the colon and the space behind it lead on to the description.
    await page.keyboard.type('Objektivität: unabhängig von der Person, um 12:30')
    await expect.poll(terms(page)).toEqual(['Validität', 'Reliabilität', 'Objektivität'])
    // Enter in the description starts the next item; a colon in a term is one of its words, and
    // Tab leads on.
    await page.keyboard.press('Enter')
    await page.keyboard.type('Zeit 12:30')
    await page.keyboard.press('Tab')
    await page.keyboard.type('eine Uhrzeit')
    await expect.poll(async () => (await terms(page)()).at(-1)).toBe('Zeit 12:30')
    // Enter in the term leads on too, and Enter in an item without a word ends the list.
    await page.keyboard.press('Enter')
    await page.keyboard.type('Kurz')
    await page.keyboard.press('Enter')
    await page.keyboard.type('und knapp')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Weiter im Text.')
    await expect
      .poll(saved())
      .toContain(
        'Ein Absatz danach.\n\n/ Objektivität: unabhängig von der Person, um 12:30\n/ Zeit 12\\:30: eine Uhrzeit\n/ Kurz: und knapp\n\nWeiter im Text.',
      )
    await expect(line(page, 'Weiter im Text.')).not.toHaveClass(/cm-term/)
  } finally {
    await app.close()
  }
})

test('a slash and a space typed at the start of a line start an item, and an item keeps its colon', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'Ein Absatz danach.')
    await page.keyboard.press('Enter')
    // The slash opens the menu, and the space closes it: no item of the menu has one.
    await page.keyboard.type('/ ')
    await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0)
    await expect(page.locator('.cm-term-placeholder')).toHaveText(['Begriff', 'Erklärung'])
    await page.keyboard.type('Von Hand')
    await page.keyboard.press('Tab')
    await page.keyboard.type('gut')
    await expect.poll(saved()).toContain('\n/ Von Hand: gut')
    // Backspace at the start of the description steps over the colon into the term.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('!')
    await expect.poll(saved()).toContain('\n/ Von Hand!: ')
    // A selection over both parts, deleted: the colon stays, and the item is still one.
    await page.keyboard.press('Tab')
    await page.keyboard.type('gut')
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Backspace')
    await expect.poll(async () => (await terms(page)()).at(-1)).toBe('Von Han')
    await expect.poll(saved()).toMatch(/\n\/ Von Han:\s*$/)
    // Backspace at the start of the term makes the item text again.
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await expect(line(page, 'Von Han')).not.toHaveClass(/cm-term/)
    await expect.poll(saved()).toMatch(/\nVon Han\s*$/)
  } finally {
    await app.close()
  }
})

test('the list menu of the toolbar makes a line an item of a term list, and text again', async () => {
  const { app, page } = await open()
  try {
    const choose = async (): Promise<void> => {
      await page.locator('.toolbar').getByRole('button', { name: 'Liste' }).click()
      await pastMenuGuard(page)
      await page.getByRole('menuitem', { name: 'Begriffsliste' }).click()
    }
    await clickEnd(page, 'Ein Absatz davor.')
    await choose()
    // The words of the line are the term, and the caret goes on in the description.
    await expect.poll(async () => (await terms(page)())[0]).toBe('Ein Absatz davor.')
    await page.keyboard.type('und seine Erklärung')
    await expect.poll(saved()).toContain('\n/ Ein Absatz davor.: und seine Erklärung\n')
    // Chosen again, the item is text: the colon stays as the colon it reads as.
    await choose()
    await expect.poll(saved()).toContain('\nEin Absatz davor.: und seine Erklärung\n')
    await expect(line(page, 'Ein Absatz davor.')).not.toHaveClass(/cm-term/)
  } finally {
    await app.close()
  }
})
