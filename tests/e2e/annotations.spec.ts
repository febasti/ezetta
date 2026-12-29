import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, openSheet } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `Die Studie folgt einem qualitativen Design. /* Begründung nachtragen */ Die Auswertung folgte der ::strukturierenden Inhaltsanalyse:: /* Kuckartz zitieren */ in Durchgängen.

Eine ::offene Frage:: bleibt, und eine Zahl fehlt/*#cite-needed*/.

// Dieser Absatz fehlt noch.
`
const OTHER = 'content/methoden/auswertung.typ'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: SAMPLE,
    [OTHER]: 'Die Auswertung folgt später. /* Zeitplan ergänzen */\n',
    // Not in the export: its comment is not part of the thesis.
    'content/notizen/ideen.typ': 'Eine Idee. /* nur für mich */\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const panel = (page: Page) => page.getByRole('tabpanel', { name: 'Kommentare und Markierungen' })
const rows = (page: Page) => panel(page).locator('ul').getByRole('button')
/** Chooses what the list looks at, in the menu at the top. */
async function scope(page: Page, name: 'Blatt' | 'Gruppe' | 'Projekt'): Promise<void> {
  await panel(page)
    .getByRole('button', { name: /^Bereich: / })
    .click()
  await page
    .getByRole('menu')
    .getByRole('menuitem', { name: new RegExp(`^${name}`) })
    .click()
}
const summary = (page: Page) => panel(page).locator('.summary')
const filter = (page: Page) => panel(page).getByRole('button', { name: 'Filtern' })
/** Chooses what the list shows, in the menu of the filter. */
async function show(page: Page, what: string): Promise<void> {
  await filter(page).click()
  await page.getByRole('menu').getByRole('menuitem', { name: what, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

async function open() {
  const { app, page } = await launch(sandbox)
  await openSheet(page, 'methoden/design.typ')
  await page.locator('.toolbar').getByRole('button', { name: 'Seitenleiste', exact: true }).click()
  await page.getByRole('tab', { name: 'Notizen' }).click()
  return { app, page }
}

test('the Notizen tab lists the comments and highlights of the sheet, and follows the typing', async () => {
  const { app, page } = await open()
  try {
    // In the order of the text; the comment right behind a highlight is a row of its own, and the
    // mark of a missing citation is the citations', not a comment.
    await expect(rows(page)).toHaveText([
      'Begründung nachtragen',
      'strukturierenden Inhaltsanalyse',
      'Kuckartz zitieren',
      'offene Frage',
      'Dieser Absatz fehlt noch.',
    ])
    await expect(summary(page)).toHaveText('3 Kommentare, 2 Markierungen')
    // Every text is one line, cut where the pane ends.
    const heights = await rows(page).evaluateAll((els) =>
      els.map((el) => el.querySelector('.words')!.getBoundingClientRect().height),
    )
    expect(heights).toHaveLength(5)
    for (const height of heights) expect(height).toBeLessThanOrEqual(18)

    // A click on a row puts the caret at its place in the text.
    await rows(page).nth(3).click()
    await page.keyboard.type('X')
    await expect.poll(read).toContain('Eine X::offene Frage:: bleibt')

    // What is typed shows in the list, without saving first. A long text is cut, not broken.
    const long = 'ein sehr langer Kommentar, der in der Seitenleiste nicht in eine Zeile passt'
    await page.keyboard.type(` ==${long}==`)
    await expect(rows(page)).toHaveCount(6)
    await expect(rows(page).nth(3)).toHaveText(long)
    await expect(summary(page)).toHaveText('4 Kommentare, 2 Markierungen')
    const cut = await rows(page)
      .nth(3)
      .locator('.words')
      .evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        cut: el.scrollWidth > el.clientWidth,
      }))
    expect(cut.height).toBeLessThanOrEqual(18)
    expect(cut.cut).toBe(true)

    // The filter at the end of that line: only the comments (the one behind a highlight among
    // them), or only the highlights. The line counts what is listed, and the filter shows that it is on.
    await expect(filter(page)).toHaveAttribute('aria-pressed', 'false')
    await filter(page).click()
    const items = page.getByRole('menu').getByRole('menuitem')
    await expect(items).toHaveText([
      'Kommentare und Markierungen',
      'Nur Kommentare',
      'Nur Markierungen',
    ])
    await expect(items.nth(0)).toHaveAttribute('aria-current', 'true')
    await items.nth(1).click()
    await expect(rows(page)).toHaveText([
      'Begründung nachtragen',
      'Kuckartz zitieren',
      long,
      'Dieser Absatz fehlt noch.',
    ])
    await expect(summary(page)).toHaveText('4 Kommentare')
    await expect(filter(page)).toHaveAttribute('aria-pressed', 'true')
    await show(page, 'Nur Markierungen')
    await expect(rows(page)).toHaveText(['strukturierenden Inhaltsanalyse', 'offene Frage'])
    await expect(summary(page)).toHaveText('2 Markierungen')
    await show(page, 'Kommentare und Markierungen')
    await expect(rows(page)).toHaveCount(6)
    await expect(filter(page)).toHaveAttribute('aria-pressed', 'false')
  } finally {
    await app.close()
  }
})

