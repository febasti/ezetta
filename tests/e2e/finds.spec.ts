import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import {
  createSandbox,
  launchAt,
  MOD,
  openSheet,
  POINTER,
  settingsFile,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

let sandbox: Sandbox
let server: ZoteroServer

const SHEET = 'content/methoden/design.typ'
const TEXT = `= Die Uhr der Stadt

In der Stadt stört jede falsche Uhr den Verkehr.

Der Wald kennt keine Eile @anders2002[S. 7].
`
const LONG = Array.from(
  { length: 45 },
  (_, i) => `Wort${'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrs'[i]}`,
).join(' ')

/** The marks: `MARKxxxx` by a short name. */
const M = {
  clock: 'MARKUHR1',
  plan: 'MARKPLAN',
  long: 'MARKLANG',
  digit: 'MARKZAHL',
  wood: 'MARKWALD',
  scan: 'MARKSCAN',
  note: 'MARKNOTE',
  picture: 'MARKBILD',
}

test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': `@book{muster2001, title = {Die Zeit der Eisenbahn}, author = {Muster, Anna}, year = {2001}}
@book{anders2002, title = {Der Wald}, author = {Anders, Bert}, year = {2002}}
@book{scan1890, title = {Ein altes Buch}, author = {Alt, Carl}, year = {1890}}
@book{leer1999, title = {Ohne Marken}, author = {Leer, Dora}, year = {1999}}
`,
    [SHEET]: TEXT,
    'content/methoden/auswertung.typ': 'Ein anderes Blatt.\n',
  })
  server = await zoteroServer()
  const { zotero } = server
  const book = join(sandbox.base, 'zeit.pdf')
  // Forty pages, printed as 185 to 224.
  await writeFile(book, simplePdf(Array.from({ length: 40 }, (_, i) => `${i + 185}   Die Zeit`)))
  const wood = join(sandbox.base, 'wald.pdf')
  await writeFile(wood, simplePdf(Array.from({ length: 30 }, (_, i) => `${i + 1}   Der Wald`)))
  // A scan: no text, so nothing says what is printed on its pages.
  const scan = join(sandbox.base, 'scan.pdf')
  await writeFile(scan, simplePdf(Array.from({ length: 30 }, () => '')))
  const pdf = { itemType: 'attachment', contentType: 'application/pdf' }
  const add = (n: number, citationKey: string, title: string, path: string) => {
    zotero.put(`WORK000${n}`, { itemType: 'book', title, citationKey })
    zotero.put(`FILE000${n}`, { ...pdf, parentItem: `WORK000${n}` })
    zotero.files.set(`FILE000${n}`, path)
  }
  add(1, 'muster2001', 'Die Zeit der Eisenbahn', book)
  add(2, 'anders2002', 'Der Wald', wood)
  add(3, 'scan1890', 'Ein altes Buch', scan)
  add(4, 'fremd2020', 'Nicht in der Bibliografie', wood)
  // Kept as a writer keeps them: one work in two collections, one in none, and one collection whose
  // only work is not in the project's literature.
  zotero.putCollection('SAMM0001', 'Dissertation')
  zotero.putCollection('SAMM0002', 'Großstadt', 'SAMM0001')
  zotero.putCollection('SAMM0003', 'Lektüre')
  zotero.putCollection('SAMM0004', 'Fremdes')
  zotero.putCollection('SAMM0005', 'Wald', 'SAMM0003')
  zotero.put('WORK0001', { collections: ['SAMM0002', 'SAMM0003'] })
  zotero.put('WORK0002', { collections: ['SAMM0005'] })
  zotero.put('WORK0004', { collections: ['SAMM0004'] })
  const mark = (key: string, file: number, count: number, text: string, more = {}) =>
    zotero.put(key, fakeMark(`FILE000${file}`, count - 1, { annotationText: text, ...more }))
  mark(
    M.clock,
    1,
    6,
    'Jede Uhr der Stadt zeigt eine andere Zeit, bis der Verkehr eine einzige braucht.',
  )
  mark(M.plan, 1, 6, 'Der „Fahrplan“ ist ein *Versprechen* an alle.', {
    annotationColor: '#2ea8e5',
  })
  mark(M.long, 1, 20, LONG, { annotationColor: '#5fb236' })
  mark(M.digit, 1, 30, 'Man kommt pünktlich12 an.', { annotationComment: 'Zur Einleitung' })
  mark(M.wood, 2, 7, 'Unter den Bäumen geht niemand schneller, als er muss.')
  mark(M.scan, 3, 12, 'Die alte Post kam zweimal am Tage.')
  mark(M.note, 2, 9, '', { annotationType: 'note', annotationComment: 'Hier weiterlesen' })
  mark(M.picture, 1, 8, '', { annotationType: 'image' })
  mark('MARKFREM', 4, 3, 'Steht in keinem Werk des Projekts.')
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

async function open(options: { on?: boolean; ready?: boolean } = {}) {
  await writeSettings(options.on ?? true)
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '300' },
  })
  await page.locator('.toolbar').getByRole('button', { name: 'Seitenleiste', exact: true }).click()
  // The pages are looked up in the background: a test begins when they are known.
  if ((options.on ?? true) && (options.ready ?? true))
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const answer = await window.api.zotero.library({})
          const status = await window.api.zotero.status({})
          return (
            answer.ok &&
            status.ok &&
            status.value.pages === null &&
            answer.value.works.some((work) =>
              work.marks.some((one) => one.page.state === 'corrected'),
            )
          )
        }),
      )
      .toBe(true)
  return { app, page }
}
async function writeSettings(on: boolean): Promise<void> {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(sandbox.userData, { recursive: true })
  await writeFile(join(sandbox.userData, 'settings.json'), JSON.stringify({ zotero: on }))
}

const pane = (page: Page) => page.getByRole('complementary', { name: 'Seitenleiste' })
const flag = (page: Page) => pane(page).getByRole('button', { name: 'Fundstellen aus Zotero' })
/** A mark's row, among what is cited or in the tree. */
const row = (page: Page, key: string) => pane(page).locator(`[data-mark="${key}"]`).first()
/** A work, of the cited ones or of the tree; where it stands in two open collections, the first. */
const book = (page: Page, name: string) => pane(page).locator('.work', { hasText: name }).first()
/** The switcher of the collections, and its menu. */
const switcher = (page: Page) => pane(page).getByRole('button', { name: /^Sammlung: / })
const menu = (page: Page) => page.getByRole('menu', { name: /^Sammlung: / })
const item = (page: Page, name: string) => menu(page).getByRole('menuitem', { name, exact: true })
/** The ways to the collections over the works, as the list shows them. */
const headings = (page: Page) => pane(page).locator('.parts h3')
/** Opens a work, wherever it stands first. */
async function shelf(page: Page, name: string): Promise<void> {
  await book(page, name).locator('.head').click()
}
const passage = (page: Page, key: string) => row(page, key).locator('.passage')
const act = (page: Page, key: string, name: string) =>
  row(page, key).getByRole('button', { name, exact: true })
const sheet = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
/** The caret to the end of the first paragraph. */
async function writeAt(page: Page, words: string): Promise<void> {
  await page.locator('.cm-content').getByText(words).click()
  await page.keyboard.press('End')
}
async function finds(page: Page, name = 'Muster'): Promise<void> {
  await flag(page).click()
  await shelf(page, name)
}

test('without Zotero the tab is as it was', async () => {
  const { app, page } = await open({ on: false })
  try {
    await expect(pane(page)).toContainText('1 Werk, 1 Beleg')
    await expect(flag(page)).toHaveCount(0)
    await book(page, 'Anders').locator('.head').click()
    await expect(pane(page).getByRole('button', { name: 'Hier zitieren' })).toBeVisible()
    await expect(pane(page).locator('.edge')).toHaveCount(0)
    expect(server.zotero.asked).toEqual([])
  } finally {
    await app.close()
  }
})

test('a cited work has the edge of its book, and a line that unfolds to its marks', async () => {
  const { app, page } = await open()
  try {
    await book(page, 'Anders').locator('.head').click()
    await expect(pane(page)).toContainText('S. 7')
    // The page is cited, so the mark on it is used; the note beside it is still open.
    const line = pane(page).getByRole('button', { name: '1 von 2 Markierungen offen' })
    await expect(line).toHaveAttribute('aria-expanded', 'false')
    await line.click()
    await expect(passage(page, M.wood)).toContainText('S. 7 Unter den Bäumen')
    await expect(row(page, M.wood)).toHaveClass(/used/)
    await expect(passage(page, M.note)).toContainText('Hier weiterlesen')
    // A note at a place has no words to quote.
    await passage(page, M.note).click()
    await expect(act(page, M.note, 'Nur Beleg')).toBeVisible()
    await expect(act(page, M.note, 'Zitat einfügen')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the flag leads to the finds: the works of a collection, chosen in a menu', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    await expect(flag(page)).toHaveAttribute('aria-pressed', 'true')
    // The used one is not among them, nor what cannot be cited.
    await expect(pane(page)).toContainText('7 offene Markierungen')
    // Without a choice, all collections: each under the way to it, those in none last. A work in
    // two stands under both; a collection whose work is not in the literature is left out.
    await expect(switcher(page)).toHaveText('Alle Sammlungen')
    await expect(headings(page)).toHaveText([
      'Dissertation › Großstadt',
      'Lektüre',
      'Lektüre › Wald',
      'Ohne Sammlung',
    ])
    await expect(pane(page).locator('.parts .work')).toHaveText([
      /^\s*Muster, A\./,
      /^\s*Muster, A\./,
      /^\s*Anders, B\./,
      /^\s*Alt, C\./,
    ])
    await expect(pane(page)).toContainText(
      '1 weiteres Werk mit Markierungen steht nicht in der Bibliografie.',
    )
    // The menu: all, then the collections at their depth, each with what it holds.
    await switcher(page).click()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      /Alle Sammlungen\s*7/,
      /Dissertation\s*5/,
      /Großstadt\s*5/,
      /Lektüre\s*6/,
      /Wald\s*1/,
      /Ohne Sammlung\s*1/,
    ])
    await item(page, 'Dissertation').click()
    // Its own works (none), then each below it under the way from it.
    await expect(switcher(page)).toHaveText('Dissertation')
    await expect(headings(page)).toHaveText(['Großstadt'])
    await switcher(page).click()
    await item(page, 'Großstadt').click()
    await expect(switcher(page)).toHaveText('Dissertation › Großstadt')
    await expect(headings(page)).toHaveCount(0)
    await expect(pane(page).locator('.parts .work')).toHaveText([/^\s*Muster, A\./])

    // The numbers are those of the filter; what holds none of it is left out of the menu.
    await pane(page).getByRole('radio', { name: 'Bilder' }).click()
    await switcher(page).click()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      /Alle Sammlungen\s*1/,
      /Dissertation\s*1/,
      /Großstadt\s*1/,
      /Lektüre\s*1/,
    ])
    await page.keyboard.press('Escape')
    await pane(page).getByRole('radio', { name: 'Alle' }).click()
    await expect(pane(page)).toContainText('8 Markierungen')
    await expect
      .poll(async () => (await settingsFile(sandbox)).view)
      .toMatchObject({ 'ui.literatureView': 'finds', 'ui.findsFilter': 'all' })
    await flag(page).click()
    await expect(pane(page)).toContainText('1 Werk, 1 Beleg')
  } finally {
    await app.close()
  }
})

test('the menu of the collections is used with the keys', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    await switcher(page).focus()
    await page.keyboard.press('Enter')
    await expect(menu(page)).toBeFocused()
    // The keys start at the chosen one.
    await page.keyboard.press('ArrowDown')
    await expect(item(page, 'Alle Sammlungen')).toHaveClass(/active/)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(item(page, 'Großstadt')).toHaveClass(/active/)
    await page.keyboard.press('Enter')
    await expect(menu(page)).toHaveCount(0)
    await expect(switcher(page)).toBeFocused()
    await expect(switcher(page)).toHaveText('Dissertation › Großstadt')
    // Escape and Tab close it, and the focus goes back to the switcher.
    for (const key of ['Escape', 'Tab']) {
      await page.keyboard.press('Space')
      await expect(menu(page)).toBeFocused()
      await expect(item(page, 'Großstadt')).toHaveAttribute('aria-current', 'true')
      await page.keyboard.press(key)
      await expect(menu(page)).toHaveCount(0)
      await expect(switcher(page)).toBeFocused()
    }
    // And a press beside it.
    await switcher(page).click()
    await pane(page)
      .getByRole('radio', { name: 'Alle' })
      .click({ position: { x: 4, y: 4 } })
    await expect(menu(page)).toHaveCount(0)
    await expect(switcher(page)).toHaveText('Dissertation › Großstadt')
    // The works are one stop of the Tab key.
    const stops = await pane(page)
      .locator('.parts li.work > .head')
      .evaluateAll((all) => all.filter((node) => (node as HTMLElement).tabIndex === 0).length)
    expect(stops).toBe(1)
  } finally {
    await app.close()
  }
})

test('the way to a collection stays over its works while they scroll', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    await expect(headings(page).first()).toHaveCSS('position', 'sticky')
    await expect(pane(page).locator('.switch')).toHaveCSS('position', 'sticky')
    // Scrolled to the end: the last heading stands under the switcher, not under it hidden.
    const body = pane(page).locator('.body')
    await page.setViewportSize({ width: 1280, height: 420 })
    await body.evaluate((node) => (node.scrollTop = node.scrollHeight))
    const under = await pane(page).locator('.switch').boundingBox()
    const last = await headings(page).last().boundingBox()
    expect(last!.y).toBeGreaterThanOrEqual(under!.y + under!.height - 1)
  } finally {
    await app.close()
  }
})

test('what changes in the collections in Zotero changes here', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    server.zotero.putCollection('SAMM0003', 'Gelesen')
    server.zotero.delete('SAMM0001')
    // The subcollection of the one that is gone is at the top now.
    await expect(headings(page)).toHaveText([
      'Gelesen',
      'Gelesen › Wald',
      'Großstadt',
      'Ohne Sammlung',
    ])
    server.zotero.put('WORK0002', { collections: [] })
    await expect(headings(page)).toHaveText(['Gelesen', 'Großstadt', 'Ohne Sammlung'])
  } finally {
    await app.close()
  }
})

test('each group shows its own collection, kept by the project on this computer', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    await switcher(page).click()
    await item(page, 'Großstadt').click()
    await expect
      .poll(async () => (await settingsFile(sandbox)).zoteroCollections)
      .toEqual({ [sandbox.projectDir]: { methoden: 'SAMM0002' } })
    // Another group has its own: none yet.
    const group = (path: string) => page.locator(`[role=treeitem][data-path="${path}"]`)
    await group('einleitung').click()
    await expect(switcher(page)).toHaveText('Alle Sammlungen')
    await switcher(page).click()
    await item(page, 'Lektüre').click()
    // All sheets have one of their own too.
    await page.locator('[role=treeitem]').filter({ hasText: 'Alle Blätter' }).click()
    await expect(switcher(page)).toHaveText('Alle Sammlungen')
    await group('methoden').click()
    await expect(switcher(page)).toHaveText('Dissertation › Großstadt')
    await group('einleitung').click()
    await expect(switcher(page)).toHaveText('Lektüre')
    // All again: the group keeps no choice.
    await switcher(page).click()
    await item(page, 'Alle Sammlungen').click()
    await expect
      .poll(async () => (await settingsFile(sandbox)).zoteroCollections)
      .toEqual({ [sandbox.projectDir]: { methoden: 'SAMM0002' } })
  } finally {
    await app.close()
  }
})

test('a mark is put in as a quotation with its printed page, in one step', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    await passage(page, M.plan).click()
    await act(page, M.plan, 'Zitat einfügen').click()
    const written = `den Verkehr. "Der 'Fahrplan' ist ein \\*Versprechen\\* an alle." @muster2001[S. 190]\n`
    await expect.poll(sheet).toContain(written)
    // The caret is behind it, in the text: typing goes on there.
    await page.keyboard.type(' Weiter')
    await expect.poll(sheet).toContain('@muster2001[S. 190] Weiter\n')
    // Its flag sinks, and it leaves the open ones; its neighbour on the page does not.
    await expect(row(page, M.plan)).toHaveClass(/used/)
    await passage(page, M.clock).click()
    await expect(row(page, M.plan)).toHaveCount(0)
    await expect(row(page, M.clock)).not.toHaveClass(/used/)
    await page.locator('.cm-content').press(`${MOD}+z`)
    await page.locator('.cm-content').press(`${MOD}+z`)
    await expect.poll(sheet).toBe(TEXT)
    await expect(row(page, M.plan)).toHaveCount(1)

    await act(page, M.clock, 'Nur Beleg').click()
    await expect.poll(sheet).toContain('den Verkehr. @muster2001[S. 190]\n')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a long passage is offered as a block quote, with the citation as its source', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    await passage(page, M.long).click()
    await expect(row(page, M.long).locator('.actions button').first()).toHaveText(
      'Als Blockzitat einfügen',
    )
    await act(page, M.long, 'Als Blockzitat einfügen').click()
    await expect
      .poll(sheet)
      .toContain(
        `den Verkehr.\n\n#quote(block: true, attribution: [@muster2001[S. 204]])[${LONG}]\n\nDer Wald`,
      )
  } finally {
    await app.close()
  }
})

