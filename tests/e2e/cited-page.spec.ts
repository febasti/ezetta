import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { card, expectLine, works } from './citeCard'
import { createSandbox, fileText, launchAt, TYPST, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** The page a citation is about, from the PDF in the writer's Zotero, under the citation's card. */

const BIB = `@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}
@article{weber1919, title = {Wissenschaft als Beruf}, author = {Weber, Max}, year = {1919}}
@book{riegl1903, title = {Der Denkmalkultus}, author = {Riegl, Alois}, year = {1903}}
`
const SHEET = `= Tempo

Er nennt es "die Steigerung des Nervenlebens in der großen Stadt" #[vgl. @simmel1903[S. 188]; anders @weber1919 @riegl1903[S. 5]] und geht weiter.

Ein Satz mit Fußnote.#footnote[Dazu @simmel1903[S. 191].] Der letzte Absatz.
`

let sandbox: Sandbox
let server: ZoteroServer
test.beforeEach(async () => {
  test.skip(!TYPST, 'the page is drawn by Typst')
  sandbox = await createSandbox({ 'library.bib': BIB, 'content/methoden/design.typ': SHEET })
  server = await zoteroServer()
  const { zotero } = server
  zotero.put('WORK0001', { itemType: 'book', title: 'Das Geistesleben', citationKey: 'simmel1903' })
  zotero.put('WORK0002', {
    itemType: 'journalArticle',
    title: 'Wissenschaft als Beruf',
    citationKey: 'weber1919',
    pages: '481-499',
  })
  zotero.put('WORK0003', { itemType: 'book', title: 'Denkmalkultus', citationKey: 'riegl1903' })
  for (const n of [1, 2])
    zotero.put(`FILE000${n}`, {
      itemType: 'attachment',
      contentType: 'application/pdf',
      parentItem: `WORK000${n}`,
    })
  zotero.put(
    'MARK0001',
    fakeMark('FILE0001', 3, {
      annotationText: 'die Steigerung des Nervenlebens in der großen Stadt',
      annotationComment: 'Kernsatz, auch für die Einleitung.',
    }),
  )
  zotero.put('MARK0002', fakeMark('FILE0001', 3, { annotationText: 'Ein anderer Satz.' }))
  // One leaf before the first page of the article, as a library puts it there.
  await putBook('FILE0001', 185)
  await putBook('FILE0002', 480)
})
test.afterEach(async () => {
  if (!TYPST) return
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

async function putBook(key: string, first: number | null): Promise<void> {
  const book = join(sandbox.base, `${key}.pdf`)
  const heads = Array.from({ length: 20 }, (_, i) =>
    first === null ? 'Ein Buch' : `${i + first}   Ein Buch`,
  )
  await writeFile(book, simplePdf(heads))
  server.zotero.files.set(key, book)
}

const text = () => fileText(join(sandbox.projectDir, 'content/methoden/design.typ'))
const button = (page: Page, name: string): Locator =>
  card(page).getByRole('button', { name, exact: true })
const openPage = (page: Page) => card(page).locator('.cm-cite-open-page')
const shown = (page: Page) => card(page).locator('.cm-page-frame')
const pageName = (page: Page) => card(page).locator('.cm-page-name')

async function open(withZotero = true) {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  if (withZotero) await page.evaluate(() => window.api.zotero.setOn({ on: true }))
  return { app, page }
}
/** The one citation in the text; the other is in the note. */
const chip = (page: Page) => page.locator('.cm-content .cm-cite').first()

test('the page goes with the chosen work, and stays as high', async () => {
  const { app, page } = await open()
  try {
    await expect.poll(() => server.zotero.asked.length).toBeGreaterThan(3)
    await chip(page).click({ position: { x: 40, y: 8 } })
    await works(page).nth(0).locator('.cm-cite-name').click()
    // Only the card, until the page is asked for.
    await expect(shown(page)).toHaveCount(0)
    await openPage(page).click()
    await expect(shown(page).locator('img')).toBeVisible()
    await expect(pageName(page)).toHaveText('S. 188')
    await expect(shown(page).locator('.cm-page-mark')).toHaveCount(2)
    // The mark that is quoted is told from the other one, and the note stands beside the page.
    await expect(shown(page).locator('.cm-page-mark.own')).toHaveCount(1)
    await expect(shown(page)).toContainText('Kernsatz, auch für die Einleitung.')
    const high = (await card(page).boundingBox())!.height
    const area = card(page).locator('.cm-cite-page')
    const pageHigh = (await area.boundingBox())!.height

    // A work without a page opens at its first one, which can be written in.
    await works(page).nth(1).locator('.cm-cite-name').click()
    await expect(pageName(page)).toHaveText('S. 481')
    expect((await card(page).boundingBox())!.height).toBeCloseTo(high, 0)
    await button(page, 'Seite danach').click()
    await expect(pageName(page)).toHaveText('S. 482')
    await button(page, 'Als Stelle übernehmen').click()
    await expectLine(
      page,
      'vgl. [Simmel 1903, S. 188] anders [Weber 1919, S. 482] [Riegl 1903, S. 5]',
    )
    await expect.poll(text()).toContain('@weber1919[S. 482]')
    await expect(button(page, 'Als Stelle übernehmen')).toHaveCount(0)

    // Turned away from the place, and back.
    await button(page, 'Seite davor').click()
    await expect(pageName(page)).toHaveText('S. 481')
    await button(page, 'Zurück zu S. 482').click()
    await expect(pageName(page)).toHaveText('S. 482')

    // One without a PDF says so, as high; the arrow keys go on to it, over the place.
    for (let i = 0; i < 10; i += 1) {
      if (
        await works(page)
          .nth(2)
          .evaluate((el) => el.matches('.chosen, .inside'))
      )
        break
      await page.keyboard.press('ArrowRight')
    }
    await expect(shown(page)).toHaveText('Zu diesem Werk liegt kein PDF in Zotero.')
    expect((await area.boundingBox())!.height).toBeCloseTo(pageHigh, 0)
    await openPage(page).click()
    await expect(shown(page)).toHaveCount(0)
    await expect(openPage(page)).toBeDisabled()
    await expect(openPage(page)).toHaveAttribute('title', 'Kein PDF in Zotero')
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    expect(server.others).toEqual([])
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('another place that is typed turns the page, and all of it can be seen', async () => {
  const { app, page } = await open()
  try {
    await chip(page).click({ position: { x: 40, y: 8 } })
    await works(page).nth(0).locator('.cm-cite-name').click()
    await openPage(page).click()
    await expect(pageName(page)).toHaveText('S. 188')
    await page.keyboard.type('195')
    await expect(pageName(page)).toHaveText('S. 195')
    await expect.poll(text()).toContain('@simmel1903[S. 195]')
    const before = (await shown(page).boundingBox())!.height
    await button(page, 'Ganze Seite').click()
    await expect.poll(async () => (await shown(page).boundingBox())!.height).toBeGreaterThan(before)
    await button(page, 'Nur die Stelle').click()
    await expect.poll(async () => (await shown(page).boundingBox())!.height).toBe(before)
    // A page the PDF does not have.
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('700')
    await expect(card(page)).toContainText('S. 700 ist nicht in dieser PDF.')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the writer is asked once what is printed on a page nobody knows', async () => {
  await putBook('FILE0001', null)
  const { app, page } = await open()
  try {
    await chip(page).click({ position: { x: 40, y: 8 } })
    await works(page).nth(0).locator('.cm-cite-name').click()
    await openPage(page).click()
    await expect(card(page)).toContainText('Welche Zahl ist auf dieser Seite gedruckt?')
    await expect(pageName(page)).toHaveText('PDF-S. 2')
    const field = card(page).getByRole('textbox', { name: 'Gedruckte Seite' })
    await field.click()
    await field.fill('186')
    await page.keyboard.press('Enter')
    await expect(pageName(page)).toHaveText('S. 188')
    await expect(shown(page).locator('.cm-page-mark.own')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    // The other citation, in a note, knows it too.
    await page.locator('.cm-footnote-marker').first().click()
    await page.locator('.cm-note-card.editing .cm-note-edit .cm-cite').first().click()
    await works(page).nth(0).locator('.cm-cite-name').click()
    await openPage(page).click()
    await expect(pageName(page)).toHaveText('S. 191')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('without Zotero the card is as it was, and with it closed it says so', async () => {
  const { app, page } = await open(false)
  try {
    await chip(page).click({ position: { x: 40, y: 8 } })
    await works(page).nth(0).locator('.cm-cite-name').click()
    await expect(button(page, 'Zu prüfen')).toBeVisible()
    await expect(openPage(page)).toBeHidden()
    await page.keyboard.press('Escape')

    await page.evaluate(() => window.api.zotero.setOn({ on: true }))
    await expect
      .poll(() => page.evaluate(() => window.api.zotero.hasPdf({ work: 'simmel1903' })))
      .toEqual({ ok: true, value: { pdf: 'yes' } })
    await server.close()
    await chip(page).click({ position: { x: 40, y: 8 } })
    await works(page).nth(0).locator('.cm-cite-name').click()
    await openPage(page).click()
    await expect(shown(page)).toContainText('wenn Zotero geöffnet ist')
  } finally {
    await app.close()
  }
})