test('the Notizen tab looks at the group or the project, by sheet, and opens a sheet at a place', async () => {
  const { app, page } = await open()
  try {
    await scope(page, 'Gruppe')
    // The sheets of the group that have any, each under its name.
    const design = panel(page).getByRole('region', { name: 'Die Studie folgt einem' })
    const later = panel(page).getByRole('region', { name: 'Die Auswertung folgt später.' })
    await expect(design.getByRole('button')).toHaveCount(5)
    await expect(later.getByRole('button')).toHaveText(['Zeitplan ergänzen'])
    await expect(summary(page)).toHaveText('4 Kommentare, 2 Markierungen')

    // The project: the same here, since the sheet of notes is not in the export.
    await scope(page, 'Projekt')
    await expect(rows(page)).toHaveCount(6)
    await expect(panel(page)).not.toContainText('nur für mich')

    // A row of another sheet opens that sheet.
    await later.getByRole('button').click()
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung folgt später.')
    await expect(page.locator('.cm-content')).not.toContainText('qualitativen Design')
    await expect(rows(page)).toHaveCount(6)

    // The sheet alone: only its own.
    await scope(page, 'Blatt')
    await expect(rows(page)).toHaveText(['Zeitplan ergänzen'])
  } finally {
    await app.close()
  }
})

test('the Notizen tab says when there is nothing, and its tabs fit the narrowest sidebar', async () => {
  const { app, page } = await open()
  try {
    await openSheet(page, 'methoden/daten/interviews.typ')
    await expect(rows(page)).toHaveCount(0)
    // Nothing is counted: the pane says where there is something, and leads there.
    await expect(panel(page)).toContainText('Nichts in diesem Blatt')
    await expect(panel(page)).toContainText('Im ganzen Projekt: 4 Kommentare und 2 Markierungen.')
    await expect(summary(page)).toHaveCount(0)
    await expect(filter(page)).toHaveCount(0)
    await panel(page).getByRole('button', { name: 'Im Projekt zeigen' }).click()
    await expect(rows(page)).toHaveCount(6)

    // The four tabs stand in one row at the sidebar's smallest width.
    const resizer = page.getByRole('separator').last()
    await resizer.focus()
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowRight')
    await expect(resizer).toHaveAttribute('aria-valuenow', '288')
    const tabs = page.getByRole('tablist', { name: 'Seitenleiste' })
    const fits = await tabs.evaluate((el) => ({
      width: el.getBoundingClientRect().width,
      needed: el.scrollWidth,
      rows: new Set(Array.from(el.children).map((c) => Math.round(c.getBoundingClientRect().top)))
        .size,
    }))
    expect(fits.rows).toBe(1)
    expect(fits.needed).toBeLessThanOrEqual(Math.ceil(fits.width))
  } finally {
    await app.close()
  }
})

test('a comment of the open sheet is gone to exactly, in a file with Windows line endings too', async () => {
  const file = join(sandbox.projectDir, 'content/methoden/design.typ')
  await writeFile(file, '= Design\r\n\r\nEins.\r\n\r\nZwei.\r\n\r\nDrei /* hier */ Schluss.\r\n')
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.getByRole('button', { name: 'Seitenleiste', exact: true }).click()
    await page.getByRole('tab', { name: 'Notizen' }).click()
    await page.getByRole('tabpanel').getByText('hier', { exact: true }).click()
    await page.keyboard.type('X')
    const at = /Drei (X\/\* hier|\/\* ?X ?hier)/
    await expect.poll(() => readFile(file, 'utf8')).toMatch(at)
    // And once something was typed, which counts the places anew.
    await page.getByRole('tabpanel').getByText(/hier/).click()
    await page.keyboard.type('Y')
    await expect.poll(() => readFile(file, 'utf8')).toMatch(/Drei [X/* ]*Y[X/* ]*hier/)
  } finally {
    await app.close()
  }
})
