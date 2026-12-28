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

async function open(options: { on?: boolean; ready?: boolean; english?: boolean } = {}) {
  await writeSettings(options.on ?? true, options.english ? { locale: 'en' } : undefined)
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '300' },
  })
  await page
    .locator('.toolbar')
    .getByRole('button', { name: options.english ? 'Sidebar' : 'Seitenleiste', exact: true })
    .click()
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
async function writeSettings(on: boolean, view?: Record<string, unknown>): Promise<void> {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(sandbox.userData, { recursive: true })
  await writeFile(
    join(sandbox.userData, 'settings.json'),
    JSON.stringify({ zotero: on, ...(view ? { view } : {}) }),
  )
}

const pane = (page: Page) => page.getByRole('complementary', { name: 'Seitenleiste' })
/** The halves of the tab. */
const half = (page: Page, name: 'Zitiert' | 'Bibliothek') => pane(page).getByRole('radio', { name })
/** A mark's row, wherever it stands first. */
const row = (page: Page, key: string) => pane(page).locator(`[data-mark="${key}"]`).first()
/** A work; where it stands in two open collections, the first. */
const book = (page: Page, name: string) => pane(page).locator('.work', { hasText: name }).first()
/** The switcher of the collections, and its menu. */
const switcher = (page: Page) => pane(page).getByRole('button', { name: /^Sammlung: / })
const menu = (page: Page) => page.getByRole('menu', { name: /^Sammlung: / })
const item = (page: Page, name: string) => menu(page).getByRole('menuitem', { name, exact: true })
/** The ways to the collections over the works, as the list shows them. */
const headings = (page: Page) => pane(page).locator('.parts h3')
/** The works of the Bibliothek, by who and when. */
const shelved = (page: Page) => pane(page).locator('.library .work > .head')
/** Chooses what the Bibliothek lists. */
async function filter(page: Page, name: string): Promise<void> {
  await pane(page).getByRole('button', { name: 'Werke auswählen' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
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
/** Opens a work in the Bibliothek, where its marks are unfolded. */
async function finds(page: Page, name = 'Muster'): Promise<void> {
  await half(page, 'Bibliothek').click()
  await shelf(page, name)
}

test('without Zotero the Bibliothek holds every work of the literature, in one list', async () => {
  const { app, page } = await open({ on: false })
  try {
    await expect(pane(page)).toContainText('1 Werk, 1 Beleg')
    await book(page, 'Anders').locator('.head').click()
    await expect(pane(page).getByRole('button', { name: 'Hier zitieren' })).toBeVisible()
    await expect(pane(page).getByRole('button', { name: 'In Zotero zeigen' })).toHaveCount(0)
    await expect(pane(page).locator('.edge')).toHaveCount(0)

    await half(page, 'Bibliothek').click()
    await expect(pane(page)).toContainText('4 Werke, 1 zitiert')
    await expect(switcher(page)).toHaveCount(0)
    await expect(shelved(page)).toHaveText([/Alt, C\./, /Anders, B\./, /Leer, D\./, /Muster, A\./])
    // The one cited has its number; the others none.
    await expect(pane(page).locator('.library .count')).toHaveText(['1'])
    // Only what has nothing to do with marks.
    await pane(page).getByRole('button', { name: 'Werke auswählen' }).click()
    await expect(page.getByRole('menuitem')).toHaveText(['Alle Werke', 'Noch nicht zitiert'])
    await page.getByRole('menuitem', { name: 'Noch nicht zitiert' }).click()
    await expect(pane(page)).toContainText('3 Werke noch nicht zitiert')
    await expect(shelved(page)).toHaveCount(3)
    await expect(pane(page).getByRole('button', { name: 'Werke auswählen' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(
      pane(page).getByRole('button', { name: 'Markierungen aus Zotero zeigen …' }),
    ).toBeVisible()
    expect(server.zotero.asked).toEqual([])
  } finally {
    await app.close()
  }
})

test('a cited work has the edge of its book, also closed, and a line that unfolds to its marks', async () => {
  const { app, page } = await open()
  try {
    // Closed: the edge, with a tick under the page that is cited.
    const anders = book(page, 'Anders')
    await expect(anders.locator('.book .flag')).toHaveCount(2)
    await expect(anders.locator('.book .tick')).toHaveCount(1)
    await anders.locator('.head').click()
    await expect(pane(page)).toContainText('S. 7')
    // The page is cited, so the mark on it is used; the note beside it is still open. In Zitiert
    // the marks are folded to begin with.
    const line = pane(page).getByRole('button', { name: '1 von 2 Markierungen offen' })
    await expect(line).toHaveAttribute('aria-expanded', 'false')
    await line.click()
    await expect(passage(page, M.wood)).toContainText('S. 7 Unter den Bäumen')
    await expect(row(page, M.wood)).toHaveClass(/used/)
    // It says where: only its page is cited, in this sheet; that leads to the place.
    await expect(row(page, M.wood).locator('.in-text')).toHaveText('Seite belegt in diesem Blatt')
    await row(page, M.wood).getByRole('button', { name: 'diesem Blatt' }).click()
    await expect(page.locator('.cm-content')).toBeFocused()
    await expect(passage(page, M.note)).toContainText('Hier weiterlesen')
    await expect(row(page, M.note).locator('.in-text')).toHaveCount(0)
    // A note at a place has no words to quote.
    await passage(page, M.note).click()
    await expect(act(page, M.note, 'Nur Beleg')).toBeVisible()
    await expect(act(page, M.note, 'Zitat einfügen')).toHaveCount(0)
    // The line stays as the writer left it: unfolded, the next time too.
    await anders.locator('.head').click()
    await anders.locator('.head').click()
    await expect(line).toHaveAttribute('aria-expanded', 'true')
  } finally {
    await app.close()
  }
})

test('the Bibliothek lists every work of a collection, chosen in a menu, and a filter narrows it', async () => {
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
    await expect(pane(page)).toContainText('4 Werke, 1 zitiert')
    // Without a choice, all collections: each under the way to it, those in none last, with the
    // works Zotero does not have. A work in two stands under both; a collection whose work is
    // not in the literature is left out.
    await expect(switcher(page)).toHaveText('Alle Sammlungen')
    await expect(headings(page)).toHaveText([
      'Dissertation › Großstadt',
      'Lektüre',
      'Lektüre › Wald',
      'Ohne Sammlung',
    ])
    await expect(shelved(page)).toHaveText([
      /Muster, A\./,
      /Muster, A\./,
      /Anders, B\./,
      /Alt, C\./,
      /Leer, D\./,
    ])
    // One line of the reference; the edge also closed; the number of its citations in the project.
    await expect(book(page, 'Anders').locator('.reference')).toHaveCSS('white-space', 'nowrap')
    await expect(book(page, 'Anders').locator('.count')).toHaveText('1')
    await expect(book(page, 'Anders').locator('.count')).toHaveAttribute(
      'title',
      'Einmal im Projekt zitiert',
    )
    await expect(book(page, 'Leer').locator('.count, .edge')).toHaveCount(0)
    // Cited in the open sheet: the dot, in the Bibliothek too.
    await expect(book(page, 'Anders').locator('.dot.here')).toHaveCount(1)
    await expect(pane(page)).toContainText(
      '1 weiteres Werk in Zotero steht nicht in der Bibliografie.',
    )
    // The menu: all, then the collections at their depth, each with its works.
    await switcher(page).click()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      /Alle Sammlungen\s*4/,
      /Dissertation\s*1/,
      /Großstadt\s*1/,
      /Lektüre\s*2/,
      /Wald\s*1/,
      /Ohne Sammlung\s*2/,
    ])
    await item(page, 'Dissertation').click()
    // Its own works (none), then each below it under the way from it.
    await expect(switcher(page)).toHaveText('Dissertation')
    await expect(headings(page)).toHaveText(['Großstadt'])
    await switcher(page).click()
    await item(page, 'Großstadt').click()
    await expect(switcher(page)).toHaveText('Dissertation › Großstadt')
    await expect(headings(page)).toHaveCount(0)
    await expect(shelved(page)).toHaveText([/Muster, A\./])
    await expect(pane(page)).toContainText('1 Werk, 0 zitiert')

    // The filter: lit while it narrows, and the numbers in the menu are its own.
    const button = pane(page).getByRole('button', { name: 'Werke auswählen' })
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await button.click()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Alle Werke',
      'Noch nicht zitiert',
      'Mit offenen Markierungen',
      'Mit Bildern',
    ])
    await page.getByRole('menuitem', { name: 'Mit Bildern' }).click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(pane(page)).toContainText('1 Werk, 1 Bild')
    // An opened work lists only its pictures, and only their flags stand on the edge.
    await shelf(page, 'Muster')
    await expect(book(page, 'Muster').locator('[data-mark]')).toHaveCount(1)
    await expect(book(page, 'Muster').locator('.book .flag')).toHaveCount(1)
    await switcher(page).click()
    await expect(menu(page).getByRole('menuitem')).toHaveText([
      /Alle Sammlungen\s*1/,
      /Dissertation\s*1/,
      /Großstadt\s*1/,
      /Lektüre\s*1/,
    ])
    await item(page, 'Alle Sammlungen').click()
    await filter(page, 'Mit offenen Markierungen')
    await expect(pane(page)).toContainText('3 Werke, 7 offene Markierungen')
    await expect(shelved(page)).toHaveText([
      /Muster, A\./,
      /Muster, A\./,
      /Anders, B\./,
      /Alt, C\./,
    ])
    await filter(page, 'Noch nicht zitiert')
    await expect(pane(page)).toContainText('3 Werke noch nicht zitiert')
    await expect
      .poll(async () => (await settingsFile(sandbox)).view)
      .toMatchObject({ 'ui.literatureView': 'library', 'ui.libraryFilter': 'uncited' })
    await half(page, 'Zitiert').click()
    await expect(pane(page)).toContainText('1 Werk, 1 Beleg')
    await expect(pane(page).getByRole('button', { name: 'Werke auswählen' })).toHaveCount(0)
    // In the Bibliothek there is no order of the text.
    await pane(page).getByRole('button', { name: 'Reihenfolge' }).click()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Nach Namen',
      'Wie im Text',
      'Nach Häufigkeit',
    ])
    await page.keyboard.press('Escape')
    await half(page, 'Bibliothek').click()
    await pane(page).getByRole('button', { name: 'Reihenfolge' }).click()
    await expect(page.getByRole('menuitem')).toHaveText(['Nach Namen', 'Nach Häufigkeit'])
  } finally {
    await app.close()
  }
})

