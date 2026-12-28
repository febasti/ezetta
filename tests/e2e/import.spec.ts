import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ENDLESS, createSandbox, launch, openSheet } from './helpers'
import type { Sandbox } from './helpers'

/** The Pandoc that comes with the app, once `npm run fetch:dev-data` has put it here. */
const PANDOC = existsSync(resolve('.dev/pandoc/pandoc.wasm'))
const NO_PANDOC = 'Pandoc is not here (npm run fetch:dev-data)'

test.describe.configure({ timeout: 90_000 })

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ': '= Design\n\nEin Text.\n',
    'library.bib':
      '@book{smith2020, author = {Smith, Anna}, title = {Eine Studie}, year = {2020}}\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Dokument importieren' })

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Dokument importieren …' }).click()
  await expect(dialog(page)).toBeVisible()
}

test('says why when Pandoc cannot be run, and is ready for the next try', async () => {
  const source = join(sandbox.base, 'notizen.md')
  await writeFile(source, '# Eins\n')
  const { app, page } = await launch(sandbox, {
    env: {
      EZETTA_PANDOC_WASM: join(sandbox.base, 'no-pandoc-here.wasm'),
      EZETTA_TEST_IMPORT_FILE: source,
    },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    const run = dialog(page).getByRole('button', { name: 'Datei wählen …' })
    await run.click()
    await expect(dialog(page)).toContainText('Pandoc konnte die Datei nicht lesen.')
    await expect(dialog(page)).toContainText('no-pandoc-here.wasm')
    await expect(run).toBeEnabled()
  } finally {
    await app.close()
  }
})

test('shows how far an import is, and ends it when the writer has enough', async () => {
  const source = join(sandbox.base, 'notizen.md')
  await writeFile(source, '# Eins\n')
  const endless = join(sandbox.base, 'endless.wasm')
  await writeFile(endless, ENDLESS)
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_PANDOC_WASM: endless, EZETTA_TEST_IMPORT_FILE: source },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    const run = dialog(page).getByRole('button', { name: 'Datei wählen …' })
    const enough = dialog(page).getByRole('button', { name: 'Abbrechen' })
    const bar = dialog(page).getByRole('progressbar', { name: 'Importiere …' })
    const groups = () => readdir(join(sandbox.projectDir, 'content'))
    const before = await groups()
    const far = async () => Number(await bar.getAttribute('aria-valuenow'))
    await run.click()
    await expect(bar).toBeVisible()
    const first = await far()
    await expect.poll(far).toBeGreaterThan(first)
    // The button is the same one, so the keyboard ends what it started.
    await expect(enough).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(bar).toHaveCount(0)
    await expect(run).toBeFocused()
    await expect(dialog(page)).not.toContainText('Pandoc konnte')
    expect(await groups()).toEqual(before)
  } finally {
    await app.close()
  }
})

test('asks about files outside the folder of a LaTeX document before it reads them', async () => {
  test.skip(!PANDOC, NO_PANDOC)
  const thesis = join(sandbox.base, 'arbeit')
  const shared = join(sandbox.base, 'gemeinsam')
  await mkdir(thesis)
  await mkdir(shared)
  await writeFile(join(shared, 'vorwort.tex'), 'Aus dem anderen Ordner.\n')
  await writeFile(
    join(thesis, 'arbeit.tex'),
    '\\begin{document}\n\\section{Anfang}\nHier.\n\n\\input{../gemeinsam/vorwort}\n\\end{document}\n',
  )
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_IMPORT_FILE: join(thesis, 'arbeit.tex') },
  })
  const groups = () => readdir(join(sandbox.projectDir, 'content'))
  try {
    await openSheet(page, 'methoden/design.typ')
    const before = await groups()
    await openDialog(page)
    const run = dialog(page).getByRole('button', { name: 'Datei wählen …' })
    const read = dialog(page).getByRole('button', { name: 'Mitlesen' })
    const question = dialog(page).getByRole('group', {
      name: '„arbeit.tex“ verwendet auch eine Datei außerhalb seines Ordners:',
    })
    await run.click()
    await expect(question).toContainText(/gemeinsam[\\/]vorwort\.tex/)
    // A key meant for the button before answers nothing.
    await expect(question).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(question).toBeVisible()
    expect(await groups()).toEqual(before)

    // Closed, the question is given up.
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await openDialog(page)
    await expect(question).toHaveCount(0)

    // Without it: the report says what is missing.
    await run.click()
    await dialog(page).getByRole('button', { name: 'Ohne sie importieren' }).click()
    await expect(dialog(page)).toContainText('steht jetzt als Gruppe „arbeit“ im Projekt.')
    await expect(dialog(page)).toContainText(/vorwort\.tex“ liegt außerhalb des Ordners/)
    await dialog(page).getByRole('button', { name: 'Schließen' }).last().click()

    await openDialog(page)
    await run.click()
    await read.click()
    await expect(dialog(page)).toContainText(/steht jetzt als Gruppe „arbeit.+“ im Projekt/)
    await expect(dialog(page)).not.toContainText('außerhalb')
    await expect(page.locator('.cm-content')).toContainText('Aus dem anderen Ordner.')
  } finally {
    await app.close()
  }
})

