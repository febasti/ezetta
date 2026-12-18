import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, TYPST, MOD } from './helpers'
import type { Sandbox } from './helpers'

// The preview inside the editor is made by the real Typst compiler (`brew install typst`).
test.skip(!TYPST, 'Typst is not installed')
test.describe.configure({ timeout: 90_000 })

const SHEET = 'content/methoden/design.typ'
let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: '= Design\n\nDas Design der Studie ist qualitativ.\n',
    'library.bib':
      '@article{smith2020, author = {Smith, John}, title = {Eine Studie}, year = {2020}}\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

async function open(env: Record<string, string> = {}) {
  return launchAt(sandbox, 'methoden/design.typ', { env })
}

const editor = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })
/** The cards of the template list, and one of them by its name. */
const cards = (page: Page) =>
  editor(page).getByRole('group', { name: 'Vorlagen', exact: true }).getByRole('button')
const card = (page: Page, name: string) => editor(page).getByRole('button', { name, exact: true })
/** Shows one of the two halves of the dialog. */
const half = (page: Page, name: 'Dokument' | 'Gestaltung') =>
  editor(page).getByRole('radio', { name, exact: true }).click()
/** Shows the document's half: its settings, the citation style, what is open, the export. */
const showExport = (page: Page) => half(page, 'Dokument')
/** Shows the templates to choose from: the template at the top of the design's list leads to them. */
async function showTemplates(page: Page) {
  if (await editor(page).getByRole('group', { name: 'Vorlagen', exact: true }).isVisible()) return
  await half(page, 'Gestaltung')
  await editor(page)
    .getByRole('navigation', { name: 'Elemente' })
    .getByRole('button', { name: /^Vorlage: / })
    .click()
}
/** Chooses an element in the list, opening the groups first when it is not to be seen. */
async function choose(page: Page, name: string) {
  await half(page, 'Gestaltung')
  const nav = editor(page).getByRole('navigation', { name: 'Elemente' })
  const entry = nav.getByRole('button', { name, exact: true })
  // One group is open at a time: open them one after the other until the entry is there.
  const groups = nav.locator('[aria-expanded]')
  const count = await groups.count()
  for (let i = 0; i < count && !(await entry.isVisible()); i += 1)
    if ((await groups.nth(i).getAttribute('aria-expanded')) === 'false') await groups.nth(i).click()
  await entry.click()
}
/** The button of a built-in template's note; the menu of a template offers the same. */
const copyButton = (page: Page) => editor(page).getByRole('button', { name: 'Kopie anlegen …' })
/** The note of a built-in template: gone when a template of the writer's own is chosen. */
const readOnlyNote = (page: Page) => editor(page).getByText('Mitgeliefert: nur zum Ansehen')
/**
 * Starts the app with the system's menus, caught. The menu of a template opens in the export
 * dialog, which is modal: the app's own menu, which the tests use elsewhere, cannot be clicked
 * beside it, and a test cannot click a system menu. So the menu is caught, and an item is chosen
 * through its own click.
 */
async function openWithMenus(env: Record<string, string> = {}) {
  const opened = await open({ ...env, EZETTA_HTML_MENUS: '0' })
  await opened.app.evaluate(({ Menu }) => {
    const seen: unknown[] = []
    ;(globalThis as unknown as { __menus: unknown[] }).__menus = seen
    Menu.prototype.popup = function (options?: { callback?: () => void }) {
      ;(this as unknown as { __close: () => void }).__close = () => options?.callback?.()
      seen.push(this)
    }
  })
  return opened
}
type App = Awaited<ReturnType<typeof open>>['app']
/** Right-clicks a template and gives the items of its menu, by label: whether each can be chosen. */
async function menuOf(page: Page, app: App, name: string): Promise<Record<string, boolean>> {
  const count = () =>
    app.evaluate(() => (globalThis as unknown as { __menus: unknown[] }).__menus.length)
  const before = await count()
  await showTemplates(page)
  await card(page, name).click({ button: 'right' })
  await expect.poll(count).toBeGreaterThan(before)
  return app.evaluate(() => {
    const menus = (
      globalThis as unknown as { __menus: { items: { label: string; enabled: boolean }[] }[] }
    ).__menus
    return Object.fromEntries(
      menus
        .at(-1)!
        .items.filter((i) => i.label)
        .map((i) => [i.label, i.enabled]),
    )
  })
}
/** Chooses an item of the last menu, and closes it, as the system does. */
async function chooseInMenu(app: App, label: string): Promise<void> {
  await app.evaluate((_electron, wanted) => {
    type Shown = { items: { label: string; click: () => void }[]; __close: () => void }
    const menu = (globalThis as unknown as { __menus: Shown[] }).__menus.at(-1)!
    menu.items.find((i) => i.label === wanted)!.click()
    menu.__close()
  }, label)
}
const prompt = (page: Page) => page.getByRole('dialog', { name: 'Kopie anlegen' })
/** Sets a colour: a click on it opens the colours, and its value is typed at their foot. */
async function setColor(page: Page, id: string, value: string) {
  await editor(page).locator(`#${id}`).click()
  const field = editor(page).locator(`#${id}-value`)
  await field.fill(value)
  await field.press('Enter')
}
const style = (id: string) => join(sandbox.userData, 'templates', id, 'style.toml')

async function openEditor(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  await expect(editor(page)).toBeVisible()
  // The dialog opens on the document; the properties of the text come first here.
  await choose(page, 'Fließtext')
}

test('quitting stops the compiler, which would go on writing into the project', async () => {
  // A text long enough for the compiler to be still at work when the app quits.
  await writeFile(
    join(sandbox.projectDir, SHEET),
    Array.from({ length: 6000 }, (_, i) => `Absatz ${i} mit etwas mehr Text.`).join('\n\n'),
  )
  const { app, page } = await open()
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  const pages = join(sandbox.projectDir, '_build/preview')
  // The folder is made just before the compiler starts, and the pages come when it has finished.
  await expect.poll(() => existsSync(pages), { intervals: [10] }).toBe(true)
  await app.close()
  // Nothing happens from here on, so there is nothing to wait for but time.
  await new Promise((resolve) => setTimeout(resolve, 2500))
  expect(await readdir(pages)).toEqual([])
})

