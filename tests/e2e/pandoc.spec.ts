import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { pandocSupported, parsePandocVersion } from '../../src/core/export/pandoc/program'
import { createSandbox, launch, openSheet } from './helpers'
import type { Sandbox } from './helpers'

/** The Pandoc of this machine, where one the export takes is installed. */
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
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Als Word, LaTeX, HTML … exportieren' })

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als Word, LaTeX, HTML … exportieren' }).click()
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
    await expect(
      dialog(page).getByRole('button', { name: 'Zur Installation von Pandoc' }),
    ).toBeVisible()
    // Nothing can be exported.
    await expect(dialog(page).getByRole('button', { name: 'Exportieren …' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('exports a Word file to the place asked for, and says what it could not take', async () => {
  test.skip(!PANDOC, 'No Pandoc the export takes is installed')
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_PANDOC: PANDOC!, EZETTA_TEST_PANDOC_EXPORT: target() },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    // Word is the format until the writer chooses another.
    await expect(dialog(page).getByRole('tab', { name: 'Word' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(dialog(page)).toContainText('Formatvorlagen')
    await expect(dialog(page)).toContainText(/Pandoc \d+\.\d+/)
    // Headings are numbered unless the writer says otherwise.
    await expect(
      dialog(page).getByRole('checkbox', { name: 'Überschriften nummerieren' }),
    ).toBeChecked()
    await dialog(page).getByRole('checkbox', { name: 'Markierungen zeigen' }).check()
    await dialog(page).getByRole('button', { name: 'Exportieren …' }).click()
    await expect(dialog(page)).toContainText(`Gespeichert: ${target()}`)
    // A function the export does not know is named, with the way to its place.
    await expect(dialog(page)).toContainText('Die Funktion „neu“ kennt der Export nicht')
    expect(existsSync(target())).toBe(true)
    const text = execFileSync(
      PANDOC!,
      ['--from', 'docx', '--to', 'plain', '--wrap=none', target()],
      {
        encoding: 'utf8',
      },
    )
    expect(text).toContain('2 Design')
    expect(text).toContain('Siehe Abschnitt\u00A02 und etwas.')
    // The citations are in the project's citation style (APA), as its PDF has them.
    expect(text).toContain('belegt (Smith, 2020, S. 4)')
    expect(text).toContain('Smith, A. (2020). Eine Studie.')
  } finally {
    await app.close()
  }
})

test('exports in the format the writer chooses, with what that format has', async () => {
  test.skip(!PANDOC, 'No Pandoc the export takes is installed')
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_PANDOC: PANDOC!, EZETTA_TEST_PANDOC_EXPORT: target('html') },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await openDialog(page)
    // The formats are the tabs of the dialog.
    const formats = dialog(page).getByRole('tablist', { name: 'Format' })
    await expect(formats.getByRole('tab')).toHaveText(['Word', 'LaTeX', 'Markdown', 'HTML', 'EPUB'])
    const format = (name: string) => formats.getByRole('tab', { name, exact: true }).click()
    const choose = (name: string) => dialog(page).getByRole('button', { name })
    // LaTeX has a template for its look.
    await format('LaTeX')
    await expect(choose('Vorlage wählen …')).toBeVisible()
    // Markdown has no file for its look, and only Word has comments of its own.
    await format('Markdown')
    await expect(
      dialog(page).getByRole('button', { name: /(Vorlage|Datei) wählen …$/ }),
    ).toHaveCount(0)
    await format('HTML')
    await expect(choose('CSS-Datei wählen …')).toBeVisible()
    // The citation style is the project's, for every format: the dialog asks for none.
    await expect(dialog(page)).not.toContainText('Zitierstil')
    await dialog(page).getByRole('checkbox', { name: 'Kommentare als Fußnoten zeigen' }).check()
    await dialog(page).getByRole('button', { name: 'Exportieren …' }).click()
    await expect(dialog(page)).toContainText(`Gespeichert: ${target('html')}`)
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
