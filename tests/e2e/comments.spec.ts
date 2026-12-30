import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { AUTOSAVE_SETTLE_MS, createSandbox, launchAt, MOD, quietFor } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `Die Studie folgt einem qualitativen Design. /* Begründung nachtragen */ Die Stichprobe war zielgerichtet.#footnote[Auswahlkriterien: Erfahrung, Alter.]

Ein zweiter Absatz./* Zahl prüfen */ Und ein Wort mehr.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')

const pills = (page: Page) => page.locator('.cm-content .cm-comment-pill')
const symbols = (page: Page) => page.locator('.cm-content .cm-comment-marker')
const cards = (page: Page) => page.locator('.cm-comment-card')
const field = (page: Page) => page.locator('.cm-comment-card.editing textarea')
const tool = (page: Page, name: string) =>
  page.locator('.toolbar').getByRole('button', { name, exact: true })

/** Where comments are shown is set in the settings window, on the page "Text und Ansicht". */
async function showComments(page: Page, where: 'Im Text' | 'Am Rand'): Promise<void> {
  await page.keyboard.press(`${MOD}+,`)
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
  await dialog.getByRole('tab', { name: 'Text und Ansicht' }).click()
  await dialog
    .getByRole('radiogroup', { name: 'Kommentare' })
    .getByRole('radio', { name: where })
    .click()
  await dialog.getByRole('button', { name: 'Schließen' }).click()
  await expect(dialog).toHaveCount(0)
}

test('comments are in the text, or beside it with a symbol at their place', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    // In the text, as they come: two pills, and the margin holds the footnote alone.
    await expect(pills(page)).toHaveCount(2)
    await expect(symbols(page)).toHaveCount(0)
    await expect(cards(page)).toHaveCount(0)

    await showComments(page, 'Am Rand')
    await expect(pills(page)).toHaveCount(0)
    await expect(symbols(page)).toHaveCount(2)
    await expect(cards(page)).toHaveText(['Begründung nachtragen', 'Zahl prüfen'])
    const text = await page.locator('.cm-content').innerText()
    expect(text).not.toContain('Begründung nachtragen')
    expect(text).not.toContain('/*')

    // The cards stand right of the text with the footnote's, in the order of their places, and
    // none covers another.
    const boxes = await page
      .locator('.cm-note-card')
      .evaluateAll((els) =>
        els
          .map((el) => ({ box: el.getBoundingClientRect(), text: el.textContent ?? '' }))
          .sort((a, b) => a.box.top - b.box.top),
      )
    expect(boxes.map((b) => b.text.includes('Auswahlkriterien'))).toEqual([false, true, false])
    const lineRight = await page
      .locator('.cm-content .cm-line')
      .first()
      .evaluate((el) => el.getBoundingClientRect().right)
    for (const { box } of boxes) expect(box.left).toBeGreaterThan(lineRight)
    for (let i = 1; i < boxes.length; i += 1)
      expect(boxes[i]!.box.top).toBeGreaterThanOrEqual(boxes[i - 1]!.box.bottom)
    // The first card is level with its symbol.
    const symbolTop = await symbols(page)
      .first()
      .evaluate((el) => el.getBoundingClientRect().top)
    expect(Math.abs(boxes[0]!.box.top - symbolTop)).toBeLessThan(12)

    // Nothing of this is written: the file is as it was.
    expect(await read()).toBe(SAMPLE)

    // The choice is kept, and can be taken back.
    await showComments(page, 'Im Text')
    await expect(pills(page)).toHaveCount(2)
    await expect(cards(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a comment beside the text is written in its card', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await showComments(page, 'Am Rand')
    // A click on the symbol opens the card; so does a click on the card.
    await symbols(page).first().click()
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('Begründung nachtragen')
    await expect(symbols(page).first()).toHaveClass(/active/)
    await page.keyboard.type(' (Kapitel 2)')
    await expect.poll(read).toContain('/* Begründung nachtragen (Kapitel 2) */ Die Stichprobe')
    // Undo in the field takes back what was typed in the document.
    await page.keyboard.press(`${MOD}+z`)
    await expect(field(page)).not.toHaveValue('Begründung nachtragen (Kapitel 2)')
    await page.keyboard.press(`${MOD}+Shift+z`)
    await expect(field(page)).toHaveValue('Begründung nachtragen (Kapitel 2)')
    // Enter ends the writing, and the caret is back in the text after the comment's place.
    await page.keyboard.press('Enter')
    await expect(field(page)).toHaveCount(0)
    await expect(cards(page).first()).toHaveText('Begründung nachtragen (Kapitel 2)')
    await page.keyboard.type('X')
    await expect.poll(read).toContain('(Kapitel 2) */X Die Stichprobe')

    await cards(page).nth(1).click()
    await expect(field(page)).toHaveValue('Zahl prüfen')
    // What would end the comment early is pulled apart.
    await field(page).fill('Zahl */ prüfen')
    await expect.poll(read).toContain('Absatz./* Zahl * / prüfen */ Und')
    await page.keyboard.press('Escape')
    await expect(field(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a new comment beside the text opens its card, and one left empty is gone', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await showComments(page, 'Am Rand')
    await page.locator('.cm-content').getByText('Und ein Wort mehr.').click()
    await page.keyboard.press('End')
    await tool(page, 'Kommentar').click()
    await expect(cards(page)).toHaveCount(3)
    await expect(field(page)).toBeFocused()
    await page.keyboard.type('Schluss fehlt')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Und ein Wort mehr./* Schluss fehlt */')
    await expect(symbols(page)).toHaveCount(3)

    // One that gets no words is taken out again when its card is left.
    await tool(page, 'Kommentar').click()
    await expect(cards(page)).toHaveCount(4)
    await expect(field(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(cards(page)).toHaveCount(3)
    // What counts is the file once the saving is done. Until then it may get the text with the
    // empty comment: an autosave that began before the card was left writes what was there then,
    // and on a slow disk that lands after the card is gone.
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    await expect.poll(read).toContain('Und ein Wort mehr./* Schluss fehlt */\n')
    await expect.poll(read).not.toContain('/*  */')
    // So is one that is left for another card.
    await tool(page, 'Kommentar').click()
    await expect(cards(page)).toHaveCount(4)
    await cards(page).nth(1).click()
    await expect(cards(page)).toHaveCount(3)
    await expect(field(page)).toHaveValue('Zahl prüfen')
    await page.keyboard.press('Escape')
    await expect.poll(read).not.toContain('/*  */')

    // The button in the card removes a comment.
    await cards(page).first().click()
    await page
      .locator('.cm-comment-card.editing')
      .getByRole('button', { name: 'Kommentar entfernen' })
      .click()
    await expect(cards(page)).toHaveCount(2)
    await expect.poll(read).toContain('qualitativen Design. Die Stichprobe')
    // Backspace next to a symbol chooses it, and a second press removes it.
    await page.locator('.cm-content').getByText('Und ein Wort mehr.').click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 'Ein zweiter Absatz.'.length; i += 1)
      await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Delete')
    await expect(symbols(page).first()).toHaveClass(/selected/)
    await page.keyboard.press('Delete')
    await expect.poll(read).toContain('Ein zweiter Absatz. Und ein Wort mehr.')
  } finally {
    await app.close()
  }
})

test('without room beside the text, comments are in the text', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await showComments(page, 'Am Rand')
    await expect(cards(page)).toHaveCount(2)
    await page.setViewportSize({ width: 760, height: 800 })
    await expect(pills(page)).toHaveCount(2)
    await expect(symbols(page)).toHaveCount(0)
    await expect(cards(page)).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(symbols(page)).toHaveCount(2)
    await expect(cards(page)).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('comments on lines right under each other have one ground, without a stripe or a gap', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Davor.\n\n// Eins\n// Zwei\n//\n// Drei\n\n// Allein\n\nDanach.\n',
  )
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const lines = page.locator('.cm-content .cm-comment-line')
    await expect(lines).toHaveCount(5)
    /** The boxes behind the lines: from where to where each reaches. */
    const boxes = await lines.evaluateAll((all) =>
      all.map((line) => {
        const { top, bottom } = line.getBoundingClientRect()
        const box = getComputedStyle(line, '::before')
        return { top: top + parseFloat(box.top), bottom: bottom - parseFloat(box.bottom) }
      }),
    )
    for (const i of [1, 2, 3]) expect(boxes[i]!.top).toBeCloseTo(boxes[i - 1]!.bottom, 1)
    // One after an empty line begins where the ground before it ends at the latest.
    expect(boxes[4]!.top).toBeGreaterThanOrEqual(boxes[3]!.bottom - 0.1)
    // The whole ground still reaches past its first and its last line.
    const first = (await lines.first().boundingBox())!
    const last = (await lines.nth(3).boundingBox())!
    expect(boxes[3]!.bottom).toBeGreaterThan(last.y + last.height + 2)
    expect(boxes[0]!.top).toBeLessThan(first.y - 2)
    if (process.env['EZETTA_SHOT']) await page.screenshot({ path: process.env['EZETTA_SHOT'] })
  } finally {
    await app.close()
  }
})
