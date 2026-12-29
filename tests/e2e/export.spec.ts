import { existsSync } from 'node:fs'
import { appendFile, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, MOD, TYPST, openSheet } from './helpers'
import type { Sandbox } from './helpers'

// The export runs the real Typst compiler (`brew install typst`).
test.skip(!TYPST, 'Typst is not installed')
test.describe.configure({ timeout: 90_000 })

const SHEET = 'content/methoden/design.typ'
let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Design <sec-design>\n\nEin Text mit ::Markierung:: und /* offen */ Kommentar.\n',
    'content/methoden/auswertung.typ': '= Auswertung\n\nSiehe @sec-design.\n',
    'library.bib':
      '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const target = () => join(sandbox.base, 'Arbeit.pdf')

async function open(extra: Record<string, string> = {}) {
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_EXPORT: target(), ...extra },
  })
  await openSheet(page, 'methoden/design.typ')
  return { app, page }
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })

/** What is still open in the text, over the export's button. */
const openItems = (page: Page) => dialog(page).getByRole('region', { name: 'Noch offen' })

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  await expect(dialog(page)).toBeVisible()
}

test('opens the dialog when citation keys cannot be resolved, and lists them', async () => {
  sandbox = await createSandbox({
    [SHEET]:
      '= Design\n\nWie @fehlt2000 und @fehlt2000 zeigen, auch @smith2020 und @weg1999[S. 4].\n',
    'library.bib':
      '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n',
  })
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(dialog(page)).toContainText('fehlt2000')
    await expect(dialog(page)).toContainText('weg1999')
  } finally {
    await app.close()
  }
})

test('exports a PDF to the place asked for, from the dialog, and remembers the choices', async () => {
  const { app, page } = await open()
  try {
    await openDialog(page)
    // The options come from the template.
    // The line spacing is the template's option, a number (a comma is read as a point).
    const spacing = dialog(page).getByLabel('Zeilenabstand')
    await expect(spacing).toHaveValue('1,13')
    await spacing.fill('1,5')
    await dialog(page).getByLabel('Zitierstil').selectOption('chicago-author-date')
    // Hyphenation is the document's: on as the template has it, and switched off here.
    const hyphenation = dialog(page).getByRole('checkbox', { name: 'Silbentrennung' })
    await expect(hyphenation).toBeChecked()
    await hyphenation.uncheck()
    // The binding offset: a length up to 3 cm, refused otherwise.
    const binding = dialog(page).getByLabel('Bindekorrektur')
    await binding.fill('5cm')
    await binding.press('Tab')
    await expect(dialog(page).getByRole('alert')).toContainText('0 bis 3 cm')
    await binding.fill('1cm')
    await binding.press('Tab')
    await expect(dialog(page).getByRole('alert')).toHaveCount(0)
    // What is still open in the sheets is said before the export.
    await expect(openItems(page).getByRole('listitem')).toHaveText([
      /Keine Autoren für die Titelseite/,
      /Kommentar\s*Design, Zeile 3/,
    ])
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page)).toContainText('PDF gespeichert', { timeout: 60_000 })
    await expect(dialog(page)).toContainText(/Seite 1 von \d+/)
    const pdf = await readFile(target())
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const manifest = await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
    expect(manifest).toContain('[[export]]')
    expect(manifest).toContain('line_height = "1.5"')
    expect(manifest).toContain('citation_style = "chicago-author-date"')
    expect(manifest).toContain('hyphenate = false')
    expect(manifest).toContain('binding = "1cm"')
    // The sheets themselves are untouched.
    expect(await readFile(join(sandbox.projectDir, SHEET), 'utf8')).toContain('::Markierung::')

    // The dialog opens again with the same choices.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await openDialog(page)
    await expect(dialog(page).getByLabel('Zeilenabstand')).toHaveValue('1,5')
    await expect(dialog(page).getByLabel('Zitierstil')).toHaveValue('chicago-author-date')
    await expect(dialog(page).getByRole('checkbox', { name: 'Silbentrennung' })).not.toBeChecked()
    await expect(dialog(page).getByLabel('Bindekorrektur')).toHaveValue('1cm')
  } finally {
    await app.close()
  }
})