test('both halves in English, by the keys', async () => {
  const { app, page } = await open({ english: true })
  try {
    const side = page.getByRole('complementary', { name: 'Sidebar' })
    const cited = side.getByRole('radio', { name: 'Cited' })
    await expect(cited).toBeChecked()
    await expect(side).toContainText('1 work, 1 citation')
    // The scope's switcher, chosen with the keys.
    const scope = side.getByRole('button', { name: /^Scope: / })
    await expect(scope).toHaveText(/Sheet\s*Die Uhr der Stadt/)
    await scope.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
      /Sheet\s*Die Uhr der Stadt\s*1/,
      /Group\s*methoden\s*1/,
      /Project\s*.+\s*1/,
    ])
    await page.keyboard.press('Escape')
    // The used mark says where.
    await side.locator('.work', { hasText: 'Anders' }).locator('.head').click()
    await side.getByRole('button', { name: '1 of 2 highlights open' }).click()
    await expect(side.locator(`[data-mark="${M.wood}"] .in-text`)).toHaveText(
      'Page cited in this sheet',
    )
    // The other half, by the arrow keys of the bar.
    await cited.focus()
    await page.keyboard.press('ArrowRight')
    await expect(side.getByRole('radio', { name: 'Library' })).toBeChecked()
    await expect(side).toContainText('4 works, 1 cited')
    await expect(side.getByRole('button', { name: /^Collection: / })).toHaveText('All collections')
    await expect(side.locator('.library')).toContainText(
      '1 more work in Zotero is not in the bibliography.',
    )
    await side.getByRole('button', { name: 'Choose works' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
      'All works',
      'Not cited yet',
      'With open highlights',
      'With pictures',
    ])
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(side).toContainText('3 works not cited yet')
  } finally {
    await app.close()
  }
})