test('a bundled template is read-only; a copy of it can be changed, and the preview follows', async () => {
  const { app, page } = await openWithMenus()
  try {
    await openEditor(page)
    await expect(editor(page).getByText('Mitgeliefert: nur zum Ansehen')).toBeVisible()
    // The template at the top of the list leads to all of them.
    await showTemplates(page)
    await expect(cards(page)).toHaveText([
      'Aldus',
      'Almanach',
      'Art déco',
      'Baskerville',
      'Bauhaus',
      'Bodoni',
      'Essay',
      'Gazette',
      'Gill',
      'Handbuch',
      'Klartext',
      'Knuth',
      'Lubalin',
      'Manifest',
      'Manuskript',
      'Monographie',
      'Morris',
      'Raster',
      'Roman',
      'Salon',
      'Technischer Bericht',
      'Terminal',
      'Tschichold',
      'Tufte',
      'Zeitschrift',
    ])
    await expect(card(page, 'Monographie')).toHaveAttribute('aria-current', 'true')
    await choose(page, 'Überschrift 1 (Kapitel)')
    const size = editor(page).getByLabel('Größe', { exact: true })
    await expect(size).toHaveAttribute('data-value', '2em')
    await expect(size).toBeDisabled()
    // The menu of a bundled template offers a copy, and nothing that would change it.
    expect(await menuOf(page, app, 'Monographie')).toEqual({
      'Kopie anlegen …': true,
      'Umbenennen …': false,
      'Als Datei speichern …': false,
      'Aus Datei laden …': true,
      'Löschen …': false,
    })

    await editor(page).getByRole('button', { name: 'Seiten zeigen' }).click()

    // The pages of the preview come from the compiler.
    const pages = editor(page).locator('img.page')
    await expect(pages.first()).toBeVisible({ timeout: 30_000 })
    const stamp = () =>
      pages
        .first()
        .getAttribute('src')
        .then((src) => /v=(\d+)/.exec(src ?? '')?.[1])
    const before = await stamp()

    // A copy has a name of its own and can be changed.
    await copyButton(page).click()
    await expect(prompt(page)).toBeVisible()
    await prompt(page).getByLabel('Name der Vorlage').fill('Meine Arbeit')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await showTemplates(page)
    await expect(card(page, 'Meine Arbeit')).toHaveAttribute('aria-current', 'true')
    await expect(readOnlyNote(page)).toHaveCount(0)
    // Its menu has all of it, as the buttons under the pictures have.
    expect(Object.values(await menuOf(page, app, 'Meine Arbeit'))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    // F2 on a template of the writer's own renames it, as a row of the sidebar.
    await card(page, 'Meine Arbeit').focus()
    await page.keyboard.press('F2')
    const renaming = page.getByRole('dialog', { name: 'Vorlage umbenennen' })
    await expect(renaming).toBeVisible()
    await renaming.getByRole('button', { name: 'Abbrechen' }).click()
    // Under the pictures, what can be done with the chosen template is offered as buttons, too.
    await expect(
      editor(page).getByRole('region', { name: 'Vorlagen' }).getByRole('button', {
        name: 'Umbenennen …',
      }),
    ).toBeEnabled()
    await choose(page, 'Überschrift 1 (Kapitel)')
    await expect(size).toBeEnabled()
    await expect(size).toHaveAttribute('data-value', '2em')
    // What the copy does not set itself is shown as inherited.
    await expect(editor(page).locator('.row.inherited').first()).toBeVisible()

    await size.fill('3em')
    await size.press('Tab')
    // Nothing marks a value as changed, and there is no button that takes it back to the base.
    await expect(editor(page).getByRole('button', { name: /zurücksetzen/ })).toHaveCount(0)
    await expect
      .poll(() => readFile(style('meine-arbeit'), 'utf8').catch(() => ''))
      .toContain('size = "3em"')
    // Only what was changed is stored; the base's values are read from the base.
    expect(await readFile(style('meine-arbeit'), 'utf8')).not.toContain('Libertinus')
    // The preview makes the pages again with the new size.
    await expect.poll(stamp, { timeout: 30_000 }).not.toBe(before)

    // A value that is not a length is refused and nothing is written.
    await size.fill('groß')
    await size.press('Tab')
    await expect(editor(page).getByRole('alert')).toContainText('kein gültiger Wert')
    expect(await readFile(style('meine-arbeit'), 'utf8')).toContain('size = "3em"')
    // A size is a share of nothing: a percentage would stop the compiler, and is refused here.
    await size.fill('120%')
    await size.press('Tab')
    await expect(editor(page).getByRole('alert')).toContainText('Prozent sind hier nicht möglich')
    expect(await readFile(style('meine-arbeit'), 'utf8')).toContain('size = "3em"')

    // An emptied field takes the value the element would have without it: a heading of the first
    // level has a size of its own, which is not the base's 2em.
    await size.fill('')
    await size.press('Tab')
    await expect.poll(() => readFile(style('meine-arbeit'), 'utf8')).toContain('size = "inherit"')
    await expect(size).toHaveAttribute('data-value', '1.9em')
    // A size of its own is not taken from above, so the size has no button to do it.
    await expect(editor(page).locator('.part:has(#prop-heading_1-size) .revert')).toHaveCount(0)

    // The colour has none of its own: the button after it takes it from the element above, though
    // the base sets one here, and says what it brings back. Then the value is shown as taken from
    // there, in the quieter tone, and the button is gone until a value is set here again.
    // (The colour shares its line with the alignment, so its part of the line is what says it.)
    const colourRow = editor(page).locator(
      '.part:has(#prop-heading_1-color), .row:not(:has(.part)):has(#prop-heading_1-color)',
    )
    const back = colourRow.locator('.revert button')
    await expect(back).toHaveAccessibleName(/^Zurück zu .+ \(„.+“\)$/)
    await back.click()
    await expect.poll(() => readFile(style('meine-arbeit'), 'utf8')).toContain('color = "inherit"')
    await expect(colourRow).toHaveClass(/inherited/)
    await expect(back).toBeHidden()
    await setColor(page, 'prop-heading_1-color', '#b00020')
    await expect
      .poll(() => readFile(style('meine-arbeit'), 'utf8'))
      .not.toContain('color = "inherit"')
    await expect(colourRow).not.toHaveClass(/inherited/)
    await expect(back).toBeVisible()

    // A modifier is on or off and is never taken from above: italic has no way back.
    await expect(editor(page).locator('.part:has(#prop-heading_1-italic) .revert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test("the document's own settings are on the element pages too, also with a bundled template", async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    // Monographie comes with the app: its own values cannot be changed, the document's can.
    await expect(readOnlyNote(page)).toBeVisible()
    await choose(page, 'Fließtext')
    const own = editor(page).getByRole('region', { name: 'Für dieses Dokument' })
    const spacing = own.getByLabel('Zeilenabstand', { exact: true })
    await expect(spacing).toBeEnabled()
    await expect(spacing).toHaveValue('1,13')
    await spacing.fill('1,5')
    await spacing.press('Tab')
    await expect(own.getByLabel('Silbentrennung', { exact: true })).toBeChecked()
    // The same value in the document's half, which the page leads to.
    await own.getByRole('button', { name: 'Dokument', exact: true }).click()
    await expect(editor(page).getByLabel('Zeilenabstand', { exact: true })).toHaveValue('1,5')
    // A part the template prints is switched on its own page as well.
    await choose(page, 'Inhaltsverzeichnis')
    await own.getByLabel('Inhaltsverzeichnis', { exact: true }).uncheck()
    await showExport(page)
    await expect(
      editor(page).getByRole('checkbox', { name: 'Inhaltsverzeichnis', exact: true }),
    ).not.toBeChecked()
    // An element the document sets nothing about has no such section.
    await choose(page, 'Code')
    await expect(own).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the copy is offered in the export dialog, and its settings survive a restart', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Kurz')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await choose(page, 'Fließtext')
    const size = editor(page).getByLabel('Größe', { exact: true })
    await size.fill('9pt')
    await size.press('Tab')
    await expect.poll(() => readFile(style('kurz'), 'utf8').catch(() => '')).toContain('9pt')
    await editor(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(editor(page)).toHaveCount(0)
    // The copy is the template of the export now: the dialog opens on it again.
    await openEditor(page)
    await showTemplates(page)
    await expect(card(page, 'Kurz')).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }

  const again = await open()
  try {
    await again.page.getByRole('button', { name: 'Projektmenü' }).click()
    await again.page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
    await showTemplates(again.page)
    await expect(cards(again.page)).toHaveCount(26)
    // The choice of the template was remembered with the project.
    await expect(card(again.page, 'Kurz')).toHaveAttribute('aria-current', 'true')
    await choose(again.page, 'Fließtext')
    await expect(editor(again.page).getByLabel('Größe', { exact: true })).toHaveAttribute(
      'data-value',
      '9pt',
    )
  } finally {
    await again.app.close()
  }
})

// Fonts of the system (macOS): one with an italic and a bold, one with neither.
const GEORGIA = '/System/Library/Fonts/Supplemental/Georgia.ttf'
const PLAIN = '/System/Library/Fonts/Supplemental/Academy Engraved LET Fonts.ttf'

test('any font of the system can be chosen, and what it lacks is greyed out and said', async () => {
  test.skip(!existsSync(GEORGIA) || !existsSync(PLAIN), 'needs the fonts of macOS')
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Mit Schrift')
    const toml = () => readFile(style('mit-schrift'), 'utf8').catch(() => '')
    await choose(page, 'Fließtext')

    // The menu lists the fonts as it is searched, each with what it has.
    const font = editor(page).getByRole('button', { name: 'Schriftart', exact: true })
    const search = editor(page).getByRole('searchbox', { name: 'Schriftart suchen …' })
    await font.click()
    await search.fill('Georg')
    const georgia = editor(page).getByRole('option', { name: /^Georgia\b/ })
    await expect(georgia).toContainText('kursiv')
    await georgia.click()
    await expect.poll(toml).toContain('font = "Georgia"')
    await expect(editor(page).getByRole('listbox')).toHaveCount(0)
    // Georgia has a regular and a bold: the other weights are greyed out.
    const weight = editor(page).locator('#prop-body-weight')
    await expect(weight.locator('option[value="bold"]')).toBeEnabled()
    await expect(weight.locator('option[value="thin"]')).toBeDisabled()
    // Nor has it small caps: the headings, which take the body text's font, cannot have them.
    await choose(page, 'Alle Überschriften')
    await expect(font).toHaveAttribute('data-value', 'Georgia')
    const letterCase = editor(page).getByRole('radiogroup', { name: 'Schreibweise' })
    await expect(letterCase.getByRole('radio', { name: 'Kapitälchen' })).toBeDisabled()
    await expect(letterCase.getByRole('radio', { name: 'Versalien' })).toBeEnabled()
    // The chapter headings of this template are in small caps: that is said where they are set.
    await choose(page, 'Überschrift 1 (Kapitel)')
    await expect(editor(page).getByText('hat keine Kapitälchen')).toBeVisible()
    await choose(page, 'Fließtext')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })

    // A font without an italic or a bold: italic cannot be chosen, and the text's emphasis is said.
    await font.click()
    await search.fill('Academy Engraved LET')
    await search.press('Enter')
    await expect.poll(toml).toContain('font = "Academy Engraved LET"')
    await expect(editor(page).locator('#prop-body-italic')).toBeDisabled()
    await expect(editor(page).getByText('hat keine Kursive: Betontes im Text')).toBeVisible()

    // A font this machine does not have is said too, here and among what is open.
    await font.click()
    await search.fill('Nirgends Sans')
    await search.press('Enter')
    await expect.poll(toml).toContain('font = "Nirgends Sans"')
    await expect(editor(page).getByText('ist auf diesem Rechner nicht installiert')).toBeVisible()
    await showExport(page)
    await expect(
      editor(page).locator('.open li', { hasText: '„Nirgends Sans“' }).getByRole('button', {
        name: 'Fließtext',
      }),
    ).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a template is saved as a file and loaded again, as a template of its own', async () => {
  const file = join(sandbox.base, 'Weitergabe.ezetta-template')
  const first = await openWithMenus({ EZETTA_TEST_TEMPLATE_EXPORT: file })
  try {
    await openEditor(first.page)
    await showTemplates(first.page)
    // A bundled template needs no file: it is in every copy of the app.
    expect((await menuOf(first.page, first.app, 'Monographie'))['Als Datei speichern …']).toBe(
      false,
    )
    await copyButton(first.page).click()
    await prompt(first.page).getByLabel('Name der Vorlage').fill('Zum Teilen')
    await prompt(first.page).getByRole('button', { name: 'OK' }).click()
    await choose(first.page, 'Fließtext')
    const size = editor(first.page).getByLabel('Größe', { exact: true })
    await size.fill('9.5pt')
    await size.press('Tab')
    await expect
      .poll(() => readFile(style('zum-teilen'), 'utf8').catch(() => ''))
      .toContain('9.5pt')
    await menuOf(first.page, first.app, 'Zum Teilen')
    await chooseInMenu(first.app, 'Als Datei speichern …')
    await expect(first.page.getByText('Vorlage gespeichert')).toBeVisible()
    expect((await readFile(file)).subarray(0, 2).toString()).toBe('PK')
  } finally {
    await first.app.close()
  }

  // Another machine: its own data folder, the same file.
  await rm(join(sandbox.userData, 'templates'), { recursive: true, force: true })
  const second = await openWithMenus({ EZETTA_TEST_TEMPLATE_IMPORT: file })
  try {
    await openEditor(second.page)
    await showTemplates(second.page)
    await expect(cards(second.page)).toHaveCount(25)
    await menuOf(second.page, second.app, 'Monographie')
    await chooseInMenu(second.app, 'Aus Datei laden …')
    await expect(second.page.getByText('Vorlage „Zum Teilen“ hinzugefügt')).toBeVisible()
    await expect(card(second.page, 'Zum Teilen')).toHaveAttribute('aria-current', 'true')
    await choose(second.page, 'Fließtext')
    await expect(editor(second.page).getByLabel('Größe', { exact: true })).toHaveAttribute(
      'data-value',
      '9.5pt',
    )
  } finally {
    await second.app.close()
  }
})

test('a heading is aligned with radio buttons and can have a line above and below it', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Mit Linien')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(readOnlyNote(page)).toHaveCount(0)
    await choose(page, 'Überschrift 2')

    // The alignment is a group of radio buttons; left is what the headings have.
    const group = editor(page).getByRole('radiogroup', { name: 'Ausrichtung' })
    await expect(group.getByRole('radio')).toHaveCount(3)
    await expect(group.getByRole('radio', { name: 'Links' })).toBeChecked()
    await group.getByRole('radio', { name: 'Zentriert' }).click()
    await expect(group.getByRole('radio', { name: 'Zentriert' })).toBeChecked()
    await expect
      .poll(() => readFile(style('mit-linien'), 'utf8').catch(() => ''))
      .toContain('align = "center"')

    // A line has its own fields, which are there once the line is switched on.
    await expect(editor(page).getByLabel('Länge')).toHaveCount(0)
    await editor(page).getByLabel('Linie unter der Überschrift').check()
    const thickness = editor(page).getByLabel('Stärke')
    await expect(thickness).toHaveAttribute('data-value', '0.5pt')
    await expect(editor(page).getByLabel('Länge')).toHaveAttribute('data-value', '100%')
    await expect(editor(page).getByLabel('Abstand zum Text')).toHaveAttribute('data-value', '0.4em')
    await thickness.fill('2pt')
    await thickness.press('Tab')
    await editor(page).getByLabel('Länge').fill('3cm')
    await editor(page).getByLabel('Länge').press('Tab')
    await expect
      .poll(() => readFile(style('mit-linien'), 'utf8'))
      .toContain('line_below_width = "3cm"')
    const toml = await readFile(style('mit-linien'), 'utf8')
    expect(toml).toContain('line_below = true')
    expect(toml).toContain('line_below_thickness = "2pt"')
    // The other line stays off, and the preview still works.
    await expect(editor(page).getByLabel('Linie über der Überschrift')).not.toBeChecked()
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the letter case of headings is chosen with radio buttons, and the properties are in groups', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Versalien')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(readOnlyNote(page)).toHaveCount(0)
    await choose(page, 'Überschrift 2')

    // The properties of a heading are in groups with a title each.
    for (const title of ['Schrift', 'Anordnung', 'Nummerierung']) {
      await expect(editor(page).getByRole('heading', { name: title, level: 4 })).toBeVisible()
    }
    // An element with one kind of property has no group title.
    await choose(page, 'Markierung')
    await expect(editor(page).getByRole('heading', { level: 4 })).toHaveCount(0)
    await choose(page, 'Überschrift 2')

    const group = editor(page).getByRole('radiogroup', { name: 'Schreibweise' })
    await expect(group.getByRole('radio')).toHaveCount(4)
    await expect(group.getByRole('radio', { name: 'Normal' })).toBeChecked()
    await group.getByRole('radio', { name: 'Kapitälchen' }).click()
    await expect(group.getByRole('radio', { name: 'Kapitälchen' })).toBeChecked()
    await expect
      .poll(() => readFile(style('versalien'), 'utf8').catch(() => ''))
      .toContain('text_case = "smallcaps"')
    await group.getByRole('radio', { name: 'Versalien' }).click()
    await expect.poll(() => readFile(style('versalien'), 'utf8')).toContain('text_case = "upper"')

    // A choice for all headings reaches every level, also the chapters, which set small caps
    // themselves in this template.
    await choose(page, 'Überschrift 1 (Kapitel)')
    await expect(group.getByRole('radio', { name: 'Kapitälchen' })).toBeChecked()
    await choose(page, 'Alle Überschriften')
    await group.getByRole('radio', { name: 'Versalien' }).click()
    await expect
      .poll(() => readFile(style('versalien'), 'utf8'))
      .toMatch(/\[element\.heading_1\][^[]*text_case = "upper"/)
    await choose(page, 'Überschrift 1 (Kapitel)')
    await expect(group.getByRole('radio', { name: 'Versalien' })).toBeChecked()
    await choose(page, 'Alle Überschriften')
    await group.getByRole('radio', { name: 'Normal' }).click()
    await choose(page, 'Überschrift 1 (Kapitel)')
    await expect(group.getByRole('radio', { name: 'Normal' })).toBeChecked()
    // The letter case is a modifier, which no level takes from above: a choice for all headings
    // is written on every level, and while the levels differ, none is chosen there.
    await expect
      .poll(() => readFile(style('versalien'), 'utf8'))
      .toMatch(/\[element\.heading_4\][^[]*text_case = "normal"/)
    await group.getByRole('radio', { name: 'Versalien' }).click()
    await choose(page, 'Alle Überschriften')
    for (const name of ['Normal', 'Versalien', 'Kapitälchen'])
      await expect(group.getByRole('radio', { name })).not.toBeChecked()
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('headings are numbered in the format and to the depth of the template, and the chips say so', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    '= Design <sec-design>\n\n== Stichprobe <sec-stichprobe>\n\nSiehe @sec-design und @sec-stichprobe.\n',
  )
  const { app, page } = await open({
    EZETTA_TEST_EXPORT: join(sandbox.base, 'Arbeit.pdf'),
  })
  try {
    // The sandbox's first sheet has a chapter of its own, so this one is the second.
    const chips = page.locator('.cm-content .cm-xref')
    await expect(chips).toHaveText(['Abschnitt 2', 'Abschnitt 2.1'])

    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Römisch')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(readOnlyNote(page)).toHaveCount(0)

    // Chapters in roman numerals, and numbers down to level 1 only.
    await choose(page, 'Überschrift 1 (Kapitel)')
    await editor(page).getByLabel('Zahlenformat').selectOption({ label: 'I, II, III' })
    await expect
      .poll(() => readFile(style('romisch'), 'utf8').catch(() => ''))
      .toContain('number_format = "roman"')
    await choose(page, 'Alle Überschriften')
    await expect(editor(page).getByLabel('Nummerieren bis')).toHaveValue('3')
    await editor(page)
      .getByLabel('Nummerieren bis')
      .selectOption({ label: 'Nur Ebene 1 (Kapitel)' })
    await expect.poll(() => readFile(style('romisch'), 'utf8')).toContain('number_depth = "1"')

    // The template shown is the export's: the export saves the profile with it; then the chips follow.
    const dialog = editor(page)
    await showExport(page)
    await dialog.getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog).toContainText('PDF gespeichert', { timeout: 60_000 })
    await dialog.getByRole('button', { name: 'Schließen' }).click()
    await expect(chips).toHaveText(['Abschnitt II', '„Stichprobe“'])
  } finally {
    await app.close()
  }
})

