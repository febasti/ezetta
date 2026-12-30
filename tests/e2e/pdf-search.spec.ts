import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

/**
 * The settings' page for the search in the PDFs, and the loading of the models. What is loaded is
 * invented and small, and comes from a server of the test: nothing is asked of the real one.
 */
const FILES = {
  'tokenizer.json': Buffer.from('{}'),
  'model.onnx': Buffer.alloc(3_000_000, 'granite'),
  'model.gguf': Buffer.alloc(5_000_000, 'qwen'),
}
type Name = keyof typeof FILES

let sandbox: Sandbox
let server: Server
let asked: string[]
/** The files the server sends only half of, and then waits. */
let held: Set<string>
let open: ServerResponse[]
let env: Record<string, string>

test.beforeEach(async () => {
  sandbox = await createSandbox({})
  asked = []
  held = new Set()
  open = []
  server = createServer((request, response) => {
    const name = request.url!.slice(1) as Name
    asked.push(`${name} ${request.headers.range ?? ''}`.trim())
    const data = FILES[name]
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0)
    response.writeHead(from > 0 ? 206 : 200)
    if (!held.has(name)) return void response.end(data.subarray(from))
    response.write(data.subarray(from, data.length / 2))
    open.push(response)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const file = (name: Name) => ({
    name,
    url: `${at}/${name}`,
    bytes: FILES[name].length,
    sha256: createHash('sha256').update(FILES[name]).digest('hex'),
  })
  const list = join(sandbox.base, 'models.json')
  await writeFile(
    list,
    JSON.stringify({
      passages: [file('tokenizer.json'), file('model.onnx')],
      questions: [file('model.gguf')],
    }),
  )
  env = {
    EZETTA_MODEL_LIST: list,
    EZETTA_READER: join(sandbox.base, 'llama-server'),
    // Nothing answers there: Zotero is not open.
    EZETTA_ZOTERO_PORT: '9',
  }
})
test.afterEach(async () => {
  server.closeAllConnections()
  server.close()
  await rm(sandbox.base, { recursive: true, force: true })
})

const launch = () => launchAt(sandbox, 'methoden/design.typ', { env })
async function searchPage(page: Page) {
  await page.keyboard.press(`${MOD}+,`)
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
  await dialog.getByRole('tab', { name: 'Suche in PDFs' }).click()
  const row = (name: string) =>
    dialog.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) })
  return {
    dialog,
    toggle: dialog.getByRole('switch', { name: 'In meinen PDFs suchen' }),
    passages: dialog.getByRole('checkbox', { name: 'Passende Stellen' }),
    answers: dialog.getByRole('checkbox', { name: 'Antworten auf Fragen' }),
    granite: row('Passende Stellen'),
    qwen: row('Antworten auf Fragen'),
    button: (name: string | RegExp) => dialog.getByRole('button', { name }),
  }
}
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}