test('a number that sticks to a word is shown, and left out only when the writer says so', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    await passage(page, M.digit).click()
    await expect(row(page, M.digit).locator('.digit')).toHaveText('12')
    await expect(row(page, M.digit)).toContainText('Zur Einleitung')
    await act(page, M.digit, 'Zitat einfügen').click()
    await expect.poll(sheet).toContain('"Man kommt pünktlich12 an."')
    await page.locator('.cm-content').press(`${MOD}+z`)
    await passage(page, M.clock).click()
    await passage(page, M.digit).click()
    await row(page, M.digit).getByRole('checkbox', { name: 'Zahl am Wort weglassen (12)' }).check()
    await act(page, M.digit, 'Zitat einfügen').click()
    await expect.poll(sheet).toContain('"Man kommt pünktlich an."')
  } finally {
    await app.close()
  }
})

test('a page that is not known is asked for once, and never cited as it is counted', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page, 'Alt, C.')
    await expect(passage(page, M.scan)).toContainText('PDF-S. 12')
    await passage(page, M.scan).click()
    await act(page, M.scan, 'Nur Beleg').click()
    const question = row(page, M.scan).getByRole('group', {
      name: 'Welche Zahl ist auf Seite 12 der PDF gedruckt?',
    })
    await expect(question.getByRole('textbox')).toBeFocused()
    // Without a page.
    await question.getByRole('button', { name: 'Ohne Seite einfügen' }).click()
    await expect.poll(sheet).toContain('den Verkehr. @scan1890\n')

    await act(page, M.scan, 'Zitat einfügen').click()
    await page.keyboard.type('8')
    await page.keyboard.press('Enter')
    await expect
      .poll(sheet)
      .toContain('@scan1890 "Die alte Post kam zweimal am Tage." @scan1890[S. 8]')
    // It holds for the whole file from now on.
    await expect(passage(page, M.scan)).toContainText('S. 8')
    expect(
      JSON.parse(await readFile(join(sandbox.userData, 'zotero', 'pages.json'), 'utf8')),
    ).toEqual({
      files: { FILE0003: [{ page: 11, offset: -4 }] },
    })
  } finally {
    await app.close()
  }
})