test('every text element has a font, and headings a letter spacing', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Schriften')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(readOnlyNote(page)).toHaveCount(0)

    // Elements that had no font before: each shows the one it takes from the body text.
    for (const name of ['Blockzitat', 'Abbildung', 'Tabelle', 'Fußnote', 'Inhaltsverzeichnis']) {
      await choose(page, name)
      // The captions are below the figure or the table: each has a font field of its own.
      await expect(editor(page).locator('[id$="-font"]').last()).toHaveAttribute(
        'data-value',
        'Libertinus Serif',
      )
    }
    await choose(page, 'Blockzitat')
    await editor(page).getByRole('button', { name: 'Schriftart', exact: true }).click()
    const typeface = editor(page).getByRole('searchbox', { name: 'Schriftart suchen …' })
    await typeface.fill('DejaVu Sans Mono')
    await typeface.press('Enter')
    await expect
      .poll(() => readFile(style('schriften'), 'utf8').catch(() => ''))
      .toContain('font = "DejaVu Sans Mono"')

    await choose(page, 'Alle Überschriften')
    const spacing = editor(page).getByLabel('Zeichenabstand')
    await expect(spacing).toHaveValue('')
    await spacing.fill('0.08em')
    await spacing.press('Tab')
    await expect
      .poll(() => readFile(style('schriften'), 'utf8'))
      .toContain('letter_spacing = "0.08em"')
    // The levels take it from all headings.
    await choose(page, 'Überschrift 2')
    await expect(editor(page).getByLabel('Zeichenabstand')).toHaveAttribute('data-value', '0.08em')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the text can be set in columns, with a gap, and figures can span them', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Zweispaltig')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(readOnlyNote(page)).toHaveCount(0)

    await choose(page, 'Papier und Ränder')
    for (const title of ['Für dieses Dokument', 'Ränder']) {
      await expect(editor(page).getByRole('heading', { name: title, level: 4 })).toBeVisible()
    }
    const group = editor(page).getByRole('radiogroup', { name: 'Spalten' })
    await expect(group.getByRole('radio')).toHaveCount(3)
    await expect(group.getByRole('radio', { name: 'Eine' })).toBeChecked()
    await group.getByRole('radio', { name: 'Zwei' }).click()
    await expect(group.getByRole('radio', { name: 'Zwei' })).toBeChecked()
    await expect
      .poll(() => readFile(style('zweispaltig'), 'utf8').catch(() => ''))
      .toContain('columns = "2"')
    const gap = editor(page).getByLabel('Spaltenabstand')
    await expect(gap).toHaveAttribute('data-value', '1cm')
    await gap.fill('0.6cm')
    await gap.press('Tab')
    await expect
      .poll(() => readFile(style('zweispaltig'), 'utf8'))
      .toContain('column_gap = "0.6cm"')

    await choose(page, 'Abbildung')
    await editor(page).getByLabel('Über alle Spalten').check()
    await expect.poll(() => readFile(style('zweispaltig'), 'utf8')).toContain('span_columns = true')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

/** Makes a copy of a template with this name and waits until it is the one shown. */
test('a change to a template is taken back with Cmd+Z, and Escape gives up what is typed in a field', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Schritte')
    const toml = () => readFile(style('schritte'), 'utf8').catch(() => '')
    await choose(page, 'Überschrift 2')
    const properties = editor(page).locator('.columns > .properties')
    const size = properties.locator('#prop-heading_2-size')
    const before = await size.inputValue()
    await size.fill('2em')
    await size.press('Tab')
    await expect.poll(toml).toContain('size = "2em"')
    const align = editor(page).getByRole('radiogroup', { name: 'Ausrichtung' })
    await align.getByRole('radio', { name: 'Zentriert' }).click()
    await expect.poll(toml).toContain('align = "center"')

    // One step back for each change, newest first; with Shift a step is made again.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(toml).not.toContain('align = "center"')
    expect(await toml()).toContain('size = "2em"')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(toml).not.toContain('size = "2em"')
    await expect(size).toHaveValue(before)
    await page.keyboard.press(`${MOD}+Shift+z`)
    await expect.poll(toml).toContain('size = "2em"')
    await expect(size).toHaveValue('2')

    // Escape in a field that is being typed in gives up the typing, and the dialog stays.
    await size.click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('7')
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeVisible()
    await expect(size).toHaveValue('2')
    await size.press('Tab')
    expect(await toml()).toContain('size = "2em"')
    expect(await toml()).not.toContain('size = "7em"')
    // Escape with nothing typed closes the dialog, as everywhere.
    await size.click()
    await page.keyboard.press('Escape')
    await expect(editor(page)).toHaveCount(0)
    expect(await toml()).toContain('size = "2em"')
  } finally {
    await app.close()
  }
})

async function makeCopy(page: Page, name: string) {
  await copyButton(page).click()
  await prompt(page).getByLabel('Name der Vorlage').fill(name)
  await prompt(page).getByRole('button', { name: 'OK' }).click()
  await expect(readOnlyNote(page)).toHaveCount(0)
}

