import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, TO_END, TO_START, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

// A regular expression that runs away (it doubles its time with every letter of a line it nearly
// matches) is searched for by a worker and stopped at a time limit: the window and the main
// process go on meanwhile, and the bar says that the expression takes too long.

/** A line the expression below never finishes on. */
const TRAP = `${'a'.repeat(60)}b`
const RUNAWAY = '(a+)+$'

const FILES = {
  'content/einleitung/einleitung.typ': '= Einleitung\n\nEin Haus am Anfang.\n',
  'content/methoden/design.typ': '= Haus\n\nDas Haus steht am Hang.\n',
  'content/methoden/daten/interviews.typ': `Im Haus wurde gefragt.\n\n${TRAP}\n`,
  'content/methoden/auswertung.typ': 'Die Auswertung zum Haus folgt.\n',
}

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox(FILES)
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path: string) => () => readFile(join(sandbox.projectDir, path), 'utf8')
const bar = (page: Page) => page.getByRole('search')
const find = (page: Page) => bar(page).getByRole('textbox', { name: 'Suchen', exact: true })
const replaceField = (page: Page) => bar(page).getByRole('textbox', { name: 'Ersetzen durch' })
const status = (page: Page) => bar(page).locator('.status')

async function start(page: Page): Promise<void> {
  await page.locator('.cm-content').click()
  await page.keyboard.press(`${MOD}+Shift+r`)
  await expect(find(page)).toBeFocused()
  await bar(page).getByRole('button', { name: 'Regulärer Ausdruck' }).click()
}

/** How long the page takes to answer a question: it is not held by anything. */
async function answersIn(page: Page): Promise<number> {
  const before = Date.now()
  await page.evaluate(() => document.title)
  return Date.now() - before
}

test('an expression that runs away in the open sheet is stopped, and the window goes on', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/daten/interviews.typ')
  const errors = uncaughtErrors(page)
  try {
    await start(page)
    await find(page).fill(RUNAWAY)
    // The worker is at it; the window is free.
    expect(await answersIn(page)).toBeLessThan(1000)
    await expect(status(page)).toHaveText('Der Ausdruck braucht zu lange', { timeout: 15_000 })
    expect(await answersIn(page)).toBeLessThan(1000)

    // The next expression is searched for by a new worker.
    await find(page).fill('H(au)s')
    await expect(status(page)).toHaveText('1 / 1')

    // Typing in the sheet looks again, and a replacement asked for right away is done.
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_START)
    await page.keyboard.type('Haus und Haus. ')
    await expect(status(page)).toHaveText(/ \/ 3$/)
    await find(page).fill('(H)aus')
    await replaceField(page).fill('$1eim')
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect(page.getByText('Ersetzt: 3')).toBeVisible()
    await expect
      .poll(read('content/methoden/daten/interviews.typ'))
      .toBe(`Heim und Heim. Im Heim wurde gefragt.\n\n${TRAP}\n`)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('an expression that runs away in another sheet is stopped, and what is typed is saved meanwhile', async () => {
  // Two searches run to their limit here, each with a thread that has to start first.
  test.slow()
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page)
    await bar(page)
      .getByRole('button', { name: /^Suchen in:/ })
      .click()
    await page.getByRole('menu').getByRole('menuitem', { name: 'Projekt', exact: true }).click()
    await find(page).fill(RUNAWAY)
    // The main process is asked for the other sheets, and writes this one while its worker looks.
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_END)
    await page.keyboard.type('Neu.')
    await expect(status(page)).toHaveText('Der Ausdruck braucht zu lange', { timeout: 15_000 })
    await expect.poll(read('content/methoden/design.typ')).toContain('Neu.')

    // Nothing is replaced on a count that is not known.
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)

    // Another expression is searched for in all sheets, and replaced with its groups.
    await find(page).fill('H(au)s')
    await expect(status(page)).toHaveText(/ \/ 5$/)
    await replaceField(page).fill('H$1ses')
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    const question = page.getByRole('alertdialog')
    await expect(question).toContainText('5 Stellen in 4 Abschnitten ersetzen?')
    await question.getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect(page.getByText('Ersetzt: 5 in 4 Abschnitten')).toBeVisible()
    await expect
      .poll(read('content/methoden/daten/interviews.typ'))
      .toBe(`Im Hauses wurde gefragt.\n\n${TRAP}\n`)
    await expect.poll(read('content/methoden/design.typ')).toContain('Das Hauses steht am Hang.')
  } finally {
    await app.close()
  }
})
