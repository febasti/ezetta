import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { createSandbox, fileText, launchAt, MOD, openSheet, TYPST, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** What is done with the passages of an excerpt: the only ways past the lock on a source's words. */

const quote = (place: string | null, words: string): string =>
  `#quote(block: true, attribution: [@simmel1903${place === null ? '' : `[${place}]`}])[${words}]`
const FIRST = quote(
  'S. 188',
  '/*#around*/Eins davor. Zwei davor. /*#end*//*#marked blue MARK0001*/Die Steigerung des ' +
    'Nervenlehens/*#end*/, die aus dem Wechsel kommt. /*#around*/Der Satz danach./*#end*/',
)
const SECOND = quote('S. 191', '/*#marked yellow MARK0003*/Die Blasiertheit./*#end*/')
const EXCERPT = `/*#excerpt simmel1903*/\n\n${FIRST}\n\nDer Kern des Arguments.\n\n${SECOND}\n`
const BIB =
  '@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}\n'

let sandbox: Sandbox
let server: ZoteroServer
test.beforeEach(async () => {
  sandbox = await createSandbox({ 'library.bib': BIB, 'excerpts/simmel1903.typ': EXCERPT })
  server = await zoteroServer()
  const { zotero } = server
  zotero.put('WORK0001', { itemType: 'book', title: 'Das Geistesleben', citationKey: 'simmel1903' })
  zotero.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  zotero.put('MARK0001', fakeMark('FILE0001', 3, { annotationText: 'Text der Seite.' }))
  zotero.put('MARK0003', fakeMark('FILE0001', 6, { annotationText: 'Text der Seite.' }))
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

/** The pages 185 to 204, with nothing printed on them that names them when `named` is false. */
async function putBook(named = true): Promise<void> {
  const book = join(sandbox.base, 'Buch.pdf')
  const heads = Array.from({ length: 20 }, (_, i) => (named ? `${i + 185}   Ein Buch` : 'Ein Buch'))
  const drawn = new Map([[4, '0.8 0.2 0.2 rg 60 500 200 100 re f']])
  await writeFile(book, simplePdf(heads, drawn))
  server.zotero.files.set('FILE0001', book)
}

const file = (): string => join(sandbox.projectDir, 'excerpts/simmel1903.typ')
const text = () => fileText(file())
const passages = (page: Page) => page.getByRole('group', { name: /^Stelle(, S\. | ohne Seite)/ })
const tool = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: 'Stelle' }).getByRole('button', { name, exact: true })
const field = (page: Page) => page.getByRole('textbox', { name: 'Wortlaut' })

async function openExcerpt(withZotero = true) {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  if (withZotero) await page.evaluate(() => window.api.zotero.setOn({ on: true }))
  await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
  await expect(page.getByRole('heading', { name: 'Das Geistesleben' })).toBeVisible()
  return { app, page }
}

test('a sentence more or less is shown and kept', async () => {
  const { app, page } = await openExcerpt(false)
  try {
    const first = passages(page).first()
    await first.locator('p').click()
    await expect(tool(page, 'Satz davor weglassen')).toHaveCount(0)
    await tool(page, 'Satz davor aufnehmen').click()
    await expect(first.locator('p')).toHaveText(/^Zwei davor\. Die Steigerung/)
    await tool(page, 'Satz davor aufnehmen').click()
    await expect(first.locator('p')).toHaveText(/^Eins davor\. Zwei davor\. Die Steigerung/)
    await expect(tool(page, 'Satz davor aufnehmen')).toBeDisabled()
    await tool(page, 'Satz davor weglassen').click()
    await expect
      .poll(text())
      .toContain('/*#around*/Eins davor. /*#end*/Zwei davor. /*#marked blue MARK0001*/')

    // With the keys: Tab leads to the tools, and the focus stays on the one that was pressed.
    await page.locator('.cm-content').first().focus()
    await page.keyboard.press('Tab')
    await expect(tool(page, 'Einsortieren')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(tool(page, 'Satz davor aufnehmen')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(first.locator('p')).toHaveText(/^Die Steigerung/)
    await page.keyboard.press('Escape')
    await page.keyboard.press(`${MOD}+z`)
    await page.keyboard.press(`${MOD}+z`)
    await page.keyboard.press(`${MOD}+z`)
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(text()).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the wording is put right in its field, and nothing typed there is lost', async () => {
  const { app, page } = await openExcerpt(false)
  try {
    const first = passages(page).first()
    await first.locator('p').click()
    await tool(page, 'Wortlaut berichtigen').click()
    await expect(field(page)).toBeFocused()
    await expect(field(page).locator('.cm-passage-mark')).toHaveText(
      'Die Steigerung des Nervenlehens',
    )
    // Escape leaves it as it was.
    await page.keyboard.type(' Falsch.')
    await page.keyboard.press('Escape')
    await expect(field(page)).toHaveCount(0)
    await expect.poll(text()).toBe(EXCERPT)

    await tool(page, 'Wortlaut berichtigen').click()
    for (let i = 0; i < ', die aus dem Wechsel kommt.'.length; i += 1)
      await page.keyboard.press('ArrowLeft')
    for (let i = 0; i < 'Nervenlehens'.length; i += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('Nervenlebens')
    await page.keyboard.press('Enter')
    const right = EXCERPT.replace('Nervenlehens', 'Nervenlebens').replace(
      'danach./*#end*/]',
      'danach./*#end*/] /*#corrected*/',
    )
    await expect.poll(text()).toBe(right)
    await expect(first.getByRole('img', { name: 'Wortlaut berichtigt' })).toBeVisible()

    // What is typed is written when another passage is chosen, and when the sheet is left.
    await tool(page, 'Wortlaut berichtigen').click()
    await page.keyboard.type(' Mehr.')
    await passages(page).nth(1).locator('p').click()
    await expect.poll(text()).toBe(right.replace('Wechsel kommt.', 'Wechsel kommt. Mehr.'))
    await tool(page, 'Wortlaut berichtigen').click()
    await page.keyboard.type(' Ende.')
    await openSheet(page)
    await expect
      .poll(text())
      .toContain('/*#marked yellow MARK0003*/Die Blasiertheit. Ende./*#end*/')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage is typed in by hand and goes to its page', async () => {
  const { app, page } = await openExcerpt(false)
  try {
    await page.getByRole('button', { name: 'Stelle', exact: true }).click()
    const place = page.getByRole('textbox', { name: 'Seite' })
    await expect(place).toBeFocused()
    await page.keyboard.type('189-190')
    await page.keyboard.press('Enter')
    await expect(field(page)).toBeFocused()
    await expect(page.getByRole('button', { name: 'Aufnehmen' })).toBeDisabled()
    await page.keyboard.type('Der #Verstand [ist] kühl.')
    await page.getByRole('button', { name: 'Aufnehmen' }).click()
    const typed = quote('S. 189–190', '/*#marked hand*/Der \\#Verstand \\[ist\\] kühl./*#end*/')
    const with_ = EXCERPT.replace(SECOND, `${typed}\n\n${SECOND}`)
    await expect.poll(text()).toBe(with_)
    const added = passages(page).nth(1)
    await expect(added).toHaveClass(/chosen/)

    // Its page and its words can be changed, and nothing says that they were.
    await tool(page, 'Wortlaut berichtigen').click()
    await page.keyboard.type(' Ja.')
    await place.fill('190')
    await page.keyboard.press('Enter')
    await expect
      .poll(text())
      .toBe(with_.replace('S. 189–190', 'S. 190').replace('kühl.', 'kühl. Ja.'))
    await expect(added.locator('.cm-passage-page')).toHaveText('190')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('an excerpt of a work without marks begins with a passage by hand', async () => {
  await rm(file())
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page
      .locator('.toolbar')
      .getByRole('button', { name: 'Seitenleiste', exact: true })
      .click()
    const pane = page.getByRole('complementary', { name: 'Seitenleiste' })
    await pane.getByRole('radio', { name: 'Bibliothek' }).click()
    await pane.locator('.work .head', { hasText: 'Simmel' }).click()
    await pane.getByRole('button', { name: 'Exzerpt anlegen' }).click()
    await expect(page.getByRole('textbox', { name: 'Seite' })).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.type('Ohne Seite.')
    await page.keyboard.press(`${MOD}+Enter`)
    await expect
      .poll(text())
      .toBe(`/*#excerpt simmel1903*/\n\n${quote(null, '/*#marked hand*/Ohne Seite./*#end*/')}\n`)
    // The page can be named later.
    await page.getByRole('button', { name: 'S. ?' }).click()
    await expect(page.getByRole('textbox', { name: 'Seite' })).toBeFocused()
    await page.keyboard.type('7')
    await page.keyboard.press('Enter')
    await expect.poll(text()).toContain('@simmel1903[S. 7]')
  } finally {
    await app.close()
  }
})

test('the page is shown beside the words, and turned', async () => {
  test.skip(!TYPST, 'the page is cut out of the PDF with Typst')
  await putBook()
  const { app, page } = await openExcerpt()
  try {
    const first = passages(page).first()
    const open = first.getByRole('button', { name: '188' })
    await open.click()
    await expect(first.getByRole('img', { name: 'S. 188' })).toBeVisible({ timeout: 20_000 })
    await first.getByRole('button', { name: 'Seite danach' }).click()
    await expect(first.getByRole('img', { name: 'PDF-S. 5' })).toBeVisible({ timeout: 20_000 })
    await first.getByRole('button', { name: 'Seite davor' }).click()
    await expect(first.getByRole('img', { name: 'S. 188' })).toBeVisible()
    // It stays while a note is written under the passage.
    await page.locator('.cm-content').getByText('Der Kern des Arguments.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Ja.')
    await expect(first.getByRole('img', { name: 'S. 188' })).toBeVisible()
    await first.locator('p').first().click()
    await tool(page, 'Wortlaut berichtigen').click()
    await expect(field(page)).toBeFocused()
    await expect(first.getByRole('img', { name: 'S. 188' })).toBeVisible({ timeout: 20_000 })
    await page.keyboard.press('Escape')
    await expect(first.getByRole('img')).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

/** The one picture there is beside the excerpts, by its file in the project. */
async function onlyPicture(): Promise<string> {
  const names = await readdir(join(sandbox.projectDir, 'excerpts/pictures'))
  expect(names).toEqual([expect.stringMatching(/^simmel1903-189-MARK0002\.(png|jpg)$/)])
  const assets = await readdir(join(sandbox.projectDir, 'assets')).catch(() => [])
  expect(assets.filter((name) => name.includes('MARK0002'))).toEqual([])
  return `excerpts/pictures/${names[0]}`
}

test('new marks are offered, and taken in at their pages or left out', async () => {
  test.skip(!TYPST, 'the picture is cut out of the PDF with Typst')
  await putBook()
  const { app, page } = await openExcerpt()
  try {
    const { zotero } = server
    await expect(passages(page)).toHaveCount(2)
    await expect(page.locator('.overview .news')).toHaveCount(0)
    const annotationPosition = JSON.stringify({ pageIndex: 4, rects: [[60, 500, 260, 600]] })
    const area = { annotationType: 'image', annotationText: '', annotationPosition }
    zotero.put('MARK0002', fakeMark('FILE0001', 4, { ...area, annotationComment: 'Die Karte' }))
    const news = page.locator('.overview .news')
    await expect(news).toContainText('Eine neue Markierung in Zotero, S. 189', { timeout: 15_000 })
    expect(await readFile(file(), 'utf8')).toBe(EXCERPT)
    await news.getByRole('button', { name: 'Aufnehmen' }).click()
    await expect(passages(page)).toHaveCount(3, { timeout: 20_000 })
    await expect(news).toHaveCount(0)
    // It lies beside the excerpt, and nothing is in `assets/` before it is put into the text.
    const PICTURE = await onlyPicture()
    const picture = quote('S. 189', `/*#marked yellow MARK0002*/#image("/${PICTURE}")/*#end*/`)
    await expect.poll(text()).toBe(EXCERPT.replace(SECOND, `Die Karte\n${picture}\n\n${SECOND}`))
    const second = passages(page).nth(1)
    await expect(second.getByRole('img', { name: 'Bild' })).toBeVisible()

    // What the picture says is typed off it, with the picture in sight.
    await second.getByRole('img', { name: 'Bild' }).click()
    await tool(page, 'Wortlaut abtippen').click()
    await expect(second.getByRole('img', { name: 'Bild' })).toBeVisible()
    await page.keyboard.type('Ein rotes Feld.')
    await page.keyboard.press('Enter')
    await expect
      .poll(text())
      .toContain(`/${PICTURE}")/*#end*/\n\n/*#marked yellow MARK0002*/Ein rotes Feld./*#end*/]`)

    // One that is left out is not offered again, but can be taken from the list of marks.
    zotero.put('MARK0004', fakeMark('FILE0001', 5, { annotationText: 'Text der Seite.' }))
    await expect(news).toBeVisible({ timeout: 15_000 })
    await news.getByRole('button', { name: 'Weglassen' }).click()
    await expect(news).toHaveCount(0)
    await expect.poll(text()).toContain('/*#without MARK0004*/')
    await page
      .locator('.toolbar')
      .getByRole('button', { name: 'Seitenleiste', exact: true })
      .click()
    const pane = page.getByRole('complementary', { name: 'Seitenleiste' })
    await pane.getByRole('radio', { name: 'Bibliothek' }).click()
    await pane.locator('.work .head', { hasText: 'Simmel' }).click()
    await pane.locator('[data-mark="MARK0004"] .passage').click()
    await pane.getByRole('button', { name: 'Ins Exzerpt' }).click()
    await expect(passages(page)).toHaveCount(4)
    await expect.poll(text()).not.toContain('#without')
    await expect(pane.getByRole('button', { name: 'Ins Exzerpt' })).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('what is not in the excerpt has an empty flag and comes back as it was', async () => {
  const PUT_RIGHT = SECOND.replace('Blasiertheit.', 'Blasiertheit selbst.')
  await writeFile(
    file(),
    EXCERPT.replace('1903*/\n', '1903*/\n/*#without MARK0002*/\n').replace(
      SECOND,
      `${PUT_RIGHT} /*#corrected*/`,
    ),
  )
  const before = await readFile(file(), 'utf8')
  server.zotero.put('MARK0002', fakeMark('FILE0001', 4, { annotationText: 'Die Uhren.' }))
  server.zotero.put('NOTE0001', fakeMark('FILE0001', 9, { annotationText: 'Neu.' }))
  const { app, page } = await openExcerpt()
  try {
    const flags = page.locator('.overview rect.flag')
    const empty = page.locator('.overview rect.empty')
    const count = page.getByRole('button', { name: /nicht im Exzerpt$/ })
    const list = page.getByRole('list', { name: 'Nicht im Exzerpt' })
    await expect(flags).toHaveCount(2, { timeout: 15_000 })
    await expect(empty).toHaveCount(2)
    await expect(count).toHaveText('1 nicht im Exzerpt')

    // A flag leads to its passage; one that is taken out leaves an empty flag and is counted.
    await flags.last().click()
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await tool(page, 'Stelle aus dem Exzerpt nehmen').click()
    await expect(passages(page)).toHaveCount(1)
    await expect(flags).toHaveCount(1)
    await expect(empty).toHaveCount(3)
    await expect(count).toHaveText('2 nicht im Exzerpt')
    await expect.poll(text()).toBe(before.replace('/*#corrected*/', '/*#corrected*/ /*#out*/'))

    // The list has them in the order of the book, and the empty flag shows its own alone.
    await count.click()
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(list.getByRole('listitem').first()).toContainText('Die Uhren.')
    await expect(list.getByRole('listitem').last()).toContainText('Die Blasiertheit selbst.')
    await expect(list).toContainText('Mit deiner Berichtigung')
    await empty.nth(1).click()
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await list.getByRole('button', { name: 'Zurückholen' }).click()
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await expect(passages(page).nth(1)).toContainText('Die Blasiertheit selbst.')
    await expect(list).toHaveCount(0)
    await expect(empty).toHaveCount(2)
    await expect.poll(text()).toBe(before)

    // The search finds nothing in one that is out, and Escape closes the list.
    await page.keyboard.press('Backspace')
    await expect(passages(page)).toHaveCount(1)
    await page.keyboard.press(`${MOD}+f`)
    await page.keyboard.type('Blasiertheit')
    await expect(page.locator('.cm-search-match')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await count.press('Enter')
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('the page has every mark on it, and offers what is not in the excerpt', async () => {
  test.skip(!TYPST, 'the page is cut out of the PDF with Typst')
  await putBook()
  const THIRD = quote('S. 188', '/*#marked green MARK0002*/Die Uhren./*#end*/')
  const at = (...rects: number[][]) => JSON.stringify({ pageIndex: 3, rects })
  server.zotero.put(
    'MARK0001',
    fakeMark('FILE0001', 3, {
      annotationText: 'Text der Seite.',
      annotationPosition: at([60, 500, 300, 512], [60, 484, 200, 496]),
    }),
  )
  server.zotero.put(
    'MARK0002',
    fakeMark('FILE0001', 3, {
      annotationText: 'Die Uhren.',
      annotationPosition: at([60, 300, 300, 312]),
    }),
  )
  await writeFile(file(), EXCERPT.replace(SECOND, `${THIRD} /*#out*/\n\n${SECOND}`))
  const { app, page } = await openExcerpt()
  try {
    const first = passages(page).first()
    await first.getByRole('button', { name: '188' }).click()
    await expect(first.locator('.cm-page-mark.own')).toHaveCount(2, { timeout: 20_000 })
    await expect(first.locator('.cm-page-mark.absent')).toHaveCount(1)
    await expect(first).toContainText('Eine Markierung auf dieser Seite ist nicht im Exzerpt.')
    // Beside words that are put right the marks are there, and nothing is offered.
    await tool(page, 'Wortlaut berichtigen').click()
    await expect(first.locator('.cm-page-mark.own')).toHaveCount(2, { timeout: 20_000 })
    await expect(first.locator('.cm-page-card')).not.toContainText('nicht im Exzerpt')
    await page.keyboard.press('Escape')
    await first.getByRole('button', { name: '188' }).click()
    await first.getByRole('button', { name: 'Zurückholen' }).click()
    await expect(passages(page)).toHaveCount(3)
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await expect.poll(text()).not.toContain('#out')
    await expect(page.locator('.cm-page-card')).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('an unknown page is asked for once and set for the whole file', async () => {
  await putBook(false)
  const bare = EXCERPT.replace('[S. 188]', '').replace('[S. 191]', '')
  await writeFile(file(), bare)
  const { app, page } = await openExcerpt()
  try {
    const unknown = page.getByRole('button', { name: 'S. ?' })
    await expect(unknown).toHaveCount(2)
    await expect(async () => {
      await unknown.first().click()
      await expect(page.getByText('Welche Zahl ist auf Seite 4 der PDF gedruckt?')).toBeVisible({
        timeout: 500,
      })
    }).toPass()
    await page.getByRole('textbox', { name: 'Gedruckte Seite' }).fill('188')
    await page.keyboard.press('Enter')
    await expect(unknown).toHaveCount(0)
    await expect.poll(text()).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