test('headers, footers and the page number are set with three places each', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Kopfzeilen')
    const toml = () => readFile(style('kopfzeilen'), 'utf8').catch(() => '')

    // The footer has the page number in the middle, the header the chapter and the section.
    await choose(page, 'Fußzeile')
    await expect(editor(page).getByLabel('Mitte', { exact: true })).toHaveValue('page')
    await choose(page, 'Kopfzeile')
    await expect(editor(page).getByLabel('Links', { exact: true })).toHaveValue('chapter_number')
    await expect(editor(page).getByLabel('Mitte', { exact: true })).toHaveValue('none')
    await expect(editor(page).getByLabel('Rechts', { exact: true })).toHaveValue('section_number')
    await editor(page)
      .getByLabel('Links', { exact: true })
      .selectOption({ label: 'Titel der Arbeit' })
    await editor(page).getByLabel('Rechts', { exact: true }).selectOption({ label: 'Kapitel' })
    await expect.poll(toml).toContain('slot_right = "chapter"')
    await expect.poll(toml).toContain('slot_left = "title"')

    // The divider has its own fields, there while it is switched on.
    await expect(editor(page).getByLabel('Stärke')).toHaveAttribute('data-value', '0.4pt')
    await editor(page).getByLabel('Trennlinie').uncheck()
    await expect(editor(page).getByLabel('Abstand zum Text', { exact: true })).toHaveCount(0)
    await editor(page).getByLabel('Trennlinie').check()
    await editor(page).getByLabel('Auf geraden Seiten spiegeln').uncheck()
    await expect.poll(toml).toContain('mirror = false')

    await choose(page, 'Seitenzahl')
    await editor(page).getByLabel('Darstellung').selectOption({ label: 'Mit Wort (Seite 3)' })
    await editor(page).getByLabel('Zahlen im Vorspann').selectOption({ label: 'I, II, III' })
    await expect.poll(toml).toContain('page_style = "prefix"')
    await expect.poll(toml).toContain('front_format = "roman"')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('tables have rules, a header and stripes; a block quote can have lines on its sides, a background, its source on a line of its own and its translation beside it', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Tabellen')
    const toml = () => readFile(style('tabellen'), 'utf8').catch(() => '')

    await choose(page, 'Tabelle')
    // The rules are chosen by their pictures.
    const rules = editor(page).getByRole('radiogroup', { name: 'Linien', exact: true })
    await expect(rules.getByRole('radio', { name: 'Wissenschaftlich (3 Linien)' })).toBeChecked()
    await rules.getByRole('radio', { name: 'Gitter' }).click()
    await editor(page).getByLabel('Kopfzeile fett').check()
    await setColor(page, 'prop-table-stripe_fill', '#f0f0f0')
    await editor(page)
      .getByRole('radiogroup', { name: 'Ausrichtung der Zellen' })
      .getByRole('radio', { name: 'Zentriert' })
      .click()
    await expect.poll(toml).toContain('cell_align = "center"')
    await expect.poll(toml).toContain('stripe_fill = "#f0f0f0"')
    await expect.poll(toml).toContain('border_style = "grid"')
    await expect.poll(toml).toContain('header_bold = true')
    // A subheading and the footer of a table have values of their own.
    await editor(page).getByLabel('Zwischenüberschrift fett').check()
    await editor(page).getByLabel('Zwischenüberschrift kursiv').uncheck()
    await editor(page).getByLabel('Fußzeile fett').check()
    await setColor(page, 'prop-table-footer_fill', '#e0e0e0')
    await expect.poll(toml).toContain('subhead_bold = true')
    await expect.poll(toml).toContain('subhead_italic = false')
    await expect.poll(toml).toContain('footer_bold = true')
    await expect.poll(toml).toContain('footer_fill = "#e0e0e0"')

    await choose(page, 'Blockzitat')
    // The look of the lines is there as soon as one side has a line.
    await expect(editor(page).locator('#prop-quote-border_thickness')).toHaveCount(0)
    // Each side is a button with a picture of it, pressed while the side has a line.
    const sides = editor(page).getByRole('group', { name: 'Seiten', exact: true })
    await expect(sides.getByRole('button')).toHaveCount(4)
    await expect(sides.getByRole('checkbox')).toHaveCount(0)
    await sides.getByRole('button', { name: 'Links', exact: true }).click()
    await sides.getByRole('button', { name: 'Oben', exact: true }).click()
    await expect(sides.getByRole('button', { name: 'Links', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(sides.getByRole('button', { name: 'Unten', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await expect(editor(page).locator('#prop-quote-border_thickness')).toHaveAttribute(
      'data-value',
      '2pt',
    )
    const gap = editor(page).getByLabel('Abstand zum Text', { exact: true })
    await expect(gap).toHaveAttribute('data-value', '0.8em')
    const padding = editor(page).getByLabel('Innenabstand')
    await padding.fill('0.5em')
    await padding.press('Tab')
    await expect.poll(toml).toContain('padding = "0.5em"')
    await expect.poll(toml).toContain('border_left = true')
    await expect.poll(toml).toContain('border_top = true')
    // The source follows the quote's last word, or stands on a line of its own at the right.
    const source = editor(page).getByRole('radiogroup', { name: 'Quelle', exact: true })
    await expect(source.getByRole('radio', { name: 'Nach dem Zitat' })).toBeChecked()
    await source.getByRole('radio', { name: 'Eigene Zeile rechts' }).click()
    await expect.poll(toml).toContain('source_position = "line"')

    // A translation: under its original (with its distance to it) or beside it (with the gap).
    await choose(page, 'Übersetzung')
    const position = editor(page).getByRole('radiogroup', { name: 'Stellung', exact: true })
    await expect(position.getByRole('radio', { name: 'Unter dem Original' })).toBeChecked()
    await expect(editor(page).locator('#prop-translation-above')).toHaveAttribute(
      'data-value',
      '0.75em',
    )
    await expect(editor(page).locator('#prop-translation-column_gap')).toHaveCount(0)
    await position.getByRole('radio', { name: 'Neben dem Original' }).click()
    await expect.poll(toml).toContain('translation_position = "side"')
    await expect(editor(page).locator('#prop-translation-above')).toHaveCount(0)
    await expect(editor(page).locator('#prop-translation-column_gap')).toHaveAttribute(
      'data-value',
      '1.5em',
    )
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a divider is set on a page of its own: its mark, where it stands, the space around it and its rule', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Trenner')
    const toml = () => readFile(style('trenner'), 'utf8').catch(() => '')

    await choose(page, 'Trenner')
    const drawn = editor(page).locator('.desk .divider')
    await expect(drawn.locator('.asterisks')).toBeVisible()
    // The rule's length and weight are there only for a rule.
    await expect(editor(page).locator('#prop-divider-width')).toHaveCount(0)
    await expect(editor(page).locator('#prop-divider-rule_width')).toHaveCount(0)
    const mark = editor(page).getByRole('radiogroup', { name: 'Zeichen', exact: true })
    await expect(mark.getByRole('radio', { name: 'Sternchen (* * *)' })).toBeChecked()
    await mark.getByRole('radio', { name: 'Linie' }).click()
    await expect.poll(toml).toContain('divider_mark = "line"')
    await expect(drawn.locator('.rule')).toBeVisible()
    for (const [id, value] of [
      ['width', '60%'],
      ['rule_width', '1pt'],
      ['above', '2em'],
      ['below', '3em'],
    ] as const) {
      const field = editor(page).locator(`#prop-divider-${id}`)
      await field.fill(value)
      await field.press('Tab')
    }
    await editor(page)
      .getByRole('radiogroup', { name: 'Ausrichtung', exact: true })
      .getByRole('radio', { name: 'Links' })
      .click()
    await expect.poll(toml).toContain('width = "60%"')
    await expect.poll(toml).toContain('rule_width = "1pt"')
    await expect.poll(toml).toContain('above = "2em"')
    await expect.poll(toml).toContain('below = "3em"')
    await expect.poll(toml).toContain('align = "left"')
    await expect(drawn).toHaveClass(/left/)
    // A rule can be two lines: two alike, or a heavy and a fine one.
    await expect(drawn.locator('.rule')).toHaveCount(1)
    await editor(page).getByLabel('Art der Linie').selectOption({ label: 'Fett über fein' })
    await expect.poll(toml).toContain('rule_style = "thick_thin"')
    await expect(drawn.locator('.rule')).toHaveCount(2)
    // A mark of one's own: an ornament or a few signs, typed into a field that is there with it.
    const own = editor(page).locator('#prop-divider-divider_text')
    await expect(own).toHaveCount(0)
    await mark.getByRole('radio', { name: 'Eigenes Zeichen' }).click()
    await expect.poll(toml).toContain('divider_mark = "custom"')
    await expect(editor(page).locator('#prop-divider-rule_style')).toHaveCount(0)
    await expect(drawn.locator('.own')).toHaveText('❦')
    await own.fill('❧ ❧')
    await own.press('Tab')
    await expect.poll(toml).toContain('divider_text = "❧ ❧"')
    await expect(drawn.locator('.own')).toHaveText('❧ ❧')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('an image can have a border, whose other values appear with its width', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Rahmen')
    const toml = () => readFile(style('rahmen'), 'utf8').catch(() => '')

    await choose(page, 'Abbildung')
    await editor(page)
      .getByRole('radiogroup', { name: 'Ausrichtung' })
      .first()
      .getByRole('radio', { name: 'Rechts' })
      .click()
    await expect.poll(toml).toContain('align = "right"')
    await expect(editor(page).locator('#prop-figure-frame_radius')).toHaveCount(0)
    for (const [id, value] of [
      ['frame_width', '1pt'],
      ['frame_color', '#b00020'],
      ['frame_radius', '4pt'],
      ['frame_distance', '3pt'],
    ] as const) {
      if (id.endsWith('color')) {
        await setColor(page, `prop-figure-${id}`, value)
        continue
      }
      const field = editor(page).locator(`#prop-figure-${id}`)
      await field.fill(value)
      await field.press('Tab')
    }
    await expect.poll(toml).toContain('frame_width = "1pt"')
    await expect.poll(toml).toContain('frame_color = "#b00020"')
    await expect.poll(toml).toContain('frame_radius = "4pt"')
    await expect.poll(toml).toContain('frame_distance = "3pt"')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a list has a colour, space around it, and bullets and numbers of their own look', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Listen')
    const toml = () => readFile(style('listen'), 'utf8').catch(() => '')

    await choose(page, 'Aufzählungen')
    for (const [id, value] of [
      ['color', '#333355'],
      ['above', '1.5em'],
      ['below', '2em'],
      ['list_indent', '3em'],
      ['level_indent', '1em'],
      ['marker_color', '#b00020'],
    ] as const) {
      if (id.endsWith('color')) {
        await setColor(page, `prop-list-${id}`, value)
        continue
      }
      const field = editor(page).locator(`#prop-list-${id}`)
      await field.fill(value)
      await field.press('Tab')
    }
    await editor(page).locator('#prop-list-marker_weight').selectOption('bold')
    await expect.poll(toml).toContain('marker_color = "#b00020"')
    await expect.poll(toml).toContain('above = "1.5em"')
    await expect.poll(toml).toContain('below = "2em"')
    await expect.poll(toml).toContain('marker_weight = "bold"')
    await expect.poll(toml).toContain('list_indent = "3em"')
    await expect.poll(toml).toContain('level_indent = "1em"')

    // A term list is an entry of its own beside them: its indent, and the indent of the rows
    // after an item's first. What it does not set is the lists' value, which its field shows.
    await choose(page, 'Begriffsliste')
    await expect(editor(page).getByRole('heading', { name: 'Begriffsliste' })).toBeVisible()
    const indent = editor(page).locator('#prop-terms-list_indent')
    const rows = editor(page).locator('#prop-terms-hanging_indent')
    await expect(editor(page).getByLabel('Einzug ab Zeile 2')).toHaveCount(1)
    await expect(indent).toHaveValue('3')
    await expect(rows).toHaveValue('2')
    // Its picture names these distances where they are, and holds no field: a click on a value
    // in it leads to the value's row.
    const picture = editor(page).locator('.columns > .properties .figure')
    await expect(picture).toHaveCount(1)
    await expect(picture.locator('input, select, button')).toHaveCount(0)
    await expect(picture).toContainText('Einzug ab Zeile 2')
    const hanging = picture.locator('label[for="prop-terms-hanging_indent"]')
    await expect(hanging.first()).toHaveText('2 em')
    await hanging.first().click()
    await expect(rows).toBeFocused()
    await indent.fill('1.5em')
    await indent.press('Tab')
    await rows.fill('4em')
    await rows.press('Tab')
    await expect(hanging.first()).toHaveText('4 em')
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*list_indent = "1\.5em"/)
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*hanging_indent = "4em"/)
    // Like a block quote it can be a box: a background, padding, and a line on any side, whose
    // look shows once a side has one. And it has a type of its own.
    await expect(editor(page).locator('#prop-terms-font')).toBeVisible()
    await setColor(page, 'prop-terms-fill', '#f3f0e8')
    const padding = editor(page).locator('#prop-terms-padding')
    await padding.fill('0.8em')
    await padding.press('Tab')
    await expect(editor(page).locator('#prop-terms-border_thickness')).toHaveCount(0)
    await editor(page).locator('#prop-terms-border_left').click()
    await expect(editor(page).locator('#prop-terms-border_thickness')).toHaveValue('0,5')
    await setColor(page, 'prop-terms-border_color', '#7a1f2b')
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*fill = "#f3f0e8"/)
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*padding = "0\.8em"/)
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*border_left = true/)
    await expect.poll(toml).toMatch(/\[element\.terms\][^[]*border_color = "#7a1f2b"/)
    // The picture draws the list's ground and its line.
    await expect(picture.locator('.items.filled')).toHaveCSS('border-left-style', 'solid')
    // The term is a part of the list with a type of its own: bold unless the template says so.
    await expect(editor(page).getByRole('heading', { name: 'Begriff', exact: true })).toBeVisible()
    await expect(editor(page).locator('#prop-terms_term-weight')).toHaveValue('bold')
    await editor(page).locator('#prop-terms_term-weight').selectOption('regular')
    await setColor(page, 'prop-terms_term-color', '#7a1f2b')
    await expect.poll(toml).toMatch(/\[element\.terms_term\][^[]*weight = "regular"/)
    await expect.poll(toml).toMatch(/\[element\.terms_term\][^[]*color = "#7a1f2b"/)
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the numbers of headings have a text before and after them and a separator, and the contents a depth', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Nummern')
    const toml = () => readFile(style('nummern'), 'utf8').catch(() => '')

    await choose(page, 'Alle Überschriften')
    await editor(page).getByLabel('Trenner der Ebenen').selectOption({ label: 'Bindestrich (1-2)' })
    const suffix = editor(page).getByLabel('Text nach der Nummer')
    await suffix.fill('.')
    await suffix.press('Tab')
    await editor(page)
      .getByRole('radiogroup', { name: 'Umbruch langer Titel' })
      .getByRole('radio', { name: 'Hängend' })
      .click()
    await expect.poll(toml).toContain('number_style = "hanging"')
    await expect.poll(toml).toContain('number_separator = "dash"')
    await expect.poll(toml).toContain('number_suffix = "."')

    // The text before a number keeps its space.
    await choose(page, 'Überschrift 1 (Kapitel)')
    const prefix = editor(page).getByLabel('Text vor der Nummer')
    await prefix.fill('Kapitel ')
    await prefix.press('Tab')
    await expect.poll(toml).toContain('number_prefix = "Kapitel "')
    await prefix.fill('#panic()')
    await prefix.press('Tab')
    await expect(editor(page).getByRole('alert')).toContainText('kein gültiger Wert')
    await expect.poll(toml).toContain('number_prefix = "Kapitel "')

    await choose(page, 'Inhaltsverzeichnis')
    await editor(page).getByLabel('Ebenen anzeigen').selectOption({ label: 'Bis Ebene 2' })
    await editor(page).getByLabel('Füllzeichen').selectOption({ label: 'Keine' })
    const title = editor(page).getByLabel('Titel', { exact: true })
    await title.fill('Inhalt')
    await title.press('Tab')
    await expect.poll(toml).toContain('title_text = "Inhalt"')
    await expect.poll(toml).toContain('show_depth = "2"')
    await expect.poll(toml).toContain('leader = "none"')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
  } finally {
    await app.close()
  }
})

test('the options of the export dialog can get another default, or not be offered', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Optionen')
    const custom = () =>
      readFile(join(sandbox.userData, 'templates', 'optionen', 'custom.toml'), 'utf8').catch(
        () => '',
      )

    await editor(page)
      .getByRole('navigation', { name: 'Elemente' })
      .getByRole('button', { name: 'Optionen', exact: true })
      .click()
    // Where the title stands is a choice of three: here its default becomes "above the text".
    const title = editor(page).locator('#option-title_place')
    await expect(title).toHaveValue('page')
    await title.selectOption({ label: 'Über dem Text' })
    const figures = editor(page).locator('.option', { hasText: 'Abbildungsverzeichnis' })
    await figures.getByLabel('Im Exportdialog anbieten').uncheck()
    const contents = editor(page).getByLabel('Inhaltsverzeichnis', { exact: true })
    await expect(contents).toBeChecked()
    await contents.uncheck()
    // Each change is written on its own: wait for both.
    await expect.poll(custom).toContain('default = false')
    await expect.poll(custom).toContain('hidden = true')

    // The export dialog shows the defaults, and not the option that is left out.
    await showExport(page)
    const dialog = editor(page)
    await expect(dialog.locator('#export-option-title_place')).toHaveValue('head')
    await expect(dialog.getByLabel('Inhaltsverzeichnis')).not.toBeChecked()
    await expect(dialog.getByLabel('Abbildungsverzeichnis')).toHaveCount(0)

    // The bundled template is not changed.
    await showTemplates(page)
    await card(page, 'Monographie').click()
    await showExport(page)
    await expect(dialog.getByLabel('Abbildungsverzeichnis')).toHaveCount(1)
    await expect(dialog.locator('#export-option-title_place')).toHaveValue('page')
  } finally {
    await app.close()
  }
})

