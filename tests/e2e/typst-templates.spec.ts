import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, fileText, launch, launchAt, TYPST } from './helpers'
import type { Sandbox } from './helpers'

// A Typst template is compiled by the real Typst compiler (`brew install typst`).
test.skip(!TYPST, 'Typst is not installed')
test.describe.configure({ timeout: 90_000 })

let sandbox: Sandbox
/** A template as a university hands it out: a folder with its own file and a start to copy. */
let folder: string
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ':
      '= Design <sec-design>\n\nDas Design der Studie ist qualitativ, siehe @sec-design.\n',
  })
  folder = join(sandbox.base, 'Uni Vorlage')
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, 'uni.typ'),
    [
      '#let uni(title: none, author: none, body) = {',
      '  set page(paper: "a6")',
      '  set heading(numbering: "1.")',
      '  align(center, text(size: 1.5em, strong(title)))',
      '  body',
      '}',
      '',
    ].join('\n'),
  )
  await writeFile(
    join(folder, 'main.typ'),
    [
      '#import "uni.typ": uni',
      '',
      '#show: uni.with(',
      '  title: "Titel der Arbeit",',
      '  author: "Vorname Name",',
      ')',
      '',
      '= Einleitung',
      'Hier beginnt der Text.',
      '',
    ].join('\n'),
  )
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })
const nav = (page: Page) => dialog(page).getByRole('navigation', { name: 'Elemente' })
const pages = (page: Page) => dialog(page).locator('img.page')
const mainField = (page: Page) => dialog(page).getByLabel('Hauptdatei der Vorlage')
const mainFile = () => join(sandbox.userData, 'templates', 'uni-vorlage', 'main.typ')

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  await expect(dialog(page)).toBeVisible()
}

const half = (page: Page, name: 'Dokument' | 'Gestaltung') =>
  dialog(page).getByRole('radio', { name, exact: true }).click()

/** Adds the folder as a Typst template, from where the templates are chosen. */
async function addFolder(page: Page) {
  await half(page, 'Dokument')
  await dialog(page).getByRole('button', { name: 'Andere Vorlage' }).click()
  await dialog(page).getByRole('button', { name: 'Aus Ordner …' }).click()
  const sure = page.getByRole('alertdialog')
  await expect(sure).toContainText('Eine Typst-Vorlage ist ein Programm')
  await sure.getByRole('button', { name: 'Hinzufügen' }).click()
}

test('a Typst template is added from a folder, set up in its main file, and exports the project', async () => {
  const target = join(sandbox.base, 'out.pdf')
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TEST_TYPST_FOLDER: folder, EZETTA_TEST_EXPORT: target },
  })
  try {
    await openDialog(page)
    await addFolder(page)

    // It is the export's template now, and its main file is shown where a template of the app
    // has its elements: the template's own start, with the project's values and the text.
    await expect(dialog(page).getByRole('button', { name: 'Vorlage: Uni Vorlage' })).toBeVisible()
    await expect(nav(page).getByRole('button', { name: /^Vorlage einrichten/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await expect(nav(page).getByRole('button', { name: 'Fließtext' })).toHaveCount(0)
    await expect(mainField(page)).toContainText('#import "uni.typ": uni')
    await expect(mainField(page)).toContainText('title: meta.title,')
    await expect(mainField(page)).toContainText('author: meta.author,')
    await expect(mainField(page)).toContainText('#body')
    await expect(mainField(page)).not.toContainText('Hier beginnt der Text.')
    // The file the template came with has a panel of its own, to look things up in.
    await nav(page).getByRole('button', { name: 'Beispieldatei', exact: true }).click()
    await expect(dialog(page).locator('pre')).toContainText('Hier beginnt der Text.')
    await expect(dialog(page).getByText('meta.bibliography')).toBeVisible()
    await nav(page)
      .getByRole('button', { name: /^Vorlage einrichten/ })
      .click()
    expect(await readFile(mainFile(), 'utf8')).toContain('#show: defaults')

    // The pages are made by the template from the project's text.
    await expect(pages(page).first()).toBeVisible()

    // A mistake in the main file is said at its line, and the pages are made again when it is gone.
    await mainField(page).click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('#nichts()')
    // Under the main file (and where the pages would be).
    await expect(
      dialog(page)
        .getByRole('region', { name: 'Vorlage einrichten' })
        .getByText('unknown variable: nichts'),
    ).toBeVisible()
    await expect(dialog(page).locator('.cm-main-marked')).toHaveCount(1)
    for (let i = 0; i < '#nichts()'.length; i += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('Nachwort.')
    // The pages are made again after the pause in the typing, behind the template's small picture
    // in the compiler's queue: with many tests at once that takes more than the usual wait.
    await expect(dialog(page).getByText('unknown variable: nichts')).toHaveCount(0, {
      timeout: 30_000,
    })
    await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
    await expect.poll(fileText(mainFile())).toContain('Nachwort.')

    // The document's settings keep what a template of any kind has, and leave the page to it.
    await half(page, 'Dokument')
    await expect(
      dialog(page).getByText('Papier, Schrift und Aufbau legt diese Vorlage'),
    ).toBeVisible()
    await expect(dialog(page).locator('#export-paper')).toHaveCount(0)
    await expect(dialog(page).locator('#export-style')).toHaveValue('template')

    await dialog(page).getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect.poll(() => existsSync(target)).toBe(true)
    expect((await readFile(target)).subarray(0, 5).toString()).toBe('%PDF-')
    // Nothing of the Typst project is in the project folder.
    expect(existsSync(join(sandbox.projectDir, 'ezetta'))).toBe(false)
  } finally {
    await app.close()
  }
})

test('the template stays the project’s after a restart, and a template of the app has its elements back', async () => {
  const first = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TEST_TYPST_FOLDER: folder },
  })
  try {
    await openDialog(first.page)
    await addFolder(first.page)
    await expect(mainField(first.page)).toContainText('#body')
    await first.page.keyboard.press('Escape')
    await expect(dialog(first.page)).toHaveCount(0)
  } finally {
    await first.app.close()
  }
  expect(await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')).toContain(
    'template = "uni-vorlage"',
  )

  const { app, page } = await launchAt(sandbox)
  try {
    await openDialog(page)
    await expect(dialog(page).getByRole('button', { name: 'Vorlage: Uni Vorlage' })).toBeVisible()
    await nav(page)
      .getByRole('button', { name: /^Vorlage einrichten/ })
      .click()
    await expect(mainField(page)).toContainText('title: meta.title,')

    // Another template: its elements are back, and the citation style is one of the app's again.
    await dialog(page)
      .getByRole('button', { name: /^Vorlage: / })
      .click()
    await dialog(page).getByRole('button', { name: 'Monographie', exact: true }).click()
    await expect(nav(page).getByRole('button', { name: /^Vorlage einrichten/ })).toHaveCount(0)
    await half(page, 'Dokument')
    await expect(dialog(page).locator('#export-style')).not.toHaveValue('template')
    await expect(dialog(page).locator('#export-paper')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a main file that could not be written is written when the dialog closes', async () => {
  test.skip(process.platform === 'win32', 'the folder is locked by its mode')
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TEST_TYPST_FOLDER: folder },
  })
  try {
    await openDialog(page)
    await addFolder(page)
    await expect(mainField(page)).toContainText('#body')
    const own = join(sandbox.userData, 'templates', 'uni-vorlage')
    await chmod(own, 0o555)
    try {
      await mainField(page).click()
      await page.keyboard.press('ControlOrMeta+End')
      await page.keyboard.type('Nachwort.')
      await expect(page.getByRole('alert').last()).toContainText('fehlt die Berechtigung')
    } finally {
      await chmod(own, 0o755)
    }
    expect(await readFile(mainFile(), 'utf8')).not.toContain('Nachwort.')
    // Nothing more is typed: the file is written by what writes it next, here the closing.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(dialog(page)).toBeHidden()
    await expect.poll(fileText(mainFile())).toContain('Nachwort.')
  } finally {
    await app.close()
  }
})