test('the highlighted text can be left out, and what is open in it is not open any more', async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Einleitung\n\nDas bleibt ::und das /*#cite-needed*/ nicht:: stehen.\n',
  })
  const { app, page } = await open()
  try {
    await openDialog(page)
    const marks = dialog(page).getByLabel('Markierungen', { exact: true })
    await expect(marks.locator('option')).toHaveText([
      'Als normaler Text',
      'Farbig markiert',
      'Markierten Text weglassen',
    ])
    await expect(dialog(page)).toContainText('Beleg')
    const openPlaces = dialog(page).getByRole('region', { name: 'Noch offen' })
    const before = await openPlaces.textContent()
    await marks.selectOption({ label: 'Markierten Text weglassen' })
    await expect.poll(() => openPlaces.textContent()).not.toBe(before)
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page).locator('[data-outcome="saved"]')).toBeVisible({ timeout: 60_000 })
    const copy = await readFile(join(sandbox.projectDir, '_build', SHEET), 'utf8')
    expect(copy).toContain('Das bleibt stehen.')
    expect(await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')).toContain(
      'marks = "omit"',
    )
  } finally {
    await app.close()
  }
})

test('what the export did stands beside its button, with the ways to the file', async () => {
  const shown = join(sandbox.base, 'shown.txt')
  const { app, page } = await open({ EZETTA_TEST_SHOW: shown })
  try {
    await openDialog(page)
    const outcome = dialog(page).locator('[data-outcome="saved"]')
    await expect(outcome).toHaveCount(0)
    // With the templates where the pages were: the result is in view all the same.
    await dialog(page).getByRole('button', { name: 'Andere Vorlage' }).click()
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(outcome).toContainText('PDF gespeichert', { timeout: 60_000 })
    await outcome.getByRole('button', { name: 'Öffnen' }).click()
    await outcome.getByRole('button', { name: 'Im Ordner zeigen' }).click()
    // The main process is asked for the file the export wrote, and no other.
    await expect
      .poll(() => readFile(shown, 'utf8').catch(() => ''))
      .toBe(`open ${target()}\nreveal ${target()}\n`)
  } finally {
    await app.close()
  }
})

test('the counts of what is open lead to their places, and a reference that nothing answers to is listed', async () => {
  sandbox = await createSandbox({
    [SHEET]:
      '= Design <sec-design>\n\nEin /* offen */ Kommentar.\n\nSiehe @fig-nirgends und/*#cite-needed*/ mehr.\n',
    'content/methoden/auswertung.typ':
      '= Auswertung\n\nNoch /* einer */ hier /* und */ da /* und dort */.\n',
  })
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(dialog(page)).toContainText(
      'Querverweis, dessen Ziel nicht im Export ist: fig-nirgends',
    )
    // A few of a kind are listed with their places, many behind their count, which opens them.
    const comments = openItems(page).getByRole('button', { name: /Offene Kommentare: 4/ })
    const places = openItems(page).locator('.place').getByRole('button')
    await expect(places).toHaveText(['Design, Zeile 5'])
    await expect(openItems(page)).toContainText('Beleg fehlt')
    await expect(comments).toHaveAttribute('aria-expanded', 'false')
    await comments.click()
    await expect(comments).toHaveAttribute('aria-expanded', 'true')
    await expect(places).toHaveText([
      'Design, Zeile 5',
      'Design, Zeile 3',
      'Auswertung, Zeile 3',
      'Auswertung, Zeile 3',
      'Auswertung, Zeile 3',
    ])

    // A place is a way to its line.
    await places.nth(2).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('Noch')
    await expect(
      page.locator('[role=option][data-path="methoden/auswertung.typ"]'),
    ).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
})

test('takes a citation style from a CSL file into the project, and exports with it', async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Design\n\nEin Beleg @smith2020[S. 4] und noch einer @smith2020[S. 5].\n',
    'library.bib':
      '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}, location = {Berlin}}\n',
  })
  const style = 'styles/universitat-freiburg-geschichte.csl'
  const { app, page } = await open({
    EZETTA_TEST_CSL: resolve('templates/csl/universitat-freiburg-geschichte.csl'),
  })
  try {
    await openDialog(page)
    const styles = dialog(page).getByLabel('Zitierstil')
    await styles.selectOption({ label: 'Stil aus Datei …' })
    // The file is copied into the project, and the style is chosen under its own title.
    await expect(styles).toHaveValue(style)
    await expect(styles.locator('option:checked')).toHaveText(
      'Albert-Ludwigs-Universität Freiburg - Geschichte (Deutsch)',
    )
    expect(existsSync(join(sandbox.projectDir, style))).toBe(true)
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page)).toContainText('PDF gespeichert', { timeout: 60_000 })
    expect(await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')).toContain(
      `citation_style = "${style}"`,
    )
    // The app formatted the citations: the compiler got marks, and no bibliography of its own.
    const main = await readFile(join(sandbox.projectDir, '_build', 'main.typ'), 'utf8')
    expect(main).toContain('<ezetta-works>')
    expect(main).not.toContain('#bibliography(')
    const data = await readFile(join(sandbox.projectDir, '_build', 'citations.json'), 'utf8')
    expect(data).toContain('Ebd., S. 5.')
  } finally {
    await app.close()
  }
})

