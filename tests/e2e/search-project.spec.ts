import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, TO_START, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

// Find and replace over the selected group and the whole project: the bar's scope menu, the list
// of matches by sheet, stepping from sheet to sheet, and replacing in sheets that are not open.

const DESIGN = `= Haus

Das Haus steht am Hang. Ein Hausbau dauert, das haus ist alt.

Noch ein Haus, #footnote[Eine Fußnote zum Haus.] und Schluss.
`
const FILES = {
  'content/einleitung/einleitung.typ': '= Einleitung\n\nEin Haus am Anfang.\n',
  'content/methoden/design.typ': DESIGN,
  'content/methoden/daten/interviews.typ': 'Im Haus wurde gefragt. Das Haus war still.\n',
  'content/methoden/daten/dokumente.typ': 'Dokumente wurden gesammelt.\n',
  'content/methoden/auswertung.typ': 'Die Auswertung zum Haus folgt.\n',
  'content/notizen/ideen.typ': 'Ein Haus als lose Idee.\n',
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
const sections = (page: Page) => bar(page).locator('.list section')

async function lookIn(page: Page, scope: 'Abschnitt' | 'Gruppe' | 'Projekt'): Promise<void> {
  await bar(page)
    .getByRole('button', { name: /^Suchen in:/ })
    .click()
  await page.getByRole('menu').getByRole('menuitem', { name: scope, exact: true }).click()
}

/** Opens the bar on the design sheet with the caret at the text's start. */
async function start(page: Page, replace = false): Promise<void> {
  await page.locator('.cm-content').click()
  await page.keyboard.press(TO_START)
  await page.keyboard.press(replace ? `${MOD}+Shift+r` : `${MOD}+f`)
  await expect(find(page)).toBeFocused()
}

test('counts and lists the matches of the group or the project, by sheet', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page)
    await find(page).fill('Haus')
    await expect(status(page)).toHaveText('1 / 6')
    await expect(bar(page).locator('.list')).toHaveCount(0)

    // The selected group with its subgroup: the open sheet, the interviews, the evaluation.
    await lookIn(page, 'Gruppe')
    await expect(status(page)).toHaveText('1 / 9')
    await expect(sections(page)).toHaveCount(3)
    await expect(sections(page).nth(1)).toContainText('Im Haus wurde gefragt.')
    await expect(sections(page).nth(1).getByRole('button')).toHaveCount(2)

    // The whole project: the sheet before the open one counts before it, and the sheet that is
    // left out of the export is read and marked.
    await lookIn(page, 'Projekt')
    await expect(status(page)).toHaveText('2 / 11')
    await expect(sections(page)).toHaveCount(5)
    await expect(sections(page).first()).toContainText('Ein Haus am Anfang.')
    await expect(sections(page).last()).toContainText('Nicht im Export')
    await expect(bar(page).locator('[aria-current="true"]')).toHaveCount(1)

    // The list can be put away, since it lies over the text; the count stays.
    await bar(page)
      .getByRole('button', { name: /^Suchen in:/ })
      .click()
    await page
      .getByRole('menu')
      .getByRole('menuitemcheckbox', { name: 'Treffer auflisten' })
      .click()
    await page.keyboard.press('Escape')
    await expect(bar(page).locator('.list')).toHaveCount(0)
    await expect(status(page)).toHaveText('2 / 11')
    await bar(page)
      .getByRole('button', { name: /^Suchen in:/ })
      .click()
    await page
      .getByRole('menu')
      .getByRole('menuitemcheckbox', { name: 'Treffer auflisten' })
      .click()
    await page.keyboard.press('Escape')
    await expect(sections(page)).toHaveCount(5)

    // The switches hold for every sheet.
    await bar(page).getByRole('button', { name: 'Groß-/Kleinschreibung beachten' }).click()
    await bar(page).getByRole('button', { name: 'Nur ganze Wörter' }).click()
    await expect(status(page)).toHaveText('2 / 9')
    await find(page).fill('zzz')
    await expect(status(page)).toHaveText('Keine Treffer')
    await expect(bar(page).locator('.list')).toHaveCount(0)

    // A word only another sheet has is found from here.
    await find(page).fill('gesammelt')
    await expect(status(page)).toHaveText('0 / 1')
    await find(page).press('Enter')
    await expect(status(page)).toHaveText('1 / 1')
    await expect(page.locator('.cm-content')).toContainText('Dokumente wurden gesammelt.')
    await expect(page.locator('.cm-search-current')).toHaveText('gesammelt')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('steps from sheet to sheet and around the ends, and a click on a match opens its sheet', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page)
    await find(page).fill('Haus')
    await lookIn(page, 'Projekt')
    await expect(status(page)).toHaveText('2 / 11')
    await find(page).focus()
    // The first Enter chooses the match the bar stands at; five more lead to the sheet's last.
    for (let step = 0; step < 6; step++) await find(page).press('Enter')
    await expect(status(page)).toHaveText('7 / 11')

    // The open sheet's last match: the next one is the first of the next sheet.
    await find(page).press('Enter')
    await expect(status(page)).toHaveText('8 / 11')
    await expect(page.locator('.cm-content')).toContainText('Im Haus wurde gefragt.')
    // The sheet that was left keeps its place in the list.
    await expect(sections(page)).toHaveCount(5)
    await expect(page.locator('.cm-search-current')).toHaveText('Haus')
    await expect(find(page)).toBeFocused()

    // And back: the last match of the sheet before.
    await find(page).press('Shift+Enter')
    await expect(status(page)).toHaveText('7 / 11')
    await expect(page.locator('.cm-content')).toContainText('Noch ein')

    // A match of the list opens its sheet at the match.
    await sections(page).last().getByRole('button').click()
    await expect(status(page)).toHaveText('11 / 11')
    await expect(page.locator('.cm-content')).toContainText('als lose Idee')
    await expect(page.locator('.cm-search-current')).toHaveText('Haus')

    // After the project's last match comes its first.
    await find(page).focus()
    await find(page).press('Enter')
    await expect(status(page)).toHaveText('1 / 11')
    await expect(page.locator('.cm-content')).toContainText('Ein Haus am Anfang.')
    await find(page).press('Shift+Enter')
    await expect(status(page)).toHaveText('11 / 11')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('replaces in every sheet after asking, and saves a version to go back to', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page, true)
    await find(page).fill('Haus')
    await bar(page).getByRole('button', { name: 'Groß-/Kleinschreibung beachten' }).click()
    await bar(page).getByRole('button', { name: 'Nur ganze Wörter' }).click()
    await lookIn(page, 'Projekt')
    await expect(status(page)).toHaveText('2 / 9')
    await replaceField(page).fill('Heim')

    // The question says how much is replaced; saying no leaves every sheet as it is.
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    const question = page.getByRole('alertdialog')
    await expect(question).toContainText('9 Stellen in 5 Abschnitten ersetzen?')
    await expect(question).toContainText('wird vorher eine Version des Projekts gespeichert')
    await question.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(question).toHaveCount(0)
    expect(await read('content/methoden/daten/interviews.typ')()).toBe(
      FILES['content/methoden/daten/interviews.typ'],
    )

    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await question.getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect(page.getByText('Ersetzt: 9 in 5 Abschnitten')).toBeVisible()
    await expect
      .poll(read('content/methoden/daten/interviews.typ'))
      .toBe('Im Heim wurde gefragt. Das Heim war still.\n')
    await expect.poll(read('content/einleitung/einleitung.typ')).toContain('Ein Heim am Anfang.')
    await expect
      .poll(read('content/methoden/auswertung.typ'))
      .toBe('Die Auswertung zum Heim folgt.\n')
    await expect.poll(read('material/notizen/ideen.typ')).toBe('Ein Heim als lose Idee.\n')
    // The open sheet is replaced in the editor and saved from there; what is no whole word stays.
    await expect
      .poll(read('content/methoden/design.typ'))
      .toBe(
        '= Heim\n\nDas Heim steht am Hang. Ein Hausbau dauert, das haus ist alt.\n\nNoch ein Heim, #footnote[Eine Fußnote zum Heim.] und Schluss.\n',
      )
    await expect(status(page)).toHaveText('Keine Treffer')

    // The version taken before holds every sheet as it was.
    const before = await page.evaluate(async () => {
      const list = await window.api.history.list({ limit: 20 })
      if (!list.ok) return null
      const version = list.value.versions.find((v) => v.name === 'Vor dem Ersetzen von „Haus“')
      if (!version) return null
      const compare = await window.api.history.compare({
        id: version.id,
        path: 'content/methoden/daten/interviews.typ',
      })
      return compare.ok ? compare.value.version : null
    })
    expect(before).toBe(FILES['content/methoden/daten/interviews.typ'])

    // In the open sheet the step is undone as any other.
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read('content/methoden/design.typ')).toBe(DESIGN)
    expect(await read('material/notizen/ideen.typ')()).toBe('Ein Heim als lose Idee.\n')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('"Ersetzen" goes on in the next sheet when the open one has no match left', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/auswertung.typ')
  try {
    await start(page, true)
    await find(page).fill('Haus')
    await bar(page).getByRole('button', { name: 'Groß-/Kleinschreibung beachten' }).click()
    await lookIn(page, 'Gruppe')
    await replaceField(page).fill('Heim')
    await expect(status(page)).toHaveText('8 / 8')
    await bar(page).getByRole('button', { name: 'Ersetzen', exact: true }).click()
    await expect
      .poll(read('content/methoden/auswertung.typ'))
      .toBe('Die Auswertung zum Heim folgt.\n')
    // The group's first sheet with a match is shown, at its first match, and nothing is replaced there yet.
    await expect(page.locator('.cm-content')).toContainText('Das Haus steht am Hang.')
    await expect(page.locator('.cm-search-current')).toHaveText('Haus')
    await expect(status(page)).toHaveText('1 / 7')
    expect(await read('content/methoden/design.typ')()).toBe(DESIGN)
  } finally {
    await app.close()
  }
})

