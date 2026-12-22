import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { createSandbox, launchAt, MOD, settingsFile, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

let sandbox: Sandbox
let server: ZoteroServer

test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib':
      '@book{muster2001, title = {Ein Buch}, author = {Muster, Anna}, year = {2001}}\n',
  })
  server = await zoteroServer()
  const { zotero } = server
  const book = join(sandbox.base, 'Ein Büchlein.pdf')
  // Twenty pages that are printed as 185 to 204.
  await writeFile(book, simplePdf(Array.from({ length: 20 }, (_, i) => `${i + 185}   Ein Buch`)))
  zotero.files.set('FILE0001', book)
  zotero.put('WORK0001', { itemType: 'book', title: 'Ein Buch', citationKey: 'muster2001' })
  zotero.put('WORK0002', { itemType: 'book', title: 'Ein anderes', citationKey: 'anders2002' })
  const pdf = { itemType: 'attachment', contentType: 'application/pdf' }
  zotero.put('FILE0001', { ...pdf, parentItem: 'WORK0001' })
  zotero.put('FILE0002', { ...pdf, parentItem: 'WORK0002' })
  zotero.put('MARK0001', fakeMark('FILE0001', 2, { annotationText: 'eine Öffent- lichkeit' }))
  zotero.put('MARK0002', fakeMark('FILE0002', 6))
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

/** The app beside the stand-in, which it asks again after `lookMs`. */
const open = (lookMs = 200) =>
  launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: String(lookMs) },
  })
async function settings(page: Page) {
  await page.keyboard.press(`${MOD}+,`)
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
  await dialog.getByRole('tab', { name: 'Bibliografie' }).click()
  const section = dialog.getByRole('region', { name: 'Markierungen aus Zotero zeigen' })
  return { section, toggle: section.getByRole('switch'), state: section.getByRole('status') }
}
const marks = (page: Page) =>
  page.evaluate(async () => {
    const answer = await window.api.zotero.library({})
    return answer.ok ? answer.value : null
  })

test('the marks from Zotero are read once they are switched on, with the printed page', async () => {
  const { app, page } = await open()
  try {
    const { toggle, state } = await settings(page)
    await expect(toggle).not.toBeChecked()
    await expect(state).toContainText('Es bleibt auf diesem Computer.')
    expect(server.zotero.asked).toEqual([])

    await toggle.click()
    await expect(state).toHaveText('2 Markierungen in 2 Werken')
    await expect
      .poll(async () => (await settingsFile(sandbox)) as object)
      .toMatchObject({ zotero: true })
    await expect
      .poll(async () => (await marks(page))?.works[0]?.marks[0]?.page)
      .toEqual({ state: 'corrected', page: '187', offset: 184, by: 'text' })
    const library = await marks(page)
    expect(library?.works).toMatchObject([
      { key: 'muster2001', marks: [{ text: 'eine Öffentlichkeit', joined: ['Öffentlichkeit'] }] },
    ])
    // The work that is not in the literature is counted, with the collections it is in (none).
    expect(library?.unmatched).toEqual({ works: 1, marks: 1, outside: [[]] })

    // A mark made in Zotero meanwhile, and one deleted there.
    server.zotero.put('MARK0003', fakeMark('FILE0001', 4))
    await expect(state).toHaveText('3 Markierungen in 2 Werken')
    server.zotero.delete('MARK0002')
    await expect(state).toHaveText('2 Markierungen in 1 Werk')

    // Nothing of it is in the project, and Zotero was only read.
    expect(await readdir(sandbox.projectDir)).not.toContain('zotero')
    expect(await readdir(join(sandbox.userData, 'zotero'))).toEqual(['library.json'])
    expect(server.others).toEqual([])

    await toggle.click()
    await expect(state).toContainText('Es bleibt auf diesem Computer.')
    await expect.poll(() => readdir(join(sandbox.userData, 'zotero'))).toEqual([])
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the settings say what has to be done in Zotero first', async () => {
  server.zotero.mode = 'denied'
  // Only the button asks again here.
  const { app, page } = await open(600_000)
  try {
    const { section, toggle, state } = await settings(page)
    await toggle.click()
    await expect(state).toContainText(
      '„Anderen Anwendungen auf diesem Computer erlauben, mit Zotero zu kommunizieren“',
    )
    server.zotero.mode = 'open'
    await section.getByRole('button', { name: 'Noch einmal versuchen' }).click()
    await expect(state).toHaveText('2 Markierungen in 2 Werken')
  } finally {
    await app.close()
  }
})

test('the marks are still there while Zotero is closed, and at the next start', async () => {
  const first = await open()
  try {
    const { toggle, state } = await settings(first.page)
    await toggle.click()
    await expect(state).toHaveText('2 Markierungen in 2 Werken')
    await expect
      .poll(async () => (await marks(first.page))?.works[0]?.marks[0]?.page.state)
      .toBe('corrected')
    await expect
      .poll(async () => readFile(join(sandbox.userData, 'zotero', 'library.json'), 'utf8'))
      .toContain('187')
    await server.close()
    await expect(state).toContainText('Zotero ist nicht geöffnet.')
  } finally {
    await first.app.close()
  }
  const { app, page } = await open()
  try {
    const { toggle, state } = await settings(page)
    await expect(toggle).toBeChecked()
    await expect(state).toContainText('bleiben die Markierungen, wie sie am')
    expect((await marks(page))?.works[0]?.marks[0]?.page).toMatchObject({ page: '187' })
    await server.open()
    await expect(state).toHaveText('2 Markierungen in 2 Werken')
  } finally {
    await app.close()
  }
})