test('a chapter can start on the next right-hand page', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Rechts')
    await choose(page, 'Überschrift 1 (Kapitel)')
    const breaks = editor(page).getByRole('radiogroup', { name: 'Umbruch davor' })
    await expect(breaks.getByRole('radio', { name: 'Neue Seite', exact: true })).toBeChecked()
    await breaks.getByRole('radio', { name: 'Neue rechte Seite (mit Leerseite)' }).click()
    await expect
      .poll(() => readFile(style('rechts'), 'utf8').catch(() => ''))
      .toContain('break_before = "odd"')
    await choose(page, 'Überschrift 2')
    await expect(breaks.getByRole('radio', { name: 'Kein Umbruch' })).toBeChecked()
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the bibliography has a title of its own, an indent and a space between entries', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Quellen')
    const toml = () => readFile(style('quellen'), 'utf8').catch(() => '')
    await choose(page, 'Literaturverzeichnis')
    await editor(page).getByLabel('Titel', { exact: true }).fill('Quellen')
    await editor(page).getByLabel('Titel', { exact: true }).press('Tab')
    const indent = editor(page).getByLabel('Einzug ab Zeile 2')
    await indent.fill('2em')
    await indent.press('Tab')
    const gap = editor(page).getByLabel('Eintragsabstand')
    await gap.fill('1em')
    await gap.press('Tab')
    await expect.poll(toml).toContain('entry_spacing = "1em"')
    await expect.poll(toml).toContain('title_text = "Quellen"')
    await expect.poll(toml).toContain('hanging_indent = "2em"')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('captions have a position and a mark, and references can use other words that the chips follow', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    '= Design <sec-design>\n\nSiehe @sec-design.\n\n#figure(caption: [Die Summe])[\n```r\nsum(x)\n```\n] <lst-sum>\n',
  )
  const { app, page } = await open({ EZETTA_TEST_EXPORT: join(sandbox.base, 'Arbeit.pdf') })
  try {
    const chips = page.locator('.cm-content .cm-xref')
    const listing = page.locator('.cm-content .cm-code-caption-number')
    await expect(chips).toHaveText(['Abschnitt 2'])
    await expect(listing).toHaveText('Listing 1:')
    await openEditor(page)
    await makeCopy(page, 'Beschriftung')
    const toml = () => readFile(style('beschriftung'), 'utf8').catch(() => '')

    await choose(page, 'Abbildung')
    const position = editor(page).getByRole('radiogroup', { name: 'Stellung' }).first()
    await expect(position.getByRole('radio', { name: 'Unter dem Objekt' })).toBeChecked()
    await position.getByRole('radio', { name: 'Über dem Objekt' }).click()
    await editor(page)
      .getByLabel('Zeichen nach der Nummer')
      .selectOption({ label: 'Punkt (Abbildung 1. Text)' })
    await editor(page)
      .getByRole('radiogroup', { name: 'Ausrichtung' })
      .last()
      .getByRole('radio', { name: 'Links' })
      .click()
    await expect.poll(toml).toContain('align = "left"')
    // The distance to the figure, a width no wider than it, and a label of its own look.
    const distance = editor(page).locator('#prop-figure_caption-caption_gap')
    await distance.fill('1.5em')
    await distance.press('Tab')
    await expect.poll(toml).toContain('caption_gap = "1.5em"')
    await editor(page).locator('#prop-figure_caption-caption_fit').check()
    await expect.poll(toml).toContain('caption_fit = true')
    await editor(page).locator('#prop-figure_caption-label_weight').selectOption('bold')
    await expect.poll(toml).toContain('label_weight = "bold"')
    await setColor(page, 'prop-figure_caption-label_color', '#b00020')
    await expect.poll(toml).toContain('label_color = "#b00020"')
    await editor(page).getByLabel('Schriftstil').first().selectOption({ label: 'Aufrecht' })
    await expect.poll(toml).toContain('label_style = "normal"')

    // Tables have the same, and say so in their own words.
    await choose(page, 'Tabelle')
    await expect(editor(page).getByLabel('Auf Tabellenbreite begrenzen')).toBeVisible()
    const tableDistance = editor(page).locator('#prop-table_caption-caption_gap')
    await tableDistance.fill('0.9em')
    await tableDistance.press('Tab')
    await expect.poll(toml).toContain('caption_gap = "0.9em"')
    await editor(page).locator('#prop-table_caption-caption_fit').check()
    await expect.poll(toml).toContain('caption_position = "above"')
    await expect.poll(toml).toContain('caption_separator = "period"')

    // So has the caption of a listing, under the code's own values. Its code is as wide as the
    // text, so there is no width to limit it to.
    await choose(page, 'Code')
    await expect(
      editor(page).getByRole('heading', { name: 'Beschriftung des Listings' }),
    ).toBeVisible()
    await expect(editor(page).locator('#prop-code_caption-caption_fit')).toHaveCount(0)
    const codeDistance = editor(page).getByLabel('Abstand zum Code')
    await codeDistance.fill('0.4em')
    await codeDistance.press('Tab')
    await expect.poll(toml).toContain('caption_gap = "0.4em"')
    await editor(page).locator('#prop-code_caption-caption_separator').selectOption('dash')
    await expect.poll(toml).toMatch(/\[element\.code_caption\][^[]*caption_separator = "dash"/)

    await choose(page, 'Querverweise')
    const word = editor(page).getByLabel('Wort für Abschnitte')
    await word.fill('Kap.')
    await word.press('Tab')
    await expect.poll(toml).toContain('supplement_section = "Kap."')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)

    // The export saves the profile; then the chips use the word.
    const dialog = editor(page)
    await showExport(page)
    await dialog.getByRole('button', { name: 'PDF exportieren …' }).click()
    await expect(dialog).toContainText('PDF gespeichert', { timeout: 60_000 })
    await dialog.getByRole('button', { name: 'Schließen' }).click()
    await expect(chips).toHaveText(['Kap. 2'])
    // And the caption of the listing has its own mark after the number, not the figure's.
    await expect(listing).toHaveText('Listing 1 –')
  } finally {
    await app.close()
  }
})

