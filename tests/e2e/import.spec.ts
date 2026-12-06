import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { pandocSupported, parsePandocVersion } from '../../src/core/export/pandoc/program'
import { createSandbox, launch, openSheet } from './helpers'
import type { Sandbox } from './helpers'

/** The Pandoc of this machine, where one the import takes is installed. */
const PANDOC: string | null = (() => {
  const named = process.env['EZETTA_PANDOC']
  const found = [
    ...(named ? [named] : []),
    '/opt/homebrew/bin/pandoc',
    '/usr/local/bin/pandoc',
    '/usr/bin/pandoc',
  ]
  const usable = (path: string): boolean => {
    if (!existsSync(path)) return false
    try {
      const version = parsePandocVersion(execFileSync(path, ['--version'], { encoding: 'utf8' }))
      return version !== null && pandocSupported(version)
    } catch {
      return false
    }
  }
  return found.find(usable) ?? null
})()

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

test('says that Pandoc is missing, and how to get it', async () => {
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_PANDOC: join(sandbox.base, 'no-pandoc-here') },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await expect(dialog(page)).toContainText('Pandoc wurde auf diesem Computer nicht gefunden.')
    await expect(dialog(page).getByRole('button', { name: 'Erneut prüfen' })).toBeVisible()
    await expect(dialog(page).getByRole('button', { name: 'Datei wählen …' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('imports a Markdown file as a new group, and lists what did not come over', async () => {
  test.skip(!PANDOC, 'No Pandoc the import takes is installed')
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
    env: { EZETTA_PANDOC: PANDOC!, EZETTA_TEST_IMPORT_FILE: source },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    await expect(dialog(page)).toContainText(/Pandoc \d+\.\d+/)
    // A sheet begins at every heading 1 unless the writer chooses another depth.
    const depth = dialog(page).getByRole('combobox', { name: 'Neuer Abschnitt' })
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
