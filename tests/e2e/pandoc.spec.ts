import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { listZip, readZipEntry } from '../../src/main/services/unzip'
import { ENDLESS, createSandbox, launch, MOD, openSheet } from './helpers'
import type { Sandbox } from './helpers'

/** The Pandoc that comes with the app, once `npm run fetch:dev-data` has put it here. */
const PANDOC = existsSync(resolve('.dev/pandoc/pandoc.wasm'))
const NO_PANDOC = 'Pandoc is not here (npm run fetch:dev-data)'

test.describe.configure({ timeout: 90_000 })

const SHEET = 'content/methoden/design.typ'
let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]:
      '= Design <sec-design>\n\nEin Text mit ::Markierung:: und /* offen */ Kommentar, belegt @smith2020[S. 4].\n',
    'content/methoden/auswertung.typ': '= Auswertung\n\nSiehe @sec-design und #neu[etwas].\n',
    'library.bib':
      '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const target = (ending = 'docx') => join(sandbox.base, `Arbeit.${ending}`)
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Exportieren als' })
const sample = (page: Page) => dialog(page).getByRole('img', { name: /^Beispiel für / })
const open = (page: Page) => dialog(page).getByRole('region', { name: 'Noch offen' })
const format = (page: Page, name: string) =>
  dialog(page)
    .getByRole('tab', { name: new RegExp(`^${name}`) })
    .click()

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als Word, LaTeX, HTML … exportieren' }).click()
  await expect(dialog(page)).toBeVisible()
}

test('says why when Pandoc cannot be run, and is ready for the next try', async () => {
  const { app, page } = await launch(sandbox, {
    env: {
      EZETTA_PANDOC_WASM: join(sandbox.base, 'no-pandoc-here.wasm'),
      EZETTA_TEST_PANDOC_EXPORT: target(),
    },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await expect(dialog(page)).toContainText(/Geschrieben von Pandoc \d+\.\d+/)
    const run = dialog(page).getByRole('button', { name: 'Als Word exportieren …' })
    await run.click()
    await expect(dialog(page)).toContainText('Der Export ist fehlgeschlagen.')
    await expect(dialog(page)).toContainText('no-pandoc-here.wasm')
    await expect(run).toBeEnabled()
    // What would not come along is known without it.
    await expect(open(page)).toContainText('Unbekannte Funktion „neu“, nur ihr Text kommt mit')
    expect(existsSync(target())).toBe(false)
  } finally {
    await app.close()
  }
})

test('shows how far an export is, and ends it when the writer has enough', async () => {
  const endless = join(sandbox.base, 'endless.wasm')
  await writeFile(endless, ENDLESS)
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_PANDOC_WASM: endless, EZETTA_TEST_PANDOC_EXPORT: target() },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    const run = dialog(page).getByRole('button', { name: 'Als Word exportieren …' })
    const enough = dialog(page).getByRole('button', { name: 'Abbrechen' })
    const bar = dialog(page).getByRole('progressbar', { name: 'Exportiere …' })
    const far = async () => Number(await bar.getAttribute('aria-valuenow'))
    await run.click()
    await expect(bar).toBeVisible()
    // It goes on by itself, and nothing else can be chosen meanwhile.
    const first = await far()
    await expect.poll(far).toBeGreaterThan(first)
    await expect(dialog(page).getByRole('checkbox', { name: 'Nummerieren' })).toBeDisabled()
    await enough.click()
    await expect(bar).toHaveCount(0)
    await expect(run).toBeEnabled()
    await expect(dialog(page).getByText('Gespeichert')).toHaveCount(0)
    await expect(dialog(page)).not.toContainText('fehlgeschlagen')
    // The button is the same one, so the keyboard starts and ends the next.
    await page.keyboard.press('Enter')
    await expect(enough).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(run).toBeFocused()
    expect(existsSync(target())).toBe(false)
  } finally {
    await app.close()
  }
})

const marks = (page: Page) => dialog(page).getByLabel('Markierungen', { exact: true })
const comments = (page: Page) => dialog(page).getByLabel('Kommentare', { exact: true })