test('it goes where the writer is writing: into a note, also after the page was asked for', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), 'Ein Satz.#footnote[Vorher nachher.]\n')
  const { app, page } = await open()
  try {
    await finds(page, 'Alt, C.')
    await page.locator('.cm-footnote-marker, .cm-note-marker').first().click()
    const note = page.locator('.cm-note-host .cm-content')
    await expect(note).toBeFocused()
    await note.press('Home')
    for (let i = 0; i < 'Vorher'.length; i += 1) await note.press('ArrowRight')
    await passage(page, M.scan).click()
    // The press left the note open.
    await expect(note).toBeFocused()
    await act(page, M.scan, 'Nur Beleg').click()
    await page.keyboard.type('8')
    await page.keyboard.press('Enter')
    await expect.poll(sheet).toBe('Ein Satz.#footnote[Vorher @scan1890[S. 8] nachher.]\n')
    await expect(note).toBeFocused()
    // A note has no room for a block. Opening a work leaves the note open too.
    await shelf(page, 'Muster')
    await expect(note).toBeFocused()
    await passage(page, M.long).click()
    await act(page, M.long, 'Als Blockzitat einfügen').click()
    await expect.poll(sheet).toContain(`[S. 8] "${LONG}" @muster2001[S. 204] nachher.]`)
  } finally {
    await app.close()
  }
})