test('the project is saved as a Typst folder, which a second saving renews without touching its main file', async () => {
  const target = join(sandbox.base, 'Dissertation – Uni Vorlage')
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TEST_TYPST_FOLDER: folder, EZETTA_TEST_TYPST_SAVE: target },
  })
  try {
    await openDialog(page)
    await addFolder(page)
    await expect(mainField(page)).toContainText('#body')
    // Saving the project as a folder is a way of exporting it: the document leads to it too.
    await nav(page).getByRole('button', { name: 'Typst-Ordner', exact: true }).click()
    const save = dialog(page).getByRole('button', { name: 'Als Typst-Ordner speichern …' })
    await save.click()
    await expect(dialog(page).getByText(`Gespeichert in ${target}`)).toBeVisible()
    expect(await readFile(join(target, 'main.typ'), 'utf8')).toContain('title: meta.title,')
    expect(existsSync(join(target, 'uni.typ'))).toBe(true)
    expect(await readFile(join(target, 'ezetta', 'project.typ'), 'utf8')).toContain(
      'title: "Dissertation"',
    )
    expect(
      await readFile(join(target, 'ezetta', 'content', 'methoden', 'design.typ'), 'utf8'),
    ).toContain('Das Design der Studie ist qualitativ')

    // The main file is changed in the folder: saving again says that it was left as it is.
    await writeFile(join(target, 'main.typ'), '#import "ezetta/project.typ": body\n#body\n')
    await save.click()
    await expect(
      dialog(page).getByText('Schon vorhanden und nicht überschrieben: main.typ'),
    ).toBeVisible()
    expect(await readFile(join(target, 'main.typ'), 'utf8')).toBe(
      '#import "ezetta/project.typ": body\n#body\n',
    )
  } finally {
    await app.close()
  }
})

test('the main file is drawn as a page of code also when no sheet was opened before', async () => {
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_TYPST_FOLDER: folder } })
  try {
    await expect(page.locator('.cm-editor')).toHaveCount(0)
    await openDialog(page)
    await addFolder(page)
    await expect(mainField(page)).toContainText('#body')
    // The numbers of the lines stand beside the text: without the editor's own styles above it.
    const numbers = (await dialog(page).locator('.cm-gutters').boundingBox())!
    const text = (await mainField(page).boundingBox())!
    expect(numbers.x + numbers.width).toBeLessThanOrEqual(text.x + 1)
    expect(Math.abs(numbers.y - text.y)).toBeLessThan(2)
  } finally {
    await app.close()
  }
})