test('imports a Markdown file as a new group, and lists what did not come over', async () => {
  test.skip(!PANDOC, NO_PANDOC)
  const source = join(sandbox.base, 'notizen.md')
  await writeFile(
    source,
    [
      '---',
      'title: Alte Notizen',
      '---',
      '',
      '# Erstes Kapitel {#sec-eins}',
      '',
      'Ein Satz mit *Betonung* und Beleg [vgl. @smith2020, S. 4].',
      '',
      '## Ein Unterkapitel',
      '',
      'Mehr Text mit [unterstrichen]{.underline}.',
      '',
      '# Zweites Kapitel',
      '',
      'Zurück zu @sec-eins und ein Bild ![Fehlt](nirgends.png).',
      '',
    ].join('\n'),
  )
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_IMPORT_FILE: source },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await expect(dialog(page)).toContainText(/Pandoc \d+\.\d+/)
    // A sheet begins at every heading 1 unless the writer chooses another depth.
    const depth = dialog(page).getByRole('combobox', { name: 'Neues Blatt' })
    await expect(depth).toHaveValue('1')
    await depth.selectOption('2')
    await dialog(page).getByRole('button', { name: 'Datei wählen …' }).click()

    await expect(dialog(page)).toContainText(
      '„notizen.md“ steht jetzt als Gruppe „Alte Notizen“ im Projekt.',
    )
    await expect(dialog(page)).toContainText('Unterstreichungen gibt es hier nicht')
    await expect(dialog(page)).toContainText('Das Bild „nirgends.png“ wurde nicht gefunden')
    // The group is there, and its first sheet is open for writing, not the group's sheets together.
    await expect(page.getByRole('treeitem', { name: /Alte Notizen/ })).toBeVisible()
    await expect(page.locator('.cm-content')).toContainText('Erstes Kapitel')
    await expect(page.locator('.cm-content')).not.toContainText('Zweites Kapitel')

    const group = join(sandbox.projectDir, 'content', 'Alte Notizen')
    const toml = await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
    const order = /"Alte Notizen" = \[([^\]]*)\]/.exec(toml)?.[1] ?? ''
    const files = [...order.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
    expect(files).toHaveLength(3)
    const texts = await Promise.all(files.map((file) => readFile(join(group, file), 'utf8')))
    expect(texts[0]).toBe(
      '= Erstes Kapitel <sec-erstes-kapitel>\n\nEin Satz mit _Betonung_ und Beleg #[vgl. @smith2020[S. 4]].\n',
    )
    expect(texts[1]).toContain('== Ein Unterkapitel')
    expect(texts[2]).toContain('Zurück zu @sec-erstes-kapitel und ein Bild')

    // The report goes to the clipboard.
    await dialog(page).getByRole('button', { name: 'Bericht kopieren' }).click()
    await expect(dialog(page).getByRole('button', { name: 'Kopiert' })).toBeVisible()
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
    expect(copied).toContain('„notizen.md“ steht jetzt als Gruppe „Alte Notizen“ im Projekt.')
    expect(copied).toContain('Unterstreichungen gibt es hier nicht')
  } finally {
    await app.close()
  }
})