test('it goes into the cell of a table that is typed in', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), '#table(\n  columns: 2,\n  [Eins], [Zwei],\n)\n')
  const { app, page } = await open()
  try {
    await finds(page)
    await page.locator('.cm-table-block td, .cm-table-block th').first().click()
    await page.keyboard.press('End')
    await passage(page, M.clock).click()
    await act(page, M.clock, 'Nur Beleg').click()
    await expect.poll(sheet).toContain('[Eins @muster2001[S. 190]], [Zwei]')
  } finally {
    await app.close()
  }
})

test('a mark is pulled into the text', POINTER, async () => {
  const { app, page } = await open()
  try {
    await finds(page)
    const from = (await passage(page, M.clock).boundingBox())!
    const to = (await page.locator('.cm-line', { hasText: 'In der Stadt stört' }).boundingBox())!
    await page.mouse.move(from.x + 40, from.y + 30)
    await page.mouse.down()
    await page.mouse.move(from.x - 40, from.y + 30, { steps: 4 })
    await page.mouse.move(to.x + 1, to.y + 10, { steps: 8 })
    await expect(page.locator('.pull-ghost')).toContainText('Jede Uhr')
    await expect(page.locator('.pull-caret')).toBeVisible()
    await page.mouse.up()
    await expect(page.locator('.pull-ghost')).toHaveCount(0)
    await expect
      .poll(sheet)
      .toMatch(/\n\n"Jede Uhr der Stadt .*braucht\." @muster2001\[S\. 190\] In der Stadt/)
    // The pull is no press: the row did not open.
    await expect(pane(page).locator('.mark.open')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test(
  'a mark that is pulled into the text asks for its page where that is not known',
  POINTER,
  async () => {
    const { app, page } = await open()
    try {
      await finds(page, 'Alt, C.')
      const from = (await passage(page, M.scan).boundingBox())!
      const to = (await page.locator('.cm-line', { hasText: 'In der Stadt stört' }).boundingBox())!
      await page.mouse.move(from.x + 40, from.y + 10)
      await page.mouse.down()
      await page.mouse.move(to.x + 1, to.y + 10, { steps: 8 })
      await page.mouse.up()
      await expect(row(page, M.scan).getByRole('textbox')).toBeFocused()
      await page.keyboard.type('8')
      await page.keyboard.press('Enter')
      await expect
        .poll(sheet)
        .toContain('\n\n"Die alte Post kam zweimal am Tage." @scan1890[S. 8] In der')
    } finally {
      await app.close()
    }
  },
)

test('a press on a flag opens the book at its mark, and the next press the next', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    const edge = book(page, 'Muster').locator('.book')
    await expect(edge.locator('.flag')).toHaveCount(4)
    const box = (await edge.boundingBox())!
    // Page 6 of 40: two marks in one flag.
    const at = { x: (box.width * 5.5) / 40, y: 12 }
    await edge.click({ position: at })
    const first = pane(page).locator('.parts .mark.open')
    await expect(first).toHaveCount(1)
    const key = await first.getAttribute('data-mark')
    await edge.click({ position: at })
    await expect(first).not.toHaveAttribute('data-mark', key!)
    expect([M.clock, M.plan]).toContain(await first.getAttribute('data-mark'))
  } finally {
    await app.close()
  }
})

test('the search looks through the marks and what was noted at them', async () => {
  const { app, page } = await open()
  try {
    await flag(page).click()
    await pane(page).getByRole('button', { name: 'Markierung suchen' }).click()
    const list = pane(page).getByRole('list', { name: 'Markierungen' })
    await page.keyboard.type('fahrplan')
    await expect(list.locator('.passage')).toHaveCount(1)
    await expect(list.locator('strong')).toHaveText('Fahrplan')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('einleitung')
    await expect(list).toContainText('Man kommt pünktlich')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('muster')
    await expect(list.locator('.passage')).toHaveCount(5)
    // Each says where its work is kept.
    await expect(list.locator('.source').first()).toHaveText(
      'Muster, A. 2001, in Dissertation › Großstadt und Lektüre',
    )
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('weiterlesen')
    await expect(list.locator('.source').first()).toHaveText('Anders, B. 2002, in Lektüre › Wald')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('gibtesnicht')
    await expect(pane(page)).toContainText('Keine Markierung passt dazu.')
  } finally {
    await app.close()
  }
})

test('a mark of two paragraphs is found by words across them, put in, and seen as used', async () => {
  const { app, page } = await open()
  server.zotero.put(
    'MARKZWEI',
    fakeMark('FILE0001', 11, {
      annotationText: 'Am Ende steht die Pause.\n\nDanach beginnt der Fahrplan von vorn.',
    }),
  )
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    await expect(row(page, 'MARKZWEI')).toHaveCount(1)
    await pane(page).getByRole('button', { name: 'Markierung suchen' }).click()
    const list = pane(page).getByRole('list', { name: 'Markierungen' })
    // Typed as it is read, then pasted as it was copied.
    await page.keyboard.type('die Pause. Danach beginnt')
    await expect(list.locator('.passage')).toHaveCount(1)
    await expect(list.locator('strong')).toHaveText(/die Pause\.\s+Danach beginnt/)
    await page.keyboard.press(`${MOD}+a`)
    // The field makes spaces of the ends of lines, as it does for a paste.
    await page.evaluate(() =>
      document.execCommand('insertText', false, 'steht die Pause.\n\nDanach beginnt der'),
    )
    await expect(list.locator('.passage')).toHaveCount(1)

    const found = list.locator('[data-mark="MARKZWEI"]')
    await found.locator('.passage').click()
    await found.getByRole('button', { name: 'Zitat einfügen', exact: true }).click()
    await expect
      .poll(sheet)
      .toContain(
        '"Am Ende steht die Pause. Danach beginnt der Fahrplan von vorn." @muster2001[S. 196]',
      )
    await pane(page).getByRole('button', { name: 'Suche schließen' }).click()
    // It is used: it leaves the open ones, and is pushed in among all.
    await expect(row(page, 'MARKZWEI')).toHaveCount(0)
    await pane(page).getByRole('radio', { name: 'Alle' }).click()
    await expect(row(page, 'MARKZWEI')).toHaveClass(/used/)
  } finally {
    await app.close()
  }
})

test('the rows are one Tab stop, and the keys go through them and open them', async () => {
  const { app, page } = await open()
  try {
    await finds(page)
    await passage(page, M.clock).focus()
    await page.keyboard.press('ArrowDown')
    await expect(passage(page, M.plan)).toBeFocused()
    await page.keyboard.press('End')
    await expect(passage(page, M.digit)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row(page, M.digit)).toHaveClass(/open/)
    await page.keyboard.press('Tab')
    await expect(row(page, M.digit).getByRole('checkbox')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(act(page, M.digit, 'Zitat einfügen')).toBeFocused()
    await expect(pane(page).locator('.parts .work ul [data-row][tabindex="0"]')).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('with Zotero closed the kept marks are shown, and that is said; a mark is shown in Zotero', async () => {
  const note = join(sandbox.base, 'shown.txt')
  const first = await open()
  await first.app.close()
  await server.close()
  process.env['EZETTA_TEST_SHOW'] = note
  const { app, page } = await open({ ready: false })
  delete process.env['EZETTA_TEST_SHOW']
  try {
    await finds(page)
    await expect(pane(page)).toContainText('Zotero ist nicht geöffnet. Markierungen vom')
    await expect(passage(page, M.clock)).toContainText('S. 190')
    await passage(page, M.clock).click()
    await act(page, M.clock, 'In Zotero zeigen').click()
    await pane(page).getByRole('button', { name: 'Zotero öffnen' }).click()
    await expect
      .poll(() => readFile(note, 'utf8').catch(() => ''))
      .toBe(
        'open zotero://open-pdf/library/items/FILE0001?annotation=MARKUHR1\nopen zotero://select/library\n',
      )
  } finally {
    await app.close()
  }
})

test('what another sheet uses is used', async () => {
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/auswertung.typ'),
    'Dort heißt es: "Jede Uhr der Stadt zeigt eine andere Zeit" @muster2001.\n',
  )
  const { app, page } = await open()
  try {
    await finds(page)
    await expect(row(page, M.plan)).toHaveCount(1)
    await expect(row(page, M.clock)).toHaveCount(0)
    // In that sheet the citation is taken out: the mark is open again.
    await openSheet(page, 'methoden/auswertung.typ')
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('Nichts.')
    await expect(row(page, M.clock)).toHaveCount(1)
  } finally {
    await app.close()
  }
})