test('the writer chooses what is loaded, and nothing is before', async () => {
  const { app, page } = await launch()
  try {
    const errors = uncaughtErrors(page)
    const { dialog, toggle, passages, answers, button } = await searchPage(page)
    await expect(dialog.getByText('Alles bleibt auf diesem Computer:')).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await shot(page, 'aus')
    await toggle.check()
    await expect(passages).toBeChecked()
    await expect(button('Laden, 3 MB')).toBeEnabled()
    // The program is said only where it is needed.
    await expect(dialog.getByText('llama.cpp')).toHaveCount(0)
    await answers.check()
    await expect(button('Beides laden, 8 MB')).toBeEnabled()
    await shot(page, 'beides')
    // The answers are read from the passages, and never come alone.
    await passages.uncheck()
    await expect(answers).not.toBeChecked()
    await expect(button('Laden')).toBeDisabled()
    await answers.check()
    await expect(passages).toBeChecked()

    await button('So geht es').click()
    const guide = dialog.getByRole('region', { name: 'llama.cpp installieren.' })
    await expect(guide.getByText(/^(brew|winget) install llama\.cpp$/)).toBeVisible()
    await guide.scrollIntoViewIfNeeded()
    await shot(page, 'anleitung')
    await guide.getByRole('button', { name: 'Kopieren' }).click()
    await expect(guide.getByRole('button', { name: 'Kopiert' })).toBeVisible()
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toContain(
      'install llama.cpp',
    )
    await guide.getByRole('button', { name: 'Noch einmal suchen' }).click()
    await expect(guide.getByRole('status')).toHaveText('Noch nicht gefunden.')
    expect(asked).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('the models come one after the other, stop when the writer says so, and go on', async () => {
  held.add('model.onnx')
  const { app, page } = await launch()
  try {
    const errors = uncaughtErrors(page)
    const { dialog, toggle, answers, granite, qwen, button } = await searchPage(page)
    await toggle.check()
    await answers.check()
    await button('Beides laden, 8 MB').click()
    await expect(granite.getByText('2 MB von 3 MB.')).toBeVisible()
    await expect(qwen.getByText('Kommt danach')).toBeVisible()
    await shot(page, 'laden')
    await granite.getByRole('button', { name: 'Anhalten' }).click()
    await expect(granite.getByText('Angehalten bei 2 MB von 3 MB')).toBeVisible()
    await page.keyboard.press('Escape')
    // The writer is told where they are writing, and led back.
    await page.getByRole('button', { name: 'Modelle angehalten: 50 %' }).click()
    held.clear()
    held.add('model.gguf')
    await granite.getByRole('button', { name: 'Weiterladen' }).click()
    await expect(granite.getByText('Geladen')).toBeVisible()
    expect(asked).toEqual([
      'tokenizer.json',
      'model.onnx',
      'model.onnx bytes=1500000-',
      'model.gguf',
    ])
    // What is there can be used while the other still comes.
    await expect(dialog.getByRole('heading', { name: 'So benutzt du es' })).toBeVisible()
    await expect(qwen.getByText(/von 5 MB/)).toBeVisible()
    for (const response of open) response.destroy()
    await expect(qwen.getByText(/Die Verbindung ist abgebrochen/)).toBeVisible()
    await shot(page, 'abgebrochen')
    held.clear()
    await qwen.getByRole('button', { name: 'Weiterladen' }).click()
    await expect(qwen.getByText('llama.cpp fehlt noch')).toBeVisible()
    await shot(page, 'llama-fehlt')

    // Whoever comes back to the window has perhaps installed it meanwhile.
    await writeFile(env['EZETTA_READER']!, '')
    await chmod(env['EZETTA_READER']!, 0o755)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(qwen.getByText('Geladen')).toBeVisible()
    await expect(dialog.getByText('llama.cpp installieren.')).toHaveCount(0)
    await shot(page, 'fertig')
    const folder = join(sandbox.userData, 'models')
    expect(await readdir(join(folder, 'questions'))).toEqual(['model.gguf'])

    await qwen.getByRole('button', { name: 'Löschen' }).click()
    await expect(qwen.getByRole('button', { name: '5 MB laden' })).toBeVisible()
    expect(await readdir(join(folder, 'questions'))).toEqual([])
    await toggle.uncheck()
    await shot(page, 'wieder-aus')
    await button('Löschen …').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click()
    await expect(dialog.getByText('Einmal laden, dann ohne Internet.')).toBeVisible()
    expect(await readdir(join(folder, 'passages'))).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('a loading that is given up leaves nothing, and one that was broken off is found again', async () => {
  held.add('model.onnx')
  const first = await launch()
  try {
    const { toggle, granite, button } = await searchPage(first.page)
    await toggle.check()
    await button('Laden, 3 MB').click()
    await expect(granite.getByText('2 MB von 3 MB.')).toBeVisible()
  } finally {
    await first.app.close()
  }
  const { app, page } = await launch()
  try {
    const { granite, passages } = await searchPage(page)
    await expect(granite.getByText('Angehalten bei 2 MB von 3 MB')).toBeVisible()
    await granite.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(passages).toBeVisible()
    expect(await readdir(join(sandbox.userData, 'models', 'passages'))).toEqual([])
  } finally {
    await app.close()
  }
})

test('the program can be named, and no other is taken for it', async () => {
  const other = join(sandbox.base, 'other')
  await mkdir(other, { recursive: true })
  await writeFile(join(other, 'nano'), '')
  env['EZETTA_TEST_PICK_PROGRAM'] = join(other, 'nano')
  const { app, page } = await launch()
  try {
    const { toggle, answers, button } = await searchPage(page)
    await toggle.check()
    await answers.check()
    await button('So geht es').click()
    await button('Programm selbst wählen …').click()
    await expect(page.getByText('Das ist nicht llama.cpp.')).toBeVisible()
  } finally {
    await app.close()
  }
})
