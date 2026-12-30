import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { createSandbox, fileText, launchAt, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** A scrapsheet beside the sheet that is written in: its passages go into the text at the caret. */

const quote = (cite: string, words: string): string =>
  `#quote(block: true, attribution: [@${cite}])[${words}]`
const A = quote(
  'simmel1903[S. 188]',
  '/*#around*/Davor. /*#end*//*#marked blue MARK0001*/Die Steigerung des Nervenlebens/*#end*/, die aus dem Wechsel kommt.',
)
const B = quote('weber1921[S. 12]', '/*#marked red MARK0009*/Die Stadt ist eine Ortschaft/*#end*/')
const C = quote('simmel1903', '/*#marked yellow MARK0002*/Die Blasiertheit ist seelisch/*#end*/')
const SCRAP = `= Stoff zum Tempo\n\nWas ich habe.\n\nSchneller\n${A}\n\nEin Gedanke.\n\n${B}\n\n${C}\n`
const DESIGN = '= Design\n\nDas Tempo der Stadt.\n\nZweiter Absatz.\n'
const BIB = `@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}
@book{weber1921, title = {Die Stadt}, author = {Weber, Max}, year = {1921}}
`
const PATH = 'methoden/stoff.typ'

let sandbox: Sandbox
let server: ZoteroServer
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': BIB,
    'content/methoden/design.typ': DESIGN,
    [`content/${PATH}`]: SCRAP,
  })
  const toml = join(sandbox.projectDir, 'project.toml')
  await writeFile(toml, `${await readFile(toml, 'utf8')}\n[items."${PATH}"]\nexport = false\n`)
  server = await zoteroServer()
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

const design = () => fileText(join(sandbox.projectDir, 'content/methoden/design.typ'))()
const scrap = () => fileText(join(sandbox.projectDir, 'content', PATH))()
const passages = (page: Page) => page.locator('.read .cm-passage')
const writing = (page: Page) => page.locator('.column:not(.read) .cm-content').first()
const tool = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: 'Stelle' }).getByRole('button', { name, exact: true })

/** Opens the chapter with the scrapsheet beside it, and the caret behind its first paragraph. */
async function openBeside(withZotero = false) {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  if (withZotero) await page.evaluate(() => window.api.zotero.setOn({ on: true }))
  await page.locator(`[role=option][data-path="${PATH}"]`).click({ modifiers: ['Alt'] })
  await expect(passages(page)).toHaveCount(3)
  await writing(page).getByText('Das Tempo der Stadt.').click()
  await page.keyboard.press('End')
  return { app, page }
}

test('a passage of a scrapsheet goes into the text at the caret', async () => {
  const { app, page } = await openBeside()
  try {
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    await first.locator('p').click()
    await expect(first).toHaveClass(/chosen/)
    await expect(first.locator('p')).toContainText('die aus dem Wechsel kommt.')
    // The caret stays with the chapter, and what is typed goes there.
    await expect(writing(page)).toBeFocused()
    await page.keyboard.type(' Neu.')
    await tool(page, 'Zitat einfügen').click()
    await expect
      .poll(design)
      .toContain('Stadt. Neu. "Die Steigerung des Nervenlebens" @simmel1903[S. 188]\n')
    await expect(first.locator('.cm-passage-use')).toHaveText('Zitiert in diesem Blatt')
    await expect(writing(page)).toBeFocused()

    // One of another work, as a block.
    await second.click()
    await expect(first).not.toHaveClass(/chosen/)
    await tool(page, 'Als Blockzitat einfügen').click()
    await expect
      .poll(design)
      .toContain('attribution: [@weber1921[S. 12]])[Die Stadt ist eine Ortschaft]')
    // Its wording is put right in the excerpt, not here.
    await expect(tool(page, 'Wortlaut berichtigen')).toHaveCount(0)
    // One step back takes out what one press put in.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(design).not.toContain('weber1921')
    await expect.poll(design).toContain('@simmel1903[S. 188]')
    expect(await scrap()).toBe(SCRAP)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('with the keys a passage is chosen and put in', async () => {
  const { app, page } = await openBeside()
  try {
    await passages(page).nth(0).click()
    await page.locator('.read .cm-content').focus()
    await page.keyboard.press('ArrowDown')
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await page.keyboard.press('Enter')
    await expect.poll(design).toContain('"Die Stadt ist eine Ortschaft" @weber1921[S. 12]')
    await expect(writing(page)).toBeFocused()
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a press on the own words moves the editor there, and back again', async () => {
  const { app, page } = await openBeside()
  try {
    await passages(page).nth(0).click()
    // The tools over a description end where its words begin.
    const described = page.locator('.read .cm-passage-note.first')
    const bar = (await page.getByRole('toolbar', { name: 'Stelle' }).boundingBox())!
    const line = (await described.boundingBox())!
    const words = await described.evaluate((one) => {
      const range = document.createRange()
      range.selectNodeContents(one)
      return range.getBoundingClientRect().top
    })
    expect(bar.y + bar.height).toBeLessThanOrEqual(words + 1)
    await described.click({ position: { x: 24, y: line.height - 12 } })
    await expect(writing(page)).toContainText('Was ich habe.')
    await page.keyboard.press('End')
    await page.keyboard.type(' und lauter')
    await expect.poll(scrap).toContain('Schneller und lauter\n#quote')
    // The chapter beside it is a text like any other, and takes the editor back.
    await page.locator('.read').getByText('Zweiter Absatz.').click()
    await expect(writing(page)).toContainText('Zweiter Absatz.')
    await expect(passages(page)).toHaveCount(3)
    await passages(page).nth(1).click()
    await tool(page, 'Nur den Beleg einfügen').click()
    await expect.poll(design).toContain('@weber1921[S. 12]')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage without a page asks once for the printed number', async () => {
  const { zotero } = server
  zotero.put('WORK0001', { itemType: 'book', title: 'Das Geistesleben', citationKey: 'simmel1903' })
  zotero.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  zotero.put('MARK0002', fakeMark('FILE0001', 6, { annotationText: 'Text der Seite.' }))
  const book = join(sandbox.base, 'Buch.pdf')
  await writeFile(book, simplePdf(Array.from({ length: 20 }, () => 'Ein Buch')))
  zotero.files.set('FILE0001', book)
  const { app, page } = await openBeside(true)
  try {
    const third = passages(page).nth(2)
    await third.click()
    await expect(tool(page, 'Seite aufschlagen')).toBeVisible()
    await tool(page, 'Zitat einfügen').click()
    const field = page.locator('.read .cm-place-form input')
    await expect(field).toBeFocused()
    await field.fill('191')
    await page.keyboard.press('Enter')
    await expect
      .poll(design)
      .toContain('Stadt. "Die Blasiertheit ist seelisch" @simmel1903[S. 191]')
    // It is known from then on. Nothing is written into the scrapsheet.
    await page.keyboard.press(`${MOD}+z`)
    await tool(page, 'Nur den Beleg einfügen').click()
    await expect.poll(design).toContain('Stadt. @simmel1903[S. 191]')
    expect(await scrap()).toBe(SCRAP)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
