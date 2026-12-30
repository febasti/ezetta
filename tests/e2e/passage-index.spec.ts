import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, modelsFolder, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** The model is not in the repository, and a runner of the CI service has none. */
const MODEL = resolve('.dev', 'passages', 'model.onnx')

let sandbox: Sandbox
let server: ZoteroServer

/** Lines of text as the PDF's own commands. */
const lines = (text: string): string => `0 -20 Td (${text}) Tj `.repeat(12)
const page = (text: string): string => `BT /F1 10 Tf 60 700 Td ${lines(text)} ET`

/** Its second page is none: a number stands in its place. What is before it can be read all the same. */
function damaged(pdf: Buffer): Buffer {
  const text = pdf.toString('latin1')
  const from = text.indexOf('\n6 0 obj\n') + '\n6 0 obj\n'.length
  const to = text.indexOf('\nendobj', from)
  return Buffer.from(text.slice(0, from) + '6'.padEnd(to - from) + text.slice(to), 'latin1')
}

test.beforeEach(async () => {
  sandbox = await createSandbox({})
  server = await zoteroServer()
  const { zotero } = server
  zotero.putCollection('COLL0001', 'Arbeit')
  zotero.putCollection('COLL0002', 'Stadt', 'COLL0001')
  zotero.putCollection('COLL0003', 'Anderes')
  const pdf = { itemType: 'attachment', contentType: 'application/pdf' }
  const add = async (i: number, title: string, collection: string, drawn: string | null) => {
    const path = join(sandbox.base, `${i}.pdf`)
    const pages = drawn === null ? new Map() : new Map([0, 1, 2, 3].map((at) => [at, drawn]))
    await writeFile(path, damaged(simplePdf(['1', '2', '3', '4'], pages as Map<number, string>)))
    zotero.put(`WORK000${i}`, { itemType: 'book', title, collections: [collection] })
    zotero.put(`FILE000${i}`, { ...pdf, parentItem: `WORK000${i}` })
    zotero.files.set(`FILE000${i}`, path)
  }
  await add(1, 'Gehen', 'COLL0002', page('Wer durch die alte Stadt geht, liest ihre Wege.'))
  await add(2, 'Ein Scan', 'COLL0001', null)
  await add(3, 'Kochen', 'COLL0003', page('Die Suppe kocht eine Stunde auf dem Herd.'))
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

const open = (env: Record<string, string> = {}) =>
  launchAt(sandbox, 'methoden/design.typ', {
    env: {
      EZETTA_ZOTERO_PORT: String(server.port),
      EZETTA_ZOTERO_LOOK_MS: '200',
      EZETTA_IGNORE_BATTERY: '1',
      ...env,
    },
  })
async function settings(page: Page) {
  await page.keyboard.press(`${MOD}+,`)
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
  await dialog.getByRole('tab', { name: 'Suche in PDFs' }).click()
  const section = dialog.getByRole('region', { name: 'Durchgelesene Sammlungen' })
  return {
    dialog,
    connect: dialog.getByRole('button', { name: 'Verbinden' }),
    section,
    toggle: dialog.getByRole('switch', { name: 'In meinen PDFs suchen' }),
    state: section.getByRole('status'),
  }
}

test('the PDFs of the chosen collections are read through, and kept until the writer deletes it', async () => {
  test.skip(!existsSync(MODEL), 'needs the model in .dev/passages')
  test.setTimeout(120_000)
  const { app, page } = await open({ EZETTA_MODELS: await modelsFolder(sandbox) })
  try {
    const errors = uncaughtErrors(page)
    const { dialog, connect, section, toggle, state } = await settings(page)
    await toggle.check()
    // The PDFs come from Zotero, which is asked only when the writer says so.
    await expect(section).toHaveCount(0)
    await connect.click()
    await expect(state).toHaveText('Wähle die Sammlungen, die durchgelesen werden sollen.')
    await section.getByRole('checkbox', { name: 'Arbeit' }).check()
    // What is in a chosen collection is chosen with it.
    await expect(section.getByRole('checkbox', { name: 'Stadt' })).toBeChecked()
    await expect(section.getByRole('checkbox', { name: 'Stadt' })).toBeDisabled()
    await expect(state).toHaveText('2 PDFs durchgelesen. 1 Textstelle.', { timeout: 30_000 })
    await section
      .getByText('1 Werk hat keinen lesbaren Text, meist weil es ein Scan ist.')
      .waitFor()
    await section.getByRole('button', { name: 'Zeigen' }).click()
    await expect(section.getByText('Ein Scan', { exact: true })).toBeVisible()
    const folder = join(sandbox.userData, 'zotero', 'passages')
    expect((await readdir(folder)).sort()).toEqual(['FILE0001.passages', 'index.json'])

    // The model ran in a page of its own, which can do nothing but that.
    const engine = await app.evaluate(async ({ webContents }) => {
      const page = webContents.getAllWebContents().find((one) => one.getURL().startsWith('engine:'))
      if (!page) return null
      return (await page.executeJavaScript(`(async () => {
        const reach = (url) => fetch(url).then((r) => r.status, () => 'refused')
        return {
          api: typeof window.api, require: typeof window.require,
          network: await reach('http://localhost:${23119}/'), app: await reach('app://renderer/index.html'),
          outside: await reach('/..%2f..%2fpackage.json'), model: await reach('/model/..%2f..%2fpackage.json'),
        }
      })()`)) as Record<string, unknown>
    })
    expect(engine).toEqual({
      api: 'undefined',
      require: 'undefined',
      network: 'refused',
      app: 'refused',
      outside: 404,
      model: 404,
    })

    // Switched off, what was read stays; it goes when the writer says so.
    await toggle.uncheck()
    await expect(dialog.getByText('Ausgeschaltet. Die Modelle')).toBeVisible()
    expect(await readdir(folder)).toContain('FILE0001.passages')
    await toggle.check()
    await expect(state).toHaveText('2 PDFs durchgelesen. 1 Textstelle.')
    await toggle.uncheck()
    await dialog.getByRole('button', { name: 'Löschen …' }).click()
    const question = page.getByRole('alertdialog')
    await question.getByRole('button', { name: 'Abbrechen' }).click()
    expect(await readdir(folder)).toContain('FILE0001.passages')
    // From here on the folder with the real model must not be the one that is emptied.
    await unlink(join(sandbox.base, 'models', 'passages'))
    await dialog.getByRole('button', { name: 'Löschen …' }).click()
    await question.getByRole('button', { name: 'Löschen' }).click()
    await expect.poll(() => readdir(folder).catch(() => 'gone')).toBe('gone')
    expect(errors).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('a new start goes by what the writer chose, and stays paused', async () => {
  await mkdir(sandbox.userData, { recursive: true })
  const passages = { on: true, collections: ['COLL0001'], paused: true }
  await writeFile(
    join(sandbox.userData, 'settings.json'),
    JSON.stringify({ zotero: true, passages }),
  )
  const models = join(sandbox.base, 'models')
  await mkdir(join(models, 'passages'), { recursive: true })
  await writeFile(join(models, 'passages', 'model.onnx'), '')
  await writeFile(join(models, 'passages', 'tokenizer.json'), '{}')
  const { app, page } = await open({ EZETTA_MODELS: models })
  try {
    const { section, state } = await settings(page)
    await section.getByRole('checkbox', { name: 'Anderes' }).check()
    await expect(state).toHaveText('0 von 3 PDFs durchgelesen. 0 Textstellen. Angehalten.')
    await expect(section.getByRole('button', { name: 'Weitermachen' })).toBeVisible()
  } finally {
    await app.close()
  }
})