test('a listed match in a sheet with Windows line endings is the one that is shown', async () => {
  // The editor reads a line ending as one character, the file has two: a position on disk lies
  // behind the same place in the editor.
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/daten/interviews.typ'),
    'Im Haus wurde gefragt.\r\n\r\nDas Haus war still.\r\n',
  )
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page)
    await find(page).fill('Haus')
    await lookIn(page, 'Projekt')
    const interviews = sections(page).filter({ hasText: 'Im Haus wurde gefragt.' })
    await interviews.getByRole('button').nth(1).click()
    await expect(page.locator('.cm-content')).toContainText('Das Haus war still.')
    await expect(bar(page).locator('[aria-current="true"]')).toContainText('Das Haus war still.')
    await expect(page.locator('.cm-search-current')).toHaveText('Haus')
  } finally {
    await app.close()
  }
})

test('a sheet of the Titelei is searched and named, and going on to another sheet while the others are written leaves none out', async () => {
  await mkdir(join(sandbox.projectDir, 'titelei'), { recursive: true })
  await writeFile(join(sandbox.projectDir, 'titelei/abstract.typ'), 'Das Haus im Abstract.\n')
  const { app, page } = await launchAt(sandbox)
  try {
    await start(page, true)
    await find(page).fill('Haus')
    await bar(page).getByRole('button', { name: 'Groß-/Kleinschreibung beachten' }).click()
    await bar(page).getByRole('button', { name: 'Nur ganze Wörter' }).click()
    await lookIn(page, 'Projekt')
    await expect(sections(page)).toHaveCount(6)
    // The Titelei's sheets come first, each with the name of its place.
    await expect(sections(page).first()).toContainText('Das Haus im Abstract.')
    await expect(sections(page).first().locator('h3 .aside').first()).toHaveText('Abstract')

    await replaceField(page).fill('Heim')
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Alle ersetzen' }).click()
    // Another sheet at once: the one that was open is still replaced in, before it is left.
    await page.locator('[role=option][data-path="methoden/auswertung.typ"]').click()
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung zum Heim folgt.')
    await expect.poll(read('content/methoden/design.typ')).toContain('Das Heim steht am Hang.')
    await expect.poll(read('titelei/abstract.typ')).toBe('Das Heim im Abstract.\n')
    await expect
      .poll(read('content/methoden/auswertung.typ'))
      .toBe('Die Auswertung zum Heim folgt.\n')
    await expect(page.getByText('Ersetzt: 10 in 6 Abschnitten')).toBeVisible()
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