test('refuses a file that is no citation style, and keeps the style that was chosen', async () => {
  const { app, page } = await open({ EZETTA_TEST_CSL: join(sandbox.projectDir, 'library.bib') })
  try {
    await openDialog(page)
    const styles = dialog(page).getByLabel('Zitierstil')
    const before = await styles.inputValue()
    await styles.selectOption({ label: 'Stil aus Datei …' })
    await expect(page.getByText('Das ist kein Zitierstil (eine CSL-Datei)')).toBeVisible()
    await expect(styles).toHaveValue(before)
    expect(existsSync(join(sandbox.projectDir, 'styles'))).toBe(false)
  } finally {
    await app.close()
  }
})

test('says which sheet and line an error is in, and a click goes there', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Ein #unbekannt(1) Fehler.')
    await openDialog(page)
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page)).toContainText('Der Export ist fehlgeschlagen', { timeout: 60_000 })
    const error = dialog(page).locator('.diagnostics li.error').first()
    await expect(error).toContainText('unknown variable')
    await expect(error).toContainText('Design')
    // Typed on the sheet's last, empty line, the text is a paragraph of its own, behind an empty line.
    await expect(error).toContainText('Zeile 5')
    expect(existsSync(target())).toBe(false)
    // It stands over the button that started it, where what is open stood.
    await expect(dialog(page).locator('[data-outcome="failed"]')).toContainText('unknown variable')
    await expect(openItems(page)).toHaveCount(0)
    await error.getByRole('button').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('#unbekannt(1)')
  } finally {
    await app.close()
  }
})

test('a reference to a heading that is in the export is a link, and one that is not is reported', async () => {
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(dialog(page)).not.toContainText('Querverweis, dessen Ziel')
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()

    // Leave the heading out of the export: the other sheet's reference leads nowhere.
    await page.locator('[role=option][data-path="methoden/design.typ"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Als Notizblatt markieren' }).click()
    await openDialog(page)
    await expect(dialog(page)).toContainText(
      'Querverweis, dessen Ziel nicht im Export ist: sec-design',
    )
  } finally {
    await app.close()
  }
})

test('a citation without a work in the bibliography is listed before the export, in its sheet', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: '= Design\n\nWie @niemand2020 zeigt.\n',
    'library.bib': '',
  })
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(dialog(page)).toContainText('Beleg ohne Eintrag in der Bibliografie: niemand2020')
  } finally {
    await app.close()
  }
})

test('code, a code block and a listing with a reference to it are exported', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    '= Design <sec-design>\n\nDie Funktion `mean` steht in @lst-mean.\n\n```python\nx = [1, 2]\n```\n\n#figure(caption: [Der Mittelwert])[\n```python\ndef mean(xs):\n    return sum(xs) / len(xs)\n```\n] <lst-mean>\n',
  )
  const { app, page } = await open()
  try {
    await openDialog(page)
    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog(page)).toContainText('PDF gespeichert', { timeout: 60_000 })
    const pdf = await readFile(target())
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  } finally {
    await app.close()
  }
})

test('a project whose template is not on this computer says so and keeps it until another is chosen', async () => {
  // One of the writer's own templates, made on another computer.
  await appendFile(
    join(sandbox.projectDir, 'project.toml'),
    '\n[[export]]\nname = "Abgabe"\ntemplate = "meine-arbeit"\ncitation_style = "apa-7"\nmarks = "hide"\ncomments = "remove"\n',
  )
  const manifest = () => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
  const { app, page } = await open()
  try {
    await openDialog(page)
    const notice = dialog(page).getByText('gibt es auf diesem Computer nicht')
    await expect(notice).toContainText('„meine-arbeit“')
    await expect(notice).toContainText('„Monographie“')
    // Another setting is changed: the project still names its own template.
    await dialog(page).getByRole('checkbox', { name: 'Silbentrennung' }).uncheck()
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect.poll(manifest).toContain('hyphenate = false')
    expect(await manifest()).toContain('template = "meine-arbeit"')
    expect(await manifest()).not.toContain('template = "monographie"')

    // Choosing a template here is the writer's word: it is the project's from then on.
    await openDialog(page)
    await openItems(page).getByRole('button', { name: 'Vorlage wählen' }).click()
    await dialog(page).getByRole('button', { name: 'Essay', exact: true }).click()
    await expect(dialog(page).getByText('gibt es auf diesem Computer nicht')).toHaveCount(0)
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await expect.poll(manifest).toContain('template = "essay"')
  } finally {
    await app.close()
  }
})