/**
 * What is painted in a part of the window, read off a picture of it: how many pixels wide the ink is
 * that stands out from the first pixel, and how much it stands out at most (0 to 255).
 */
async function painted(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const shot = await page.screenshot({ clip })
  return page.evaluate(
    async ({ png, width }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, image.width, image.height)
      const away = (i: number) =>
        Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c]! - data[c]!)))
      let most = 0
      const columns = new Set<number>()
      for (let y = 0; y < image.height; y += 1)
        for (let x = 0; x < image.width; x += 1) {
          const far = away((y * image.width + x) * 4)
          most = Math.max(most, far)
          if (far > 40) columns.add(x)
        }
      return { wide: columns.size / (image.width / width), most }
    },
    { png: shot.toString('base64'), width: clip.width },
  )
}

test('the dot and the hairline of a row are painted whole, also in the long list', async () => {
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
    for (const theme of ['light', 'dark', 'sepia']) {
      await page.evaluate(
        (name) => document.documentElement.setAttribute('data-theme', name),
        theme,
      )
      // The dot hangs in the pane's margin, outside its row: all five pixels of it.
      const dot = (await book(page, 'Anders').locator('.dot.here').boundingBox())!
      const { wide } = await painted(page, {
        x: dot.x - 3,
        y: dot.y - 2,
        width: dot.width + 6,
        height: dot.height + 4,
      })
      expect.soft(wide, theme).toBeGreaterThanOrEqual(4)
      // The hairline under a row stands in the gap to the next.
      const row = (await book(page, 'Alt, C.').boundingBox())!
      const line = await painted(page, {
        x: row.x + 16,
        y: row.y + row.height - 1,
        width: row.width - 32,
        height: 5,
      })
      expect.soft(line.most, theme).toBeGreaterThan(8)
    }
  } finally {
    await app.close()
  }
})

