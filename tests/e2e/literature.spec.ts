import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, MOD } from './helpers'
import type { Sandbox } from './helpers'

const BIB = `
@article{smith2020, author = {Smith, John}, title = {Eine Studie}, year = {2020}}
@book{jones2019, author = {Jones, Mary and M{\\"u}ller, J{\\"o}rg}, title = {Ein Buch}, year = {2019}}
@book{adler2021, author = {Adler, Anna}, title = {Zuerst}, year = {2021}}
@book{many2018, author = {A, B and C, D and E, F}, title = {Viele}, year = {2018}}
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': BIB,
    'content/einleitung/einleitung.typ':
      '= Einleitung\n\nErst @smith2020 und @jones2019[S. 4]. Dann wieder @smith2020.\n',
    'content/methoden/design.typ':
      '= Design\n\nHier @smith2020 @many2018 und @unbekannt.\n\n#figure(image("assets/a.png"), caption: [Aus @adler2021]) <fig-a>\n\nNoch eine Note.#footnote[Siehe @jones2019.]\n',
    'content/methoden/auswertung.typ':
      'Die Zahl stimmt/*#cite-needed*/. Und @jones2019/*#check: prüfen*/ dort.\n',
    'content/notizen/ideen.typ': 'Nur Notiz @adler2021 und @adler2021.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

/** A project of its own for a test, with the same library, in place of the one made before it. */
async function again(files: Record<string, string>): Promise<Sandbox> {
  await rm(sandbox.base, { recursive: true, force: true })
  return createSandbox({ 'library.bib': BIB, ...files })
}

const toggle = (page: Page) =>
  page.locator('.toolbar').getByRole('button', { name: 'Seitenleiste', exact: true })
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Seitenleiste' })
/** The switcher of what Zitiert looks at, and its menu. */
const switcher = (page: Page) => sidebar(page).getByRole('button', { name: /^Bereich: / })
const scopes = (page: Page) => page.getByRole('menu', { name: /^Bereich: / })
/** Has Zitiert look at the sheet, the group or the project. */
async function scope(page: Page, name: 'Blatt' | 'Gruppe' | 'Projekt'): Promise<void> {
  await switcher(page).click()
  await scopes(page)
    .getByRole('menuitem', { name: new RegExp(`^${name} `) })
    .click()
  await expect(switcher(page)).toContainText(name)
}
/** The cited works: who and when, how often, and the rest of the reference. */
const works = (page: Page) => sidebar(page).locator('.works .work')

async function open(path = 'einleitung/einleitung.typ') {
  const { app, page } = await launch(sandbox)
  const group = path.slice(0, path.lastIndexOf('/'))
  await page.locator(`[role=treeitem][data-path="${group}"]`).click()
  await page.locator(`[role=option][data-path="${path}"]`).click()
  await expect(page.locator('.cm-content')).toBeVisible()
  return { app, page }
}

test('is hidden until asked for, and lists the works of the open sheet with counts, alphabetically', async () => {
  const { app, page } = await open()
  try {
    await expect(sidebar(page)).toHaveCount(0)
    await toggle(page).click()
    await expect(sidebar(page)).toBeVisible()
    await expect(sidebar(page).getByRole('radio', { name: 'Zitiert' })).toBeChecked()
    await expect(switcher(page)).toHaveText(/^\s*Blatt\s*Einleitung\s*$/)
    await expect(sidebar(page)).toContainText('2 Werke, 3 Belege')
    // Alphabetical by author, each a full reference; the count is the number of citations.
    await expect(works(page)).toHaveText([
      /Jones, M\., & Müller, J\.\s*2019\s*1×\s*Ein Buch\./,
      /Smith, J\.\s*2020\s*2×\s*Eine Studie\./,
    ])
    await expect(works(page).last().locator('.count')).toHaveAttribute(
      'title',
      '2-mal in diesem Blatt zitiert',
    )
    // A book's title is in italics.
    await expect(works(page).first().locator('em')).toHaveText('Ein Buch')
    // In the sheet's own list every work is cited here: no dot.
    await expect(sidebar(page).locator('.dot.here')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the scope is chosen in a menu, by name and with what it cites, also with the keys', async () => {
  const { app, page } = await open()
  try {
    await toggle(page).click()
    await switcher(page).click()
    // Each with its name, how many works it cites, and a check at the one shown.
    await expect(scopes(page).getByRole('menuitem')).toHaveText([
      /Blatt\s*Einleitung\s*2/,
      /Gruppe\s*einleitung\s*2/,
      /Projekt\s*.+\s*4/,
    ])
    await expect(scopes(page).getByRole('menuitem', { name: /^Blatt / })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(switcher(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(scopes(page)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(scopes(page)).toHaveCount(0)
    await expect(switcher(page)).toBeFocused()
    await expect(switcher(page)).toContainText('Projekt')
    await expect(sidebar(page)).toContainText('4 Werke, 8 Belege')
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await expect(scopes(page)).toHaveCount(0)
    await expect(switcher(page)).toBeFocused()
  } finally {
    await app.close()
  }
})

test('shows the group or the whole project, leaves out sheets that are not exported, and counts notes and captions', async () => {
  const { app, page } = await open()
  try {
    await toggle(page).click()
    await scope(page, 'Projekt')
    // notizen is not exported: its two citations of adler2021 do not count, only the one in the caption.
    await expect(works(page)).toHaveText([
      /A, B\., C, D\., & E, F\.\s*2018\s*1×\s*Viele\./,
      /Adler, A\.\s*2021\s*1×\s*Zuerst\./,
      /Jones, M\., & Müller, J\.\s*2019\s*3×\s*Ein Buch\./,
      /Smith, J\.\s*2020\s*3×\s*Eine Studie\./,
    ])
    await expect(sidebar(page)).toContainText('4 Werke, 8 Belege')
    // A key the bibliography does not have is no work: it is something open, and leads to its place.
    const unknown = sidebar(page).getByRole('button', { name: /Nicht in der Bibliografie/ })
    await expect(unknown).toHaveAttribute('title', 'unbekannt')
    // Only the works of the open sheet carry the dot.
    await expect(sidebar(page).locator('.dot.here')).toHaveCount(2)

    // The group "methoden" has the sheets design and auswertung.
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    await scope(page, 'Gruppe')
    await expect(sidebar(page)).toContainText('4 Werke, 5 Belege')
    await expect(works(page).nth(1)).toContainText('Adler, A.')
    await unknown.click()
    await expect(page.locator('.cm-content')).toContainText('Noch eine Note.')
  } finally {
    await app.close()
  }
})

test('a work opens to the places it is cited at: by sheet, with the pages named there', async () => {
  sandbox = await again({
    'content/einleitung/einleitung.typ':
      '= Einleitung\n\nErst @smith2020[S. 4], dann @smith2020[S. 12--14] und @smith2020[Kap. 3].\n\nOhne @smith2020 und @smith2020.\n',
    'content/methoden/design.typ': '= Design\r\n\r\nHier\r\n\r\nauch @smith2020[S. 99].\r\n',
  })
  const { app, page } = await open()
  try {
    await toggle(page).click()
    await scope(page, 'Projekt')
    const smith = works(page).filter({ hasText: 'Smith, J.' })
    // The reference itself is text that can be selected.
    expect(
      await smith.locator('.reference').evaluate((el) => getComputedStyle(el).userSelect),
    ).toBe('text')
    await smith.getByRole('button', { name: /6-mal zitiert/ }).click()
    // As in the index of a book: the word of the pages stands once; those without a page are one.
    await expect(smith.locator('.places li')).toHaveText([
      /Einleitung\s*S\. 4, 12–14, Kap\. 3, 2× ohne Stelle/,
      /Design\s*S\. 99/,
    ])
    // A page leads to its place, also in a file with Windows line endings.
    await smith.getByRole('button', { name: 'S. 99' }).click()
    await expect(page.locator('.cm-content')).toContainText('auch')
    await expect(smith.getByRole('button', { name: 'S. 99' })).toHaveClass(/last/)
    await page.keyboard.type('X')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'content/methoden/design.typ'), 'utf8'))
      .toContain('auch X@smith2020[S. 99]')
    // The places without a page are gone through one by one.
    const bare = smith.getByRole('button', { name: '2× ohne Stelle' })
    await bare.click()
    await expect(page.locator('.cm-content')).toContainText('Ohne')
    await bare.click()
    await page.keyboard.type('Y')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'content/einleitung/einleitung.typ'), 'utf8'))
      .toContain('Ohne @smith2020 und Y@smith2020.')
    // In the sheet's own list its name is not said.
    await scope(page, 'Blatt')
    await expect(smith.locator('.places li')).toHaveText([/^\s*S\. 4, 12–14, Kap\. 3/])
    // One entry is open at a time, and a second press closes it.
    await smith.locator('.head').click()
    await expect(smith.locator('.places')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('cites a work where the writer is writing: in the text and in a note', async () => {
  const { app, page } = await open()
  const file = () => readFile(join(sandbox.projectDir, 'content/einleitung/einleitung.typ'), 'utf8')
  try {
    await toggle(page).click()
    await works(page).filter({ hasText: 'Jones' }).locator('.head').click()
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Schluss')
    await sidebar(page).getByRole('button', { name: 'Hier zitieren' }).click()
    // The caret is behind the citation, and the writing goes on.
    await page.keyboard.type('.')
    await expect.poll(file).toContain('Schluss @jones2019.')

    await page.locator('.toolbar').getByRole('button', { name: 'Fußnote' }).click()
    // With the sidebar there is no room for the margin: the note is written in the list.
    const note = page.getByRole('region', { name: 'Fußnoten' }).locator('.cm-content')
    await expect(note).toBeFocused()
    await page.keyboard.type('Vgl.')
    await sidebar(page).getByRole('button', { name: 'Hier zitieren' }).click()
    await expect.poll(file).toContain('#footnote[Vgl. @jones2019]')
  } finally {
    await app.close()
  }
})

test('finds works, also those not cited yet, and puts them in another order', async () => {
  const { app, page } = await open('methoden/design.typ')
  try {
    await toggle(page).click()
    await scope(page, 'Projekt')
    const names = () => works(page).locator('strong').allInnerTexts()
    const order = async (name: string) => {
      await sidebar(page).getByRole('button', { name: 'Reihenfolge' }).click()
      await page.getByRole('menuitem', { name }).click()
    }
    await order('Wie im Text')
    await expect
      .poll(names)
      .toEqual(['Smith, J.', 'Jones, M., & Müller, J.', 'A, B., C, D., & E, F.', 'Adler, A.'])
    await order('Nach Häufigkeit')
    expect((await names()).slice(0, 2)).toEqual(['Jones, M., & Müller, J.', 'Smith, J.'])
    await order('Nach Namen')

    await sidebar(page).getByRole('button', { name: 'Werk suchen' }).click()
    const field = sidebar(page).getByRole('textbox', { name: 'Werk suchen' })
    await expect(field).toBeFocused()
    await page.keyboard.type('studie')
    await expect.poll(names).toEqual(['Smith, J.'])
    await field.fill('2021')
    await expect.poll(names).toEqual(['Adler, A.'])
    await field.fill('gibt es nicht')
    await expect(sidebar(page)).toContainText('Kein Werk passt dazu.')
    await page.keyboard.press('Escape')
    await expect(field).toHaveCount(0)
    await expect(works(page)).toHaveCount(4)

    // A work that comes into the library and is cited nowhere is not among the cited ones: it
    // is in the Bibliothek, which holds every work of the files.
    await writeFile(
      join(sandbox.projectDir, 'library.bib'),
      `${BIB}@book{neu2024, author = {Neumann, Ida}, title = {Ungelesen}, year = {2024}}\n`,
    )
    await expect(works(page)).toHaveCount(4)
    await sidebar(page).getByRole('radio', { name: 'Bibliothek' }).click()
    const shelf = sidebar(page).locator('.library .work')
    await expect(shelf).toHaveCount(5)
    await expect(sidebar(page)).toContainText('5 Werke, 4 zitiert')
    await sidebar(page).getByRole('button', { name: 'Werke auswählen' }).click()
    await page.getByRole('menuitem', { name: 'Noch nicht zitiert' }).click()
    await expect(sidebar(page)).toContainText('1 Werk noch nicht zitiert')
    await expect(shelf).toHaveText([/Neumann, I\./])
    await sidebar(page).getByRole('button', { name: 'Werke auswählen' }).click()
    await page.getByRole('menuitem', { name: 'Alle Werke' }).click()
    await sidebar(page).getByRole('button', { name: 'Werk suchen' }).click()
    await page.keyboard.type('ungel')
    await expect(shelf).toHaveText([/Neumann, I\./])
  } finally {
    await app.close()
  }
})

test('lists places that need a citation and citations to check, and follows what is typed', async () => {
  const { app, page } = await open('methoden/auswertung.typ')
  try {
    await toggle(page).click()
    const openSection = sidebar(page).getByRole('region', { name: 'Offen' })
    await expect(openSection).toContainText('Beleg fehlt')
    await expect(openSection).toContainText('Zu prüfen')
    // The only place of its kind is gone to at once.
    await openSection.getByRole('button', { name: 'Beleg fehlt 1' }).click()
    await expect(openSection.locator('.uses')).toHaveCount(0)
    await page.keyboard.type(' sehr')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'content/methoden/auswertung.typ'), 'utf8'))
      .toContain('Die Zahl stimmt sehr/*#cite-needed*/')
    // Two are listed, with the words before them.
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' Auch hier/*#cite-needed*/')
    const missing = openSection.getByRole('button', { name: 'Beleg fehlt 2' })
    await missing.click()
    await expect(openSection.locator('.uses [role=button]').first()).toContainText('Zeile 1')
    await expect(openSection.locator('.uses [role=button]').last()).toContainText('Auch hier')
    await missing.click()
    await expect(openSection.locator('.uses')).toHaveCount(0)

    // Typing a citation changes the list after a moment.
    await expect(works(page)).toHaveCount(1)
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' Ein @smith2020')
    await page.keyboard.type(' Ende')
    await expect(works(page)).toHaveCount(2)
    await expect(sidebar(page)).toContainText('2 Werke, 2 Belege')
  } finally {
    await app.close()
  }
})

test('an excluded sheet is listed when it is what is being looked at, and the button hides the sidebar again', async () => {
  const { app, page } = await open(':material/notizen/ideen.typ')
  try {
    await toggle(page).click()
    // The sheet itself, and the group it is in, are not exported: all of it is shown.
    await expect(sidebar(page)).toContainText('1 Werk, 2 Belege')
    await scope(page, 'Gruppe')
    await expect(sidebar(page)).toContainText('1 Werk, 2 Belege')
    await expect(works(page)).toHaveText([/Adler, A\.\s*2021\s*2×\s*Zuerst\./])
    await toggle(page).click()
    await expect(sidebar(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('lists the works of a file in a list of sources under that list, as the PDF prints them', async () => {
  // The sources once more in a file of their own, beside the whole library.
  const sources = join(sandbox.projectDir, 'quellen.bib')
  await writeFile(sources, '@book{jones2019, title = {Ein Buch}}\n')
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_BIB: sources } })
  try {
    await page.locator('[role=treeitem][data-path="einleitung"]').click()
    await page.locator('[role=option][data-path="einleitung/einleitung.typ"]').click()
    await expect(page.locator('.cm-content')).toBeVisible()
    await page.keyboard.press(`${MOD}+,`)
    const settings = page.getByRole('dialog', { name: 'Einstellungen' })
    await settings.getByRole('tab', { name: 'Bibliografie' }).click()
    const files = settings.getByRole('list', { name: 'Bibliografiedateien' }).getByRole('listitem')
    await settings.getByRole('button', { name: 'Datei hinzufügen …' }).click()
    await expect(files).toHaveCount(2)
    // A key in the library and in the sources' file is no key counted twice once it is in a list.
    await expect(files.nth(1)).toContainText('1 doppelt')
    const list = settings.getByRole('combobox', { name: 'Verzeichnis für quellen.bib' })
    await expect(list).toHaveValue('literature')
    await list.selectOption({ label: 'Gedruckte Quellen' })
    await expect(files.nth(1)).not.toContainText('doppelt')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toContain('[bibliography_lists]\n"quellen.bib" = "printed"')
    await settings.getByRole('button', { name: 'Schließen' }).click()
    await toggle(page).click()
    const parts = sidebar(page).getByRole('list', { name: /Quellen|Literatur/ })
    await expect(parts).toHaveCount(2)
    await expect(parts.first()).toHaveAccessibleName('Gedruckte Quellen')
    // The data is still the library's, the upper file's.
    await expect(parts.first().locator('.work')).toHaveText([/Jones, M\., & Müller, J\.\s*2019/])
    await expect(parts.last()).toHaveAccessibleName('Literatur')
    await expect(parts.last().locator('.work')).toHaveText([/Smith, J\.\s*2020/])

    // Back to the literature: one list again.
    await page.keyboard.press(`${MOD}+,`)
    await settings.getByRole('tab', { name: 'Bibliografie' }).click()
    await list.selectOption({ label: 'Literatur' })
    await settings.getByRole('button', { name: 'Schließen' }).click()
    await expect(sidebar(page).getByRole('list', { name: 'Zitierte Werke' })).toBeVisible()
  } finally {
    await app.close()
  }
})