test('the sample follows the choices, each format has its own, and they are kept', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    // Word is the format until the writer chooses another; its citation is the project's style.
    await expect(dialog(page).getByRole('tab', { name: /^Word/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(sample(page)).toContainText('2 Die Stichprobe')
    await expect(sample(page)).toContainText('Interviews (Flick, 2019, S. 42). Wie')
    await expect(sample(page)).not.toContainText('Zahl noch prüfen')
    // A comment that is left out is still open; one that goes along is not.
    await expect(open(page)).toContainText('Kommentar')
    await comments(page).selectOption({ label: 'Am Rand' })
    await expect(sample(page)).toContainText('Zahl noch prüfen')
    await expect(open(page)).not.toContainText('Kommentar')
    await dialog(page).getByRole('checkbox', { name: 'Nummerieren' }).uncheck()
    await expect(sample(page)).not.toContainText('2 Die Stichprobe')

    // The next format, with the arrow key: it has none of Word's choices.
    await page.keyboard.press('Shift+Tab')
    await dialog(page).getByRole('tab', { name: /^Word/ }).press('ArrowDown')
    await expect(sample(page)).toContainText('\\section{Die Stichprobe}')
    await expect(sample(page)).toContainText('\\autocite[42]{flick2019}. Wie')
    await expect(comments(page)).toHaveValue('remove')
    await expect(dialog(page).getByRole('checkbox', { name: 'Nummerieren' })).toBeChecked()
    await format(page, 'Markdown')
    await marks(page).selectOption({ label: 'Farbig markiert' })
    await expect(sample(page)).toContainText('[leitfadengestützten]{.mark}')
    // Left out, the word itself is gone.
    await marks(page).selectOption({ label: 'Markierten Text weglassen' })
    await expect(sample(page)).not.toContainText('leitfadengestützten')
    await marks(page).selectOption({ label: 'Farbig markiert' })
    await expect(sample(page)).toContainText('[leitfadengestützten]{.mark}')
    // Markdown has no file for its look.
    await expect(dialog(page).getByLabel('Aussehen')).toHaveCount(0)

    // Opened again, it is as it was left; the PDF's own choices are not touched.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await openDialog(page)
    await expect(sample(page)).toContainText('[leitfadengestützten]{.mark}')
    await format(page, 'Word')
    await expect(comments(page)).toHaveValue('show')
    await expect(dialog(page).getByRole('checkbox', { name: 'Nummerieren' })).not.toBeChecked()
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .not.toMatch(/marks = "show"|comments = "footnote"/)
  } finally {
    await app.close()
  }
})

test('what is open leads to its place in the text', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await open(page)
      .getByRole('listitem')
      .filter({ hasText: 'Unbekannte Funktion „neu“' })
      .getByRole('button', { name: 'Auswertung, Zeile 3' })
      .click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('.cm-content').first()).toContainText('Auswertung')
  } finally {
    await app.close()
  }
})

test('exports a Word file to the place asked for, and says so beside the button', async () => {
  test.skip(!PANDOC, NO_PANDOC)
  const shown = join(sandbox.base, 'shown.txt')
  const { app, page } = await launch(sandbox, {
    env: {
      EZETTA_TEST_PANDOC_EXPORT: target(),
      EZETTA_TEST_SHOW: shown,
    },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await expect(dialog(page)).toContainText(/Geschrieben von Pandoc \d+\.\d+/)
    await marks(page).selectOption({ label: 'Farbig markiert' })
    await dialog(page).getByRole('button', { name: 'Als Word exportieren …' }).click()
    await expect(dialog(page).getByText('Gespeichert')).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Öffnen' }).click()
    await dialog(page).getByRole('button', { name: 'Im Ordner zeigen' }).click()
    await expect
      .poll(() => readFile(shown, 'utf8').catch(() => ''))
      .toBe(`open ${target()}\nreveal ${target()}\n`)
    // A function the export does not know is still named, with the way to its place.
    await expect(open(page)).toContainText('Unbekannte Funktion „neu“')
    const zip = await listZip(target())
    const entry = zip.find(({ name }) => name === 'word/document.xml')!
    const text = (await readZipEntry(target(), entry, 10_000_000))
      .toString('utf8')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
    expect(text).toContain('2 Design')
    expect(text).toContain('Siehe Abschnitt\u00A02 und etwas.')
    // The citations are in the project's citation style (APA), as its PDF has them.
    expect(text).toContain('belegt (Smith, 2020, S. 4)')
    expect(text).toContain('Smith, A. (2020). Eine Studie.')
    // Another format was not exported yet.
    await format(page, 'HTML')
    await expect(dialog(page).getByText('Gespeichert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('exports a page for the browser with the comments as footnotes', async () => {
  test.skip(!PANDOC, NO_PANDOC)
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_PANDOC_EXPORT: target('html') },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await format(page, 'HTML')
    await comments(page).selectOption({ label: 'Als Fußnoten' })
    await dialog(page).getByRole('button', { name: 'Als HTML exportieren …' }).click()
    await expect(dialog(page).getByText('Gespeichert')).toBeVisible()
    const html = await readFile(target('html'), 'utf8')
    expect(html).toContain('<title>Dissertation</title>')
    expect(html).toContain('<h1 id="sec-design">2 Design</h1>')
    // The comment is a footnote of the page.
    expect(html).toMatch(/<li id="fn\d"><p>offen</)
    // The citation is written as the project's citation style has it, and leads to its work.
    expect(html.replace(/<[^>]+>/g, '')).toContain('belegt (Smith, 2020, S. 4)')
    expect(html).toContain('<a href="#ref-smith2020"')
    expect(html).toMatch(/<div id="ref-smith2020" class="csl-entry"/)
  } finally {
    await app.close()
  }
})

test('a file for the look is saved from Pandoc’s own, taken, and given back', async () => {
  test.skip(!PANDOC, NO_PANDOC)
  const pattern = join(sandbox.base, 'Muster.docx')
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_PANDOC_PATTERN: pattern },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    const look = dialog(page).getByLabel('Aussehen')
    await look.selectOption({ label: 'Muster zum Anpassen speichern …' })
    await expect(look.locator('option:checked')).toHaveText('Muster.docx')
    expect(existsSync(pattern)).toBe(true)
    await expect(dialog(page)).toContainText('das Beispiel zeigt das Standardaussehen')
    // Kept for the next time.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await openDialog(page)
    await expect(look.locator('option:checked')).toHaveText('Muster.docx')
    // A file that is gone is said, and the standard look works again.
    await rm(pattern)
    await dialog(page).getByRole('button', { name: 'Als Word exportieren …' }).click()
    await expect(dialog(page)).toContainText('Die Datei „Muster.docx“ für das Aussehen gibt es')
    await look.selectOption({ label: 'Standard' })
    await expect(look.locator('option:checked')).toHaveText('Standard')
  } finally {
    await app.close()
  }
})