test('the menu of the collections is used with the keys', async () => {
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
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
    await half(page, 'Bibliothek').click({ position: { x: 4, y: 4 } })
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
    await half(page, 'Bibliothek').click()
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
    await half(page, 'Bibliothek').click()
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
    // A work without marks that comes into a collection is listed there.
    server.zotero.put('WORK0005', {
      itemType: 'book',
      title: 'Ohne Marken',
      citationKey: 'leer1999',
      collections: ['SAMM0003'],
    })
    await expect(pane(page).locator('.parts ul').first().locator('.work > .head')).toHaveText([
      /Leer, D\./,
      /Muster, A\./,
    ])
  } finally {
    await app.close()
  }
})

test('each group shows its own collection, kept by the project on this computer', async () => {
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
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

test('the number of a work counts the scope in Zitiert, and the project in the Bibliothek', async () => {
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/auswertung.typ'),
    'Dort @anders2002[S. 12] und @anders2002.\n',
  )
  const { app, page } = await open()
  try {
    const count = () => book(page, 'Anders').locator('.count')
    await expect(count()).toHaveText('1')
    await expect(count()).toHaveAttribute('title', 'Einmal in diesem Blatt zitiert')
    await pane(page)
      .getByRole('button', { name: /^Bereich: / })
      .click()
    await page.getByRole('menuitem', { name: /^Gruppe / }).click()
    await expect(count()).toHaveText('3')
    await expect(count()).toHaveAttribute('title', '3-mal in dieser Gruppe zitiert')
    // A work that is not cited has no number.
    await half(page, 'Bibliothek').click()
    await expect(count()).toHaveText('3')
    await expect(book(page, 'Muster').locator('.count')).toHaveCount(0)
    // Both pages that are cited have a tick, from all sheets.
    await expect(book(page, 'Anders').locator('.book .tick')).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('a page that comes to be cited gets a tick, which grows out once', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    const ticks = book(page, 'Muster').locator('.book .tick')
    await expect(ticks).toHaveCount(0)
    await passage(page, M.clock).click()
    await act(page, M.clock, 'Nur Beleg').click()
    await expect(ticks).toHaveCount(1)
    await expect(ticks).toHaveClass(/fresh/)
    // Its flag sinks, and its row says where it is used.
    await expect(row(page, M.clock).locator('.in-text')).toHaveText('Seite belegt in diesem Blatt')
    // Without motion it is simply there.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect
      .poll(() => ticks.evaluate((node) => getComputedStyle(node).animationDuration))
      .toBe('0s')
  } finally {
    await app.close()
  }
})

test('a mark is put in as a quotation with its printed page, in one step', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt stört')
    await finds(page)
    await filter(page, 'Mit offenen Markierungen')
    await passage(page, M.plan).click()
    await act(page, M.plan, 'Zitat einfügen').click()
    const written = `den Verkehr. "Der 'Fahrplan' ist ein \\*Versprechen\\* an alle." @muster2001[S. 190]\n`
    await expect.poll(sheet).toContain(written)
    // The caret is behind it, in the text: typing goes on there.
    await page.keyboard.type(' Weiter')
    await expect.poll(sheet).toContain('@muster2001[S. 190] Weiter\n')
    // Its flag sinks, and it leaves the open ones; its neighbour on the page does not. It says that
    // its words stand in this sheet.
    await expect(row(page, M.plan)).toHaveClass(/used/)
    await expect(row(page, M.plan).locator('.in-text')).toHaveText('Zitiert in diesem Blatt')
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
    // In Zitiert too: the closed work opens at its mark.
    const anders = book(page, 'Anders').locator('.book')
    const width = (await anders.boundingBox())!.width
    // Page 7 of 30.
    await anders.click({ position: { x: (width * 6.5) / 30, y: 12 } })
    await expect(book(page, 'Anders')).toHaveClass(/open/)
    await expect(pane(page).locator('.mark.open')).toHaveCount(1)
    await half(page, 'Bibliothek').click()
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

test('the search finds works by name, title and year, and by the words of their marks', async () => {
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
    await pane(page).getByRole('button', { name: 'Werk suchen' }).click()
    await expect(pane(page).getByRole('textbox')).toHaveAttribute(
      'placeholder',
      'Name, Titel oder Wort aus einer Markierung',
    )
    await page.keyboard.type('fahrplan')
    // A work, with what of it has the words under it; in every collection, the switcher away.
    await expect(shelved(page)).toHaveText([/Muster, A\./])
    await expect(switcher(page)).toHaveCount(0)
    const found = pane(page).locator('.found')
    await expect(found.locator('.passage')).toHaveCount(1)
    await expect(found.locator('strong')).toHaveText('Fahrplan')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('einleitung')
    await expect(found).toContainText('Man kommt pünktlich')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('weiterlesen')
    await expect(shelved(page)).toHaveText([/Anders, B\./])
    // By its year: a work without marks too.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('1999')
    await expect(shelved(page)).toHaveText([/Leer, D\./])
    await expect(found).toHaveCount(0)
    // A mark that was found opens its work at it.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('fahrplan')
    await found.locator('.passage').click()
    await expect(book(page, 'Muster')).toHaveClass(/open/)
    await expect(pane(page).locator(`.mark.open[data-mark="${M.plan}"]`)).toHaveCount(1)
    await page.keyboard.press(`${MOD}+a`)
    await page.locator('.literature input').fill('gibtesnicht')
    await expect(pane(page)).toContainText('Nichts passt dazu.')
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
    await filter(page, 'Mit offenen Markierungen')
    await expect(row(page, 'MARKZWEI')).toHaveCount(1)
    await pane(page).getByRole('button', { name: 'Werk suchen' }).click()
    const list = pane(page).locator('.found')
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

    await list.locator('[data-mark="MARKZWEI"] .passage').click()
    const found = row(page, 'MARKZWEI')
    await expect(found).toHaveClass(/open/)
    await found.getByRole('button', { name: 'Zitat einfügen', exact: true }).click()
    await expect
      .poll(sheet)
      .toContain(
        '"Am Ende steht die Pause. Danach beginnt der Fahrplan von vorn." @muster2001[S. 196]',
      )
    await pane(page).getByRole('button', { name: 'Suche schließen' }).click()
    // It is used: it leaves the open ones, and is pushed in among all.
    await shelf(page, 'Muster')
    await expect(pane(page).locator('.mark')).not.toHaveCount(0)
    await expect(row(page, 'MARKZWEI')).toHaveCount(0)
    await filter(page, 'Alle Werke')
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
    // The work itself, from its own line.
    await book(page, 'Muster')
      .locator(':scope > .inside > .actions')
      .getByRole('button', { name: 'In Zotero zeigen' })
      .click()
    await pane(page).getByRole('button', { name: 'Zotero öffnen' }).click()
    await expect
      .poll(() => readFile(note, 'utf8').catch(() => ''))
      .toBe(
        'open zotero://open-pdf/library/items/FILE0001?annotation=MARKUHR1\n' +
          'open zotero://select/library/items/WORK0001\nopen zotero://select/library\n',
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
    // It says where: its words stand in the other sheet, which it leads to.
    const where = row(page, M.clock).locator('.in-text')
    await expect(where).toContainText('Zitiert in')
    await expect(where).not.toContainText('diesem Blatt')
    await where.getByRole('button').click()
    await expect(page.locator('.cm-content')).toContainText('Dort heißt es')
    await expect(where).toHaveText('Zitiert in diesem Blatt')
    await filter(page, 'Mit offenen Markierungen')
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

test('words that were put right in an excerpt are shown, found and put in', async () => {
  const wrong = 'Jede Uhr der Stadt zeigt eine andere Zeit'
  const right = 'Jede Uhr der Vorstadt zeigte eine andere Zeit'
  const REST = ', bis der Verkehr eine einzige braucht.'
  const source = (words: string, signs: string) =>
    `#quote(block: true, attribution: [@muster2001[S. 190]])[/*#marked yellow ${M.clock}*/${words}/*#end*/${REST}]${signs}`
  const excerpt = join(sandbox.projectDir, 'excerpts/muster2001.typ')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(join(sandbox.projectDir, 'excerpts'), { recursive: true })
  await writeFile(
    excerpt,
    `/*#excerpt muster2001*/\n\n${source(right, ' /*#corrected*/')}\n\nNotiz.\n`,
  )
  // Quoted in another sheet as it was put right, which Zotero's words would not be found by.
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/auswertung.typ'),
    'Dort: "Uhr der Vorstadt zeigte eine andere" @muster2001.\n',
  )
  const { app, page } = await open()
  try {
    await finds(page)
    await expect(passage(page, M.clock)).toContainText(right)
    await expect(row(page, M.clock).locator('.in-text')).toContainText('Zitiert in')
    await writeAt(page, 'In der Stadt stört')
    await passage(page, M.clock).click()
    await act(page, M.clock, 'Zitat einfügen').click()
    await expect.poll(sheet).toContain(`Verkehr. "${right}" @muster2001[S. 190]`)

    // Put right again in the open excerpt, the row follows, and the words of before still count.
    await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
    const block = page.locator('.cm-content').getByRole('group', { name: 'Stelle, S. 190' })
    await block.locator('p').click()
    await page
      .getByRole('toolbar', { name: 'Stelle' })
      .getByRole('button', { name: 'Wortlaut berichtigen' })
      .click()
    await expect(page.getByRole('textbox', { name: 'Wortlaut' })).toBeFocused()
    for (let i = 0; i < REST.length; i += 1) await page.keyboard.press('ArrowLeft')
    for (let i = 0; i < 'Zeit'.length; i += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('Stunde')
    await page.keyboard.press('Enter')
    await expect(passage(page, M.clock)).toContainText('zeigte eine andere Stunde')
    await openSheet(page)
    await expect(passage(page, M.clock)).toContainText('zeigte eine andere Stunde')
    await expect(row(page, M.clock).locator('.in-text')).toHaveText('Zitiert in diesem Blatt')
    await expect(passage(page, M.clock)).not.toContainText(wrong)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