test('a chapter can begin with an initial, its number on a line of its own, and a ground behind its heading', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Auftakt')
    const toml = () => readFile(style('auftakt'), 'utf8').catch(() => '')

    // The initial is an element of the text: there is none until it has a height.
    await choose(page, 'Initiale am Kapitelanfang')
    const height = editor(page).getByLabel('Höhe', { exact: true })
    await expect(height).toHaveValue('none')
    await height.selectOption({ label: 'Drei Zeilen' })
    await expect.poll(toml).toMatch(/\[element\.initial\][^[]*initial_lines = "3"/)

    // The number of a chapter on a line of its own: its look is a part of the chapter's heading,
    // which is there while the switch is on.
    await choose(page, 'Überschrift 1 (Kapitel)')
    const part = editor(page).getByRole('heading', { name: 'Kapitelnummer', level: 3 })
    await expect(part).toHaveCount(0)
    await editor(page).getByRole('checkbox', { name: 'Nummer auf eigener Zeile' }).check()
    await expect.poll(toml).toContain('number_line = true')
    await expect(part).toBeVisible()
    const distance = editor(page).locator('#prop-heading_1_number-below')
    await distance.fill('1.5em')
    await distance.press('Tab')
    await expect.poll(toml).toMatch(/\[element\.heading_1_number\][^[]*below = "1.5em"/)

    // A ground behind the heading: its padding is offered once there is one.
    const padding = editor(page).locator('#prop-heading_1-padding')
    await expect(padding).toHaveCount(0)
    await setColor(page, 'prop-heading_1-fill', '#000000')
    await expect.poll(toml).toMatch(/\[element\.heading_1\][^[]*fill = "#000000"/)
    await expect(padding).toBeVisible()

    // Each part of the title page that is words has a letter case, and small letters are one of
    // them: the lines above the title, the title, the subtitle, the author, the date, the foot.
    await choose(page, 'Titelseite')
    const cases = editor(page).getByRole('radiogroup', { name: 'Schreibweise' })
    await expect(cases).toHaveCount(6)
    await cases.nth(1).getByRole('radio', { name: 'Kleinbuchstaben' }).click()
    await expect.poll(toml).toMatch(/\[element\.title_page_title\][^[]*text_case = "lower"/)
  } finally {
    await app.close()
  }
})

test('lists, footnotes, equations and code blocks can be set', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Mehr')
    const toml = () => readFile(style('mehr'), 'utf8').catch(() => '')

    await choose(page, 'Aufzählungen')
    await editor(page).getByLabel('Aufzählungszeichen').selectOption({ label: 'Strich (–)' })
    await editor(page).getByLabel('Nummerierte Listen').selectOption({ label: 'a) b) c)' })
    const gap = editor(page).getByLabel('Abstand zwischen den Punkten')
    await gap.fill('0.8em')
    await gap.press('Tab')
    await expect.poll(toml).toContain('item_spacing = "0.8em"')
    await expect.poll(toml).toContain('marker = "dash"')
    await expect.poll(toml).toContain('enum_format = "letter_paren"')

    await choose(page, 'Fußnote')
    const indent = editor(page).getByLabel('Einzug der Fußnoten')
    await indent.fill('2em')
    await indent.press('Tab')
    const between = editor(page).getByLabel('Abstand zwischen den Fußnoten')
    await between.fill('0.8em')
    await between.press('Tab')
    await expect.poll(toml).toContain('note_gap = "0.8em"')
    // The line spacing of the notes: as the document's, or one of their own.
    const spacing = editor(page).locator('#prop-footnote-line_height')
    await expect(spacing).toHaveValue('')
    await spacing.fill('1')
    await spacing.press('Tab')
    await expect.poll(toml).toContain('line_height = "1"')
    // A factor of single spacing from 1 to 3: anything else is refused.
    await spacing.fill('5')
    await spacing.press('Tab')
    await expect(editor(page).getByRole('alert')).toContainText('kein gültiger Wert')
    await expect.poll(toml).toContain('note_indent = "2em"')
    // The number: its format, the marker in the text, the number in the note, and its colour.
    for (const title of ['Nummer', 'Trennlinie'])
      await expect(editor(page).getByRole('heading', { name: title, level: 4 })).toBeVisible()
    const marker = editor(page).getByLabel('Zeichen im Text')
    await expect(marker).toHaveValue('super')
    await marker.selectOption({ label: 'Eckige Klammern ([1])' })
    await expect.poll(toml).toContain('marker_style = "brackets"')
    await editor(page)
      .getByLabel('Nummer in der Fußnote')
      .selectOption({ label: 'Normal mit Punkt (1.)' })
    await expect.poll(toml).toContain('entry_number = "period"')
    await editor(page).getByLabel('Zahlenformat').selectOption({ label: '*, †, ‡, §' })
    await expect.poll(toml).toContain('note_numbering = "symbols"')
    // The rule: its style and colour; without a rule its look is not asked for.
    const rule = editor(page).getByLabel('Linienart', { exact: true })
    await rule.selectOption({ label: 'Gestrichelt' })
    await expect.poll(toml).toContain('separator_style = "dashed"')
    await expect(editor(page).locator('#prop-footnote-separator_color')).toBeVisible()
    await rule.selectOption({ label: 'Keine' })
    await expect.poll(toml).toContain('separator_style = "none"')
    await expect(editor(page).locator('#prop-footnote-separator_color')).toHaveCount(0)
    await expect(editor(page).getByLabel('Linienlänge')).toHaveCount(0)

    await choose(page, 'Formeln')
    await editor(page).getByLabel('Nummernstellung').selectOption({ label: 'Links' })
    await expect.poll(toml).toContain('number_side = "left"')
    // The math font is one of the two the app brings; the colours and the space around a formula
    // of its own are the template's.
    const mathFont = editor(page).getByLabel('Mathematikschrift')
    await expect(mathFont.locator('option')).toHaveText([
      'New Computer Modern Math',
      'Libertinus Math',
    ])
    await mathFont.selectOption({ label: 'Libertinus Math' })
    await expect.poll(toml).toContain('math_font = "libertinus"')
    const above = editor(page).locator('#prop-equation-above')
    await above.fill('1.5em')
    await above.press('Tab')
    await expect.poll(toml).toContain('above = "1.5em"')
    await setColor(page, 'prop-equation-number_color', '#b00020')
    await expect.poll(toml).toContain('number_color = "#b00020"')
    await expect(editor(page).getByRole('heading', { name: 'Nummer', level: 4 })).toHaveCount(1)

    await choose(page, 'Code')
    await setColor(page, 'prop-code-fill', '#eeeeee')
    const radius = editor(page).getByLabel('Eckenradius')
    await radius.fill('4pt')
    await radius.press('Tab')
    await expect.poll(toml).toContain('radius = "4pt"')
    await expect.poll(toml).toContain('fill = "#eeeeee"')
    // A code block can have a border: all around, or a line above and one below. Its weight and
    // colour show once there is one, and lines have no corners to round.
    const border = editor(page).getByRole('radiogroup', { name: 'Rahmen' })
    await expect(border.getByRole('radio', { name: 'Kein Rahmen' })).toBeChecked()
    await expect(editor(page).locator('#prop-code-border_thickness')).toHaveCount(0)
    await border.getByRole('radio', { name: 'Rundum' }).click()
    await expect.poll(toml).toContain('box_border = "around"')
    const thickness = editor(page).locator('#prop-code-border_thickness')
    await thickness.fill('1pt')
    await thickness.press('Tab')
    await expect.poll(toml).toContain('border_thickness = "1pt"')
    await setColor(page, 'prop-code-border_color', '#1a56b0')
    await expect.poll(toml).toContain('border_color = "#1a56b0"')
    await expect(radius).toBeVisible()
    await border.getByRole('radio', { name: 'Oben und unten' }).click()
    await expect.poll(toml).toContain('box_border = "ends"')
    await expect(radius).toHaveCount(0)
    await expect(thickness).toBeVisible()
    // Code in the text is a part of the entry, with a colour and a ground of its own: unset, it is
    // as the code block and has no ground.
    await expect(editor(page).getByRole('heading', { name: 'Code im Text' })).toBeVisible()
    await expect(editor(page).locator('#prop-code_inline-color')).toContainText('Wie der Codeblock')
    await expect(editor(page).locator('#prop-code_inline-fill')).toContainText('Keiner')
    await setColor(page, 'prop-code_inline-color', '#8a1c1c')
    await setColor(page, 'prop-code_inline-fill', '#f0f0f0')
    await expect.poll(toml).toMatch(/\[element\.code_inline\][^[]*color = "#8a1c1c"/)
    await expect.poll(toml).toMatch(/\[element\.code_inline\][^[]*fill = "#f0f0f0"/)
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a colour can name a colour of the palette, and follows it when the palette changes', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Palette')
    const toml = () => readFile(style('palette'), 'utf8').catch(() => '')

    // The colours have an entry of their own under the elements.
    await choose(page, 'Farben')
    await expect(editor(page).getByRole('heading', { name: 'Farben' })).toBeVisible()
    await expect(editor(page).locator('#prop-palette-accent')).toHaveAttribute(
      'data-value',
      '#7a1f2b',
    )
    // The palette's own colours are colours, not names.
    await expect(editor(page).getByRole('group', { name: 'Farbe aus der Palette' })).toHaveCount(0)
    await setColor(page, 'prop-palette-accent', '#b00020')
    await expect.poll(toml).toContain('accent = "#b00020"')

    await choose(page, 'Überschrift 2')
    // The colours of the palette are in the swatch's popover, by name.
    const swatch = editor(page).locator('#prop-heading_2-color')
    const tone = (name: string) =>
      editor(page)
        .getByRole('group', { name: 'Farbe aus der Palette' })
        .getByRole('button', { name, exact: true })
    await swatch.click()
    await tone('Akzentfarbe').click()
    await expect.poll(toml).toContain('color = "accent"')
    await expect(swatch).toHaveText('Akzentfarbe')
    await expect(swatch).toHaveAttribute('data-value', 'accent')
    await swatch.click()
    await expect(tone('Akzentfarbe')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)

    // Back to a colour of its own: the colour it had.
    await swatch.click()
    await tone('Akzentfarbe').click()
    await expect(swatch).toHaveAttribute('data-value', '#b00020')
  } finally {
    await app.close()
  }
})

test('the templates are shown together with a picture each; choosing one makes it the export’s', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    // The template of the export stands at the top of the list, with a small picture of it.
    const nav = editor(page).getByRole('navigation', { name: 'Elemente' })
    await expect(nav.getByRole('button', { name: 'Vorlage: Monographie' })).toBeVisible()
    await showTemplates(page)
    // Pictures made by the compiler from a sample text, as many in a line as there is room for.
    const list = editor(page).getByRole('group', { name: 'Vorlagen', exact: true })
    await expect(list.locator('img')).toHaveCount(25, { timeout: 120_000 })
    const boxes = await cards(page).evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()),
    )
    const columns = new Set(boxes.map((b) => Math.round(b.x))).size
    expect(columns).toBeGreaterThan(3)
    expect(boxes[1]!.y).toBe(boxes[0]!.y)
    expect(boxes[columns]!.y).toBeGreaterThan(boxes[0]!.y)
    const src = (name: string) => card(page, name).locator('img').getAttribute('src')
    expect(await src('Monographie')).toMatch(/^data:image\/png;base64,/)
    expect(await src('Essay')).not.toBe(await src('Monographie'))

    // The templates stand in the place of the pages; Escape leads back to them, and the dialog stays.
    const pages = editor(page).locator('img.page')
    await expect(pages).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(pages.first()).toBeVisible({ timeout: 30_000 })
    const stamp = () => pages.first().getAttribute('src')
    const before = await stamp()

    // The pages show the template chosen, and closing remembers it for the project.
    await showTemplates(page)
    await card(page, 'Essay').click()
    await expect(card(page, 'Essay')).toHaveAttribute('aria-current', 'true')
    await editor(page).getByRole('button', { name: 'Seiten zeigen' }).click()
    await expect(nav.getByRole('button', { name: 'Vorlage: Essay' })).toBeVisible()
    await expect.poll(stamp, { timeout: 30_000 }).not.toBe(before)
    await editor(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(editor(page)).toHaveCount(0)
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toContain('template = "essay"')

    // A change of the template changes its picture, too.
    await openEditor(page)
    await showTemplates(page)
    await expect(card(page, 'Essay')).toHaveAttribute('aria-current', 'true')
    await copyButton(page).click()
    await prompt(page).getByLabel('Name der Vorlage').fill('Groß')
    await prompt(page).getByRole('button', { name: 'OK' }).click()
    await expect(card(page, 'Groß').locator('img')).toBeVisible({ timeout: 30_000 })
    const first = await src('Groß')
    await choose(page, 'Überschrift 1 (Kapitel)')
    const size = editor(page).getByLabel('Größe', { exact: true })
    await size.fill('3em')
    await size.press('Tab')
    await showTemplates(page)
    await expect.poll(() => src('Groß'), { timeout: 30_000 }).not.toBe(first)
  } finally {
    await app.close()
  }
})

test('the list has one entry for what belongs together: the epigraph with its source, the captions with figure and table, one title page', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    const nav = editor(page).getByRole('navigation', { name: 'Elemente' })
    const entry = (name: string) => nav.getByRole('button', { name, exact: true })
    // One group at a time is open: look into each.
    for (const group of ['Seite', 'Text', 'Überschriften', 'Zitate', 'Verweise', 'Verzeichnisse'])
      await entry(group).click()
    for (const gone of [
      'Quelle des Epigraphs',
      'Beschriftung der Abbildung',
      'Beschriftung der Tabelle',
      'Untertitel',
      'Autorin oder Autor',
      'Datum',
    ])
      await expect(entry(gone)).toHaveCount(0)
    // The title has two entries: on a page of its own, and above the text.
    await entry('Titel').click()
    const titles = nav.getByRole('group', { name: 'Titel', exact: true })
    await expect(titles.getByRole('button')).toHaveText(['Titelseite', 'Titelkopf'])

    const sections = (name: string) =>
      editor(page).locator('.properties h3.sub').getByText(name, { exact: true })
    await choose(page, 'Epigraph')
    await expect(sections('Quelle des Epigraphs')).toBeVisible()
    await choose(page, 'Abbildung')
    await expect(sections('Beschriftung der Abbildung')).toBeVisible()
    await expect(editor(page).getByLabel('Stellung')).toHaveCount(1)
    await choose(page, 'Tabelle')
    await expect(sections('Beschriftung der Tabelle')).toBeVisible()
    await expect(editor(page).getByLabel('Stellung')).toHaveCount(1)
    await choose(page, 'Titelseite')
    for (const part of ['Titel', 'Untertitel', 'Autorin oder Autor', 'Einrichtung', 'Datum'])
      await expect(sections(part)).toBeVisible()
    await choose(page, 'Titelkopf')
    await expect(editor(page).locator('.properties h3.sub')).toHaveText([
      'Titel',
      'Untertitel',
      'Autorin oder Autor',
      'Datum',
      'Abstract',
    ])
  } finally {
    await app.close()
  }
})