test('exports the sheets chosen in the sidebar', async () => {
  const { app, page } = await launch(sandbox, {
    env: {
      EZETTA_TEST_PANDOC_EXPORT: target('html'),
    },
  })
  const row = (path: string) => page.locator(`[role=option][data-path="${path}"]`)
  const fromMenu = async (path: string, name: string) => {
    await row(path).click({ button: 'right' })
    await page
      .getByRole('menuitem', { name: `${name} exportieren › Als Word, LaTeX, HTML …` })
      .click()
    await expect(dialog(page)).toBeVisible()
  }
  try {
    await openSheet(page, 'methoden/design.typ')
    await fromMenu('methoden/design.typ', 'Blatt')
    await expect(dialog(page)).toContainText('1 ausgewähltes Blatt')
    await expect(dialog(page)).toContainText('nur die Fußnoten beginnen bei 1')
    // Only that sheet is looked at: the function is in another.
    await expect(open(page)).toContainText('Kommentar')
    await expect(open(page)).not.toContainText('Unbekannte Funktion')
    await format(page, 'LaTeX')
    await expect(dialog(page)).not.toContainText('nur die Fußnoten beginnen bei 1')
    // Back to the whole project.
    await dialog(page).getByRole('button', { name: 'Ganzes Projekt exportieren' }).click()
    await expect(dialog(page)).not.toContainText('ausgewähltes Blatt')
    await expect(open(page)).toContainText('Unbekannte Funktion „neu“')
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()

    // Several sheets; the project menu exports everything again afterwards.
    await row('methoden/auswertung.typ').click({ modifiers: [MOD] })
    await fromMenu('methoden/auswertung.typ', 'Auswahl')
    await expect(dialog(page)).toContainText('2 ausgewählte Blätter')
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await openDialog(page)
    await expect(dialog(page)).not.toContainText('ausgewählte Blätter')
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()

    if (!PANDOC) return
    await row('methoden/auswertung.typ').click()
    await fromMenu('methoden/auswertung.typ', 'Blatt')
    await format(page, 'HTML')
    await dialog(page).getByRole('button', { name: 'Als HTML exportieren …' }).click()
    await expect(dialog(page).getByText('Gespeichert')).toBeVisible()
    const html = await readFile(target('html'), 'utf8')
    // Its number is the document's, the other sheet is named as text, and no title stands above.
    expect(html).toMatch(/<h1[^>]*>3 Auswertung<\/h1>/)
    expect(html).toContain('Siehe Abschnitt\u00A02 und')
    expect(html).not.toContain('Design</h1>')
    expect(html).toContain('<title>Dissertation</title>')
    expect(html).not.toContain('<h1 class="title">')
    // With the Titelei the title is there.
    await dialog(page).getByRole('checkbox', { name: 'Titelei' }).check()
    await dialog(page).getByRole('button', { name: 'Als HTML exportieren …' }).click()
    await expect
      .poll(() => readFile(target('html'), 'utf8'))
      .toContain('<h1 class="title">Dissertation</h1>')
  } finally {
    await app.close()
  }
})