test('a value of a part is changed in the entry it is shown in', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Teile')
    const nav = editor(page).getByRole('navigation', { name: 'Elemente' })
    await choose(page, 'Titelseite')
    // The title page has its parts in the order they print, each under its name with its values:
    // nothing folds.
    const properties = editor(page).locator('.columns > .properties')
    await expect(properties.locator('h3.sub')).toHaveText([
      'Bild',
      'Text über dem Titel',
      'Titel',
      'Untertitel',
      'Zeichen',
      'Autorin oder Autor',
      'Einrichtung',
      'Datum',
      'Version',
      'Text am Fuß',
    ])
    await expect(properties.locator(':is(h3, h4) [aria-expanded]')).toHaveCount(0)
    // The space above a part and where it stands are rows of the part, like its other values.
    await expect(properties.locator('#prop-title_page_subtitle-above')).toBeVisible()
    await expect(
      properties.locator('.row', { has: page.locator('#prop-title_page_subtitle-above') }),
    ).toHaveCount(1)
    const subtitle = editor(page).locator('#prop-title_page_subtitle-size')
    await subtitle.fill('1.6em')
    await subtitle.press('Tab')
    await expect
      .poll(() => readFile(style('teile'), 'utf8').catch(() => ''))
      .toContain('[element.title_page_subtitle]')
    expect(await readFile(style('teile'), 'utf8')).toContain('size = "1.6em"')
    // No entry is marked as changed.
    await expect(nav.locator('.dot')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the title page stands in a box with a ground and lines, and each part at its top, in its middle or at its bottom', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Kasten')
    const toml = () => readFile(style('kasten'), 'utf8').catch(() => '')
    await choose(page, 'Titelseite')
    const properties = editor(page).locator('.columns > .properties')
    // The box, its lines, then the text in it; the picture of the page is the box's.
    for (const name of ['Fläche', 'Linien', 'Text'])
      await expect(properties.getByRole('heading', { name, exact: true }).first()).toBeVisible()
    await expect(properties.locator('.figure .paper')).toHaveCount(1)

    // Until it is set, a distance of the box is the page's margin, and can be taken from it again.
    const top = properties.locator('#prop-title_page-margin_top')
    await expect(top).toHaveValue('10')
    await top.fill('0%')
    await top.press('Tab')
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*margin_top = "0%"/)
    await properties
      .getByRole('button', { name: /^Zurück zu 10 ?% \(„Papier und Ränder“\)$/ })
      .click()
    await expect.poll(toml).not.toContain('margin_top')

    // A ground, and a line at the left: its colour and weight come with the first side.
    await setColor(page, 'prop-title_page-fill', '#1f3a5f')
    const thickness = properties.locator('#prop-title_page-border_thickness')
    await expect(thickness).toHaveCount(0)
    await properties.locator('#prop-title_page-border_left').click()
    await expect(thickness).toBeVisible()
    await properties.getByLabel('Textblock').selectOption({ label: 'Schmal, in der Mitte' })
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*fill = "#1f3a5f"/)
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*border_left = true/)
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*text_block = "center"/)

    // Each part says where it stands: the author at the bottom, shown in the picture too.
    const places = properties.getByRole('radiogroup', { name: 'Bereich' })
    // The picture, the lines above the title, the title, the subtitle, the mark, the author, the
    // date, the lines at the foot.
    await expect(places).toHaveCount(8)
    await expect(places.nth(5).getByRole('radio', { name: 'Oben' })).toBeChecked()
    await places.nth(5).getByRole('radio', { name: 'Unten' }).click()
    await expect.poll(toml).toMatch(/\[element\.title_page_author\][^[]*zone = "bottom"/)
    await expect(properties.locator('.figure .zone.bottom .bar')).toHaveCount(1)
    await expect(properties.locator('.figure .zone.top .bar')).toHaveCount(3)

    // The pages are set with it.
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the title page has layouts to start from: a click sets one, another replaces it, and it can be undone', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await choose(page, 'Titelseite')
    const layouts = editor(page).getByRole('radiogroup', { name: 'Aufbau der Titelseite' })
    const layout = (name: string) => layouts.getByRole('radio', { name, exact: true })
    // A bundled template shows them, has its own, and cannot be given another.
    await expect(layouts.getByRole('radio')).toHaveCount(10)
    await expect(layout('Wie die Vorlage')).toBeChecked()
    await expect(layout('Rahmen')).toBeDisabled()

    await makeCopy(page, 'Aufbau')
    const toml = () => readFile(style('aufbau'), 'utf8').catch(() => '')
    const properties = editor(page).locator('.columns > .properties')
    await layout('Farbfläche rechts').click()
    await expect(layout('Farbfläche rechts')).toBeChecked()
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*margin_inside = "50%"/)
    await expect.poll(toml).toMatch(/\[element\.title_page_title\][^[]*color = "accent_contrast"/)
    // The values below are the layout's.
    await expect(properties.locator('#prop-title_page-margin_inside')).toHaveValue('50')

    // Another layout takes its place: nothing of the first stays.
    await layout('Rahmen').click()
    await expect.poll(toml).not.toContain('accent_contrast')
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*border_top = true/)
    await expect.poll(toml).not.toContain('margin_inside = "50%"')

    // "Rückgängig" brings the one before back, and is gone then.
    const undo = properties.getByRole('button', { name: 'Rückgängig', exact: true })
    await undo.click()
    await expect.poll(toml).toContain('accent_contrast')
    await expect(layout('Farbfläche rechts')).toBeChecked()
    await expect(undo).toHaveCount(0)

    // A value changed by hand is no layout's.
    await layout('Unten links').click()
    await expect(undo).toBeVisible()
    // The way back is still there after a look at another panel.
    await choose(page, 'Fließtext')
    await choose(page, 'Titelseite')
    await expect(undo).toBeVisible()
    const padding = properties.locator('#prop-title_page-padding')
    await padding.fill('3%')
    await padding.press('Tab')
    await expect.poll(toml).toMatch(/\[element\.title_page\][^[]*padding = "3%"/)
    await expect(layouts.getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(undo).toHaveCount(0)

    // The pages are set with it.
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the title stands on a page of its own, above the text or nowhere; the title page’s date and rule are set', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Kopf')
    const toml = () => readFile(style('kopf'), 'utf8').catch(() => '')

    // The date in words, and a rule under the title with its look.
    await choose(page, 'Titelseite')
    const properties = editor(page).locator('.columns > .properties')
    await properties
      .locator('#prop-title_page_date-date_format')
      .selectOption({ label: 'Ausgeschrieben (5. Dezember 2026)' })
    await expect.poll(toml).toMatch(/\[element\.title_page_date\][^[]*date_format = "long"/)
    const length = properties.locator('#prop-title_page_title-line_below_width')
    await expect(length).toHaveCount(0)
    await properties.getByLabel('Linie unter dem Titel').check()
    await expect(length).toBeVisible()
    await expect.poll(toml).toMatch(/\[element\.title_page_title\][^[]*line_below = true/)

    // Where the title stands is the document's choice of three, shown at the top of the panel.
    const place = properties.locator('#document-title_page-option-title_place')
    await expect(place).toHaveValue('page')
    await expect(place.locator('option')).toHaveText([
      'Auf eigener Seite',
      'Über dem Text',
      'Kein Titel',
    ])
    await place.selectOption({ label: 'Über dem Text' })
    await expect(editor(page).locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
    await place.selectOption({ label: 'Kein Titel' })
    await expect(editor(page).getByRole('alert')).toHaveCount(0)

    // The parts of the title above the text are set under "Titelkopf", with the same choice.
    await choose(page, 'Titelkopf')
    await expect(properties.locator('#document-title_head-option-title_place')).toHaveValue('none')
    await properties
      .locator('#prop-title_head_author-author_layout')
      .selectOption({ label: 'Untereinander' })
    await expect.poll(toml).toMatch(/\[element\.title_head_author\][^[]*author_layout = "lines"/)
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the elements are in groups that open and close: the headings under one entry, the quotes in four kinds', async () => {
  const { app, page } = await open()
  try {
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
    await expect(editor(page)).toBeVisible()
    await half(page, 'Gestaltung')
    const nav = editor(page).getByRole('navigation', { name: 'Elemente' })
    const group = (name: string) => nav.getByRole('button', { name, exact: true })
    const inside = (name: string) => nav.getByRole('group', { name, exact: true })

    // One flat list: the groups fold out on the same level, and a group of one is just its entry.
    const text = nav.getByRole('button', { name: 'Fließtext', exact: true })
    await expect(text).toHaveAttribute('aria-current', 'true')
    await group('Text').click()
    await expect(nav.getByRole('button')).toHaveText([
      /Monographie\s*Mitgeliefert/,
      'Seite',
      'Titel',
      'Text',
      'Überschriften',
      'Listen',
      'Zitate',
      'Verweise',
      'Verzeichnisse',
      'Tabelle',
      'Abbildung',
      'Formeln',
      'Code',
      'Farben',
      'Optionen',
    ])
    const indent = (name: string) => group(name).evaluate((el) => el.getBoundingClientRect().left)
    // A group that is closed says so.
    await expect(group('Überschriften')).toHaveAttribute('aria-expanded', 'false')
    await expect(nav.getByRole('button', { name: 'Überschrift 1 (Kapitel)' })).toHaveCount(0)

    // One entry for the headings: it opens to all of them and the four levels.
    await group('Überschriften').click()
    await expect(group('Überschriften')).toHaveAttribute('aria-expanded', 'true')
    await expect(inside('Überschriften').getByRole('button')).toHaveText([
      'Alle Überschriften',
      'Überschrift 1 (Kapitel)',
      'Überschrift 2',
      'Überschrift 3',
      'Überschrift 4',
    ])
    // The entries stand where the groups stand, within the background's edge: no step to the right.
    const first = inside('Überschriften').getByRole('button').first()
    const step =
      (await first.evaluate((el) => el.getBoundingClientRect().left)) -
      (await indent('Überschriften'))
    expect(step).toBeGreaterThanOrEqual(0)
    expect(step).toBeLessThan(10)
    await inside('Überschriften').getByRole('button', { name: 'Überschrift 2' }).click()
    await expect(editor(page).getByRole('heading', { name: 'Überschrift 2' })).toBeVisible()

    // The quotes: in the text, a block, a translation, an epigraph (whose source is a section of
    // it). Only one group is open at a time: this one closes the headings.
    await group('Zitate').click()
    await expect(inside('Zitate').getByRole('button')).toHaveText([
      'Zitat im Text',
      'Blockzitat',
      'Übersetzung',
      'Epigraph',
    ])
    await expect(group('Überschriften')).toHaveAttribute('aria-expanded', 'false')
    await expect(inside('Überschriften')).toHaveCount(0)
    await expect(nav.locator('[aria-expanded=true]')).toHaveCount(1)
    // The entries of the open group are set in under it; they have no symbol, the groups do.
    const left = (el: Element) =>
      el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft)
    expect(
      await inside('Zitate').getByRole('button', { name: 'Blockzitat' }).evaluate(left),
    ).toBeGreaterThan(await group('Zitate').evaluate(left))
    await expect(inside('Zitate').locator('svg')).toHaveCount(0)
    for (const name of ['Seite', 'Titel', 'Text', 'Überschriften', 'Listen'])
      await expect(
        nav
          .getByRole('button', { name: new RegExp(`^${name}`) })
          .first()
          .locator('svg')
          .first(),
      ).toBeVisible()
    // An open group closes with a click on it, and none is open then.
    await group('Zitate').click()
    await expect(nav.locator('[aria-expanded=true]')).toHaveCount(0)
    // What was in the lists of the old groups is in these: references, lists, text.
    await group('Verweise').click()
    await expect(inside('Verweise').getByRole('button')).toHaveText([
      'Querverweise',
      'Belege',
      'Fußnote',
      'Links',
    ])
    // Every kind of list of contents is in one group; the code and the colours are not in the text's.
    await group('Verzeichnisse').click()
    await expect(inside('Verzeichnisse').getByRole('button')).toHaveText([
      'Inhaltsverzeichnis',
      'Abbildungsverzeichnis',
      'Tabellenverzeichnis',
      'Listingverzeichnis',
      'Literaturverzeichnis',
      'Siglenverzeichnis',
    ])
    await group('Seite').click()
    await expect(inside('Seite').getByRole('button')).toHaveText([
      'Papier und Ränder',
      'Kopfzeile',
      'Fußzeile',
      'Seitenzahl',
    ])
    await group('Text').click()
    await expect(inside('Text').getByRole('button')).toHaveText([
      'Fließtext',
      'Initiale am Kapitelanfang',
      'Trenner',
      'Markierung',
    ])
    await expect(inside('Verweise')).toHaveCount(0)
    // The chosen element is still the one shown, though its group is closed.
    await expect(editor(page).getByRole('heading', { name: 'Überschrift 2' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a quote in the text can have a style of its own, and the pages follow', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Im Text')
    await choose(page, 'Zitat im Text')
    const toml = () => readFile(style('im-text'), 'utf8').catch(() => '')
    // What it leaves unset is the text around it.
    await expect(editor(page).locator('#prop-quote_inline-color')).toHaveAttribute('data-value', '')
    const italic = editor(page).locator('#prop-quote_inline-italic')
    await italic.click()
    await expect(italic).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(toml).toContain('[element.quote_inline]')
    await expect.poll(toml).toContain('italic = true')
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test("the size of the text is set in the body text, and the paper in the document's setup", async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Masse')
    const toml = () => readFile(style('masse'), 'utf8').catch(() => '')

    // The document has no size of the text: it is the template's.
    await showExport(page)
    await expect(editor(page).getByLabel('Schriftgröße')).toHaveCount(0)

    // The size of the text changes the pages (and the template's picture).
    await choose(page, 'Fließtext')
    const pages = editor(page).locator('img.page')
    await expect(pages.first()).toBeVisible({ timeout: 30_000 })
    const stamp = () => pages.first().getAttribute('src')
    const before = await stamp()
    const size = editor(page).getByLabel('Größe', { exact: true })
    await size.fill('14pt')
    await size.press('Tab')
    await expect.poll(toml).toContain('size = "14pt"')
    await expect.poll(stamp, { timeout: 30_000 }).not.toBe(before)

    // The paper is the document's: the setup has it, as the template was drawn until it says another.
    await showExport(page)
    const paper = editor(page).getByLabel('Papierformat', { exact: true })
    await expect(paper).toHaveValue('')
    await expect(paper.locator('option')).toHaveText([
      'Wie die Vorlage: A4',
      'A3',
      'A4',
      'A5',
      'B5',
      'US Letter',
      'US Legal',
      'Eigenes Format',
    ])
    // How a paper lies and how large one of its own is show only once one is chosen.
    const orientation = editor(page).getByLabel('Ausrichtung', { exact: true })
    const width = editor(page).getByLabel('Breite', { exact: true })
    await expect(orientation).toHaveCount(0)
    await expect(width).toHaveCount(0)
    const afterSize = await stamp()
    await paper.selectOption({ label: 'A5' })
    await expect.poll(stamp, { timeout: 30_000 }).not.toBe(afterSize)
    await expect(orientation).toHaveValue('portrait')
    await orientation.selectOption({ label: 'Querformat' })
    // A paper of its own starts at the size the page has: A5 across.
    await paper.selectOption({ label: 'Eigenes Format' })
    await expect(orientation).toHaveCount(0)
    await expect(width).toHaveValue('21cm')
    await expect(editor(page).getByLabel('Höhe', { exact: true })).toHaveValue('14.8cm')
    // Too small for a page: refused.
    await width.fill('4cm')
    await width.press('Tab')
    await expect(editor(page).getByRole('alert')).toContainText('5 cm bis 1,2 m')
    await width.fill('17 cm')
    await width.press('Tab')
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
    await expect(width).toHaveValue('17cm')
    // Facing pages or single pages is the document's too.
    const layout = editor(page).getByRole('radiogroup', { name: 'Seitenanordnung' })
    await expect(layout.getByRole('radio', { name: 'Doppelseiten' })).toBeChecked()
    await layout.getByRole('radio', { name: 'Einzelseiten' }).click()

    // The template's page has the same fields for the document, and none of its own for the paper.
    await choose(page, 'Papier und Ränder')
    await expect(editor(page).getByRole('heading', { name: 'Für dieses Dokument' })).toBeVisible()
    await expect(editor(page).getByLabel('Papierformat', { exact: true })).toHaveValue('custom')
    await expect(layout).toHaveCount(1)
    await expect(layout.getByRole('radio', { name: 'Einzelseiten' })).toBeChecked()
    // With single pages the side margins are the left and the right one.
    await expect(editor(page).getByText('Rand links', { exact: true })).toBeVisible()

    // A margin is a length or a share of the page; the page has no longest line.
    const top = editor(page).getByLabel('Rand oben', { exact: true })
    await top.fill('10%')
    await top.press('Tab')
    await expect.poll(toml).toContain('margin_top = "10%"')
    await expect(editor(page).getByLabel('Längste Zeile', { exact: true })).toHaveCount(0)
    await expect(editor(page).getByRole('alert')).toHaveCount(0)
    // Nothing of the paper is written into the template.
    expect(await toml()).not.toMatch(/paper|page_width|facing|orientation/)

    // The document remembers its paper.
    await editor(page).getByRole('button', { name: 'Schließen' }).click()
    const manifest = () => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
    await expect.poll(manifest).toContain('paper = "custom"')
    expect(await manifest()).toContain('page_width = "17cm"')
    expect(await manifest()).toContain('page_height = "14.8cm"')
    expect(await manifest()).toContain('facing = "single"')
  } finally {
    await app.close()
  }
})

test('links and cross-references have a colour, a weight, italics and a background; a colour is one compact row', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Verweise')
    const toml = () => readFile(style('verweise'), 'utf8').catch(() => '')
    const panel = editor(page)

    await choose(page, 'Links')
    for (const label of ['Farbe', 'Schnitt', 'Kursiv', 'Hintergrund', 'Unterstrichen'])
      await expect(panel.getByLabel(label, { exact: true }).first()).toBeVisible()
    await panel.locator('#prop-link-italic').click()
    await panel.locator('#prop-link-weight').selectOption({ label: 'Fett (700)' })
    await setColor(page, 'prop-link-fill', '#e8f0fe')
    await expect.poll(toml).toContain('fill = "#e8f0fe"')
    await expect.poll(toml).toContain('italic = true')
    await expect.poll(toml).toContain('weight = "bold"')

    // A colour is one control: a round swatch with the colour's name or value.
    const row = panel.locator('.row', { has: page.locator('#prop-link-color') })
    // (Beside it only the button that takes it from above again, when it is set here.)
    await expect(row.locator(':is(input, button):not(.revert button)')).toHaveCount(1)
    // It opens the colours: the palette's by name, plain ones, any colour, and its value.
    const swatch = panel.locator('#prop-link-color')
    const dot = (name: string) =>
      row
        .getByRole('group', { name: 'Farbe aus der Palette' })
        .getByRole('button', { name, exact: true })
    await swatch.click()
    await expect(row.getByRole('slider', { name: 'Farbton' })).toBeVisible()
    await dot('Zweitfarbe').click()
    await expect(swatch).toHaveText('Zweitfarbe')
    await expect.poll(toml).toContain('color = "accent_secondary"')
    // The name of a colour of the palette can be typed too.
    await setColor(page, 'prop-link-color', 'Akzentfarbe')
    await expect.poll(toml).toContain('color = "accent"')
    await swatch.click()
    await expect(dot('Akzentfarbe')).toHaveAttribute('aria-pressed', 'true')
    await expect(dot('Zweitfarbe')).toHaveAttribute('aria-pressed', 'false')
    // Any colour, in the same popover: a click in the field of shades sets it.
    await row
      .getByRole('slider', { name: 'Sättigung und Helligkeit' })
      .click({ position: { x: 180, y: 20 } })
    await expect.poll(toml).toMatch(/\[element\.link\][^[]*color = "#[0-9a-f]{6}"/)
    await expect(swatch).toHaveAttribute('data-value', /^#[0-9a-f]{6}$/)
    await page.keyboard.press('Escape')

    // Cross-references: the same, with a colour of the text.
    await choose(page, 'Querverweise')
    for (const label of ['Farbe', 'Schnitt', 'Kursiv', 'Hintergrund', 'Unterstrichen'])
      await expect(panel.getByLabel(label, { exact: true }).first()).toBeVisible()
    await setColor(page, 'prop-references-color', '#b00020')
    await setColor(page, 'prop-references-fill', '#fff2a8')
    await panel.locator('#prop-references-italic').click()
    await expect.poll(toml).toContain('[element.references]')
    await expect.poll(toml).toContain('color = "#b00020"')
    await expect.poll(toml).toContain('fill = "#fff2a8"')
    // The pages are made with them.
    await expect(panel.locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(panel.getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('citations have a style, and so has each list of contents: of figures, of tables', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Belege')
    const toml = () => readFile(style('belege'), 'utf8').catch(() => '')
    const panel = editor(page)

    await choose(page, 'Belege')
    for (const label of ['Farbe', 'Schnitt', 'Kursiv', 'Hintergrund', 'Unterstrichen'])
      await expect(panel.getByLabel(label, { exact: true }).first()).toBeVisible()
    await panel.locator('#prop-citations-italic').click()
    await setColor(page, 'prop-citations-fill', '#e8f0fe')
    await expect.poll(toml).toContain('fill = "#e8f0fe"')
    await expect.poll(toml).toContain('[element.citations]')
    await expect.poll(toml).toContain('italic = true')

    // A list of figures has the text of the contents and a title of its own.
    await choose(page, 'Abbildungsverzeichnis')
    const title = panel.locator('#prop-list_of_figures-list_title')
    await expect(title).toHaveValue('')
    await title.fill('Bilder')
    await title.press('Tab')
    await expect.poll(toml).toContain('list_title = "Bilder"')
    await choose(page, 'Tabellenverzeichnis')
    await expect(panel.locator('#prop-list_of_tables-list_title')).toHaveValue('')
    // The list of short forms has a title of its own too, and the switch that prints it.
    await choose(page, 'Siglenverzeichnis')
    await expect(panel.locator('#prop-list_of_short_forms-list_title')).toHaveValue('')
    await expect(panel.getByRole('checkbox', { name: 'Siglenverzeichnis' })).not.toBeChecked()
    // The contents have theirs; a list does not take it over.
    await choose(page, 'Inhaltsverzeichnis')
    await expect(panel.locator('#prop-contents-title_text')).toHaveValue('')
    await expect(panel.locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(panel.getByRole('alert')).toHaveCount(0)

    // The code is an entry of its own.
    await choose(page, 'Code')
    await expect(panel.getByLabel('Eckenradius')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('footnotes can be printed as margin notes, in the Tufte style', async () => {
  const { app, page } = await open()
  try {
    await openEditor(page)
    await makeCopy(page, 'Rand')
    const toml = () => readFile(style('rand'), 'utf8').catch(() => '')
    const panel = editor(page)

    await choose(page, 'Fußnote')
    const placement = panel.getByRole('radiogroup', { name: 'Platzierung' })
    await expect(placement.getByRole('radio', { name: 'Unten auf der Seite' })).toBeChecked()
    await expect(panel.getByLabel('Linienart', { exact: true })).toBeVisible()
    await placement.getByRole('radio', { name: 'Am Rand (Tufte-Stil)' }).click()
    await expect.poll(toml).toContain('placement = "margin"')
    // In the margin there is no rule above the notes, so nothing to set for it.
    await expect(panel.getByLabel('Linienart', { exact: true })).toHaveCount(0)
    await expect(panel.getByRole('heading', { name: 'Trennlinie', level: 4 })).toHaveCount(0)
    const width = panel.getByLabel('Breite der Randspalte')
    await expect(width).toHaveAttribute('data-value', '4.5cm')
    await width.fill('5cm')
    await width.press('Tab')
    await expect.poll(toml).toContain('margin_width = "5cm"')

    // The pages are made with the notes in the margin (no error, and a changed picture of the template).
    await expect(panel.locator('img.page').first()).toBeVisible({ timeout: 30_000 })
    await expect(panel.getByRole('alert')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('every value of an element is a row, and the picture over them says where it applies', async () => {
  const { app, page } = await open()
  await openEditor(page)
  await makeCopy(page, 'Zeilen')
  await choose(page, 'Überschrift 2')
  const properties = editor(page).locator('.columns > .properties')

  // The picture holds no field: it names the distances, and the rows under it are where they are set.
  const figure = properties.locator('.figure')
  await expect(figure).toHaveCount(1)
  await expect(figure.locator('input, select, button')).toHaveCount(0)
  await expect(figure).toContainText('2 em')
  const above = properties.getByLabel('Abstand davor')
  await expect(above).toHaveCount(1)
  await above.fill('3em')
  await above.press('Tab')
  await expect(figure).toContainText('3 em')

  // A click on a value in the picture leads to its row.
  await figure.getByText('3 em').click()
  await expect(above).toBeFocused()

  // A switch stands where the controls stand, and what it turns on comes under it.
  await expect(properties.getByLabel('Stärke', { exact: true })).toHaveCount(0)
  await properties.getByLabel('Linie unter der Überschrift').check()
  await expect(properties.getByLabel('Stärke', { exact: true })).toBeVisible()
  const edge = (name: string) =>
    properties
      .getByLabel(name, { exact: true })
      .evaluate((el) => Math.round(el.getBoundingClientRect().left))
  expect(
    Math.abs((await edge('Linie unter der Überschrift')) - (await edge('Abstand davor'))),
  ).toBeLessThanOrEqual(1)
  await app.close()
})
