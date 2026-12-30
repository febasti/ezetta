import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createSandbox,
  launchAt,
  modelsFolder,
  MOD,
  openSheet,
  quietFor,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** The passages are found with the real model for them; the one that reads them has a stand-in. */
const MODEL = resolve('.dev', 'passages', 'model.onnx')
test.skip(!existsSync(MODEL), 'needs the model in .dev/passages')
// The stand-in is a script that is started as a program.
test.skip(process.platform === 'win32', 'the stand-in for the model is a script')

let sandbox: Sandbox
let server: ZoteroServer

const SHEET = 'content/methoden/design.typ'
const OPENED = 'Der Bahnhof der Stadt wurde im Jahr 1857 eroeffnet.'
const LATER = 'Der Bahnhof der Stadt wurde erst 1861 eroeffnet.'
const CLOCK = 'Die Uhr am Bahnhof der Stadt kam 1870 dazu.'
const RAILS = `Die Bahn kam frueh in diese Gegend.\n${OPENED}\nZur Feier spielte eine Kapelle auf dem Platz.`
const TOWN = `In der Fabrik schlug die Glocke zum Beginn.\n${LATER}\nDie Arbeiter kamen seitdem mit dem Zug.`
const TIME = `Zeit wurde nun ueberall gemessen.\n${CLOCK}\nWer zu spaet kam, sah es an ihr.`

const drawn = (text: string): string =>
  `BT /F1 10 Tf 60 700 Td ${Array.from({ length: 8 }, () => text)
    .join('\n')
    .split('\n')
    .map((line) => `(${line}) Tj 0 -14 Td`)
    .join(' ')} ET`

/** Answers in the form the program does: what it says depends on the question alone. */
const STANDIN = `#!${process.execPath}
const { createServer } = require('node:http')
const socket = process.argv[process.argv.indexOf('--host') + 1]
if (!socket.endsWith('.sock')) process.exit(1) // As the program does.
const { existsSync } = require('node:fs')
const said = { opened: ${JSON.stringify(OPENED)}, later: ${JSON.stringify(LATER)}, clock: ${JSON.stringify(CLOCK)} }
const find = (satz, antwort) => ({ stelle: 1, satz, antwort })
createServer((request, response) => {
  let body = ''
  request.on('data', (part) => (body += part))
  request.on('end', () => {
    if (request.method === 'GET') return response.end('{}')
    const { messages, response_format } = JSON.parse(body)
    const { properties } = response_format.json_schema.schema
    const user = messages[1].content
    const question = user.slice(user.lastIndexOf('Frage: '))
    let answer
    if (properties.deutsch) answer = { deutsch: user, englisch: 'When was the station of the town opened?' }
    else if (properties.namen) answer = { namen: [] }
    else if (properties.satz) answer = { satz: 'Laut dem Buch gilt fuer den Bahnhof der Stadt: ' + user.slice(user.lastIndexOf('Angabe: ')) }
    else if (properties.urteile) answer = { gefragt: '', urteile: Array.from({ length: properties.urteile.minItems }, (_, i) => ({ nr: i + 1, urteil: 'ja' })) }
    else if (properties.urteil) answer = { thema: '', urteil: user.includes('Angabe: 1870') ? 'nein' : 'ja' }
    else if (question.includes('Kapelle')) answer = { funde: [] }
    else if (question.includes('Buch')) answer = { funde: [find(said.opened, '1857'), find(said.later, '1861')] }
    else answer = { funde: [find(said.opened, '1857'), find(said.clock, '1870'), find('Das steht nirgends 1900.', '1900')] }
    const say = () => response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
    // One of these questions is answered when the test says so.
    const go = () => (body.includes('langsam') && !existsSync(__filename + '.go') ? setTimeout(go, 50) : say())
    setTimeout(go, 150)
  })
}).listen(socket)
`

test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': `@book{bahn2001, title = {Die Zeit der Eisenbahn}, author = {Muster, Anna and Klein, Paul}, year = {2001}}
@book{uhr1999, title = {Uhren}, author = {Koch, Dora}, year = {1999}}
`,
    [SHEET]: '= Bahnhof\n\nDer Bahnhof kam im Jahr\n\nDanach wuchs die Stadt.\n',
    'content/methoden/auswertung.typ': 'Ein anderes Blatt.\n',
  })
  server = await zoteroServer()
  const { zotero } = server
  zotero.putCollection('COLL0001', 'Arbeit')
  const add = async (n: number, data: Record<string, unknown>, name: string, text: string) => {
    const path = join(sandbox.base, `${n}.pdf`)
    // Without numbers on its pages the third has no page to cite.
    const heads = Array.from({ length: 6 }, (_, i) => (n === 3 ? 'Kopf' : `${i + 41}   Kopf`))
    const pages = new Map(heads.map((_, i) => [i, drawn(text)]))
    await writeFile(path, simplePdf(heads, pages))
    const creators = [{ creatorType: 'author', lastName: name, firstName: 'A.' }]
    zotero.put(`WORK000${n}`, { itemType: 'book', creators, collections: ['COLL0001'], ...data })
    zotero.put(`FILE000${n}`, {
      itemType: 'attachment',
      contentType: 'application/pdf',
      parentItem: `WORK000${n}`,
    })
    zotero.files.set(`FILE000${n}`, path)
  }
  await add(1, { title: 'Die Zeit der Eisenbahn', citationKey: 'bahn2001' }, 'Muster', RAILS)
  await add(2, { title: 'Uhren', citationKey: 'uhr1999' }, 'Koch', TIME)
  // Not in the project's literature.
  await add(3, { title: 'Die Fabrik', date: '1985' }, 'Fremd', TOWN)
  await mkdir(sandbox.userData, { recursive: true })
  const passages = { on: true, collections: ['COLL0001'], paused: false }
  await writeFile(
    join(sandbox.userData, 'settings.json'),
    JSON.stringify({ zotero: true, passages, questions: true }),
  )
  const program = join(sandbox.base, 'reader.cjs')
  await writeFile(program, STANDIN)
  await chmod(program, 0o755)
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

async function open(model = true) {
  const program = join(sandbox.base, 'reader.cjs')
  const models = join(sandbox.base, 'models')
  if (!existsSync(models)) await modelsFolder(sandbox)
  await mkdir(join(models, 'questions'), { recursive: true })
  if (model) await writeFile(join(models, 'questions', 'model.gguf'), '')
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: {
      EZETTA_ZOTERO_PORT: String(server.port),
      EZETTA_ZOTERO_LOOK_MS: '200',
      EZETTA_IGNORE_BATTERY: '1',
      EZETTA_READER: program,
      EZETTA_MODELS: models,
    },
  })
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const answer = await window.api.passages.status({})
          return answer.ok && `${answer.value.files.done} ${answer.value.state}`
        }),
      { timeout: 60_000 },
    )
    .toBe('3 done')
  return { app, page, errors: uncaughtErrors(page) }
}
const sheet = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}
/** The caret behind the first paragraph. */
async function atText(page: Page): Promise<void> {
  await page.locator('.cm-line', { hasText: 'Der Bahnhof kam' }).click()
  await page.keyboard.press('End')
}

test('a question typed in the text is answered while the writing goes on', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await open()
  try {
    await atText(page)
    await page.keyboard.type(' ??wann wurde der Bahnhof der Stadt eröffnet?? und blieb.')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveText('wann wurde der Bahnhof der Stadt eröffnet')
    await expect(pill).toHaveAttribute('data-sign', 'found', { timeout: 20_000 })
    await expect
      .poll(sheet)
      .toContain('im Jahr /*#ask: wann wurde der Bahnhof der Stadt eröffnet*/ und blieb.')
    await shot(page, 'pill')

    await pill.click()
    const card = page.getByRole('dialog', { name: 'Frage an die Literatur' })
    await expect(card.getByLabel('Antwort', { exact: true })).toHaveValue('1857')
    await expect(card).toContainText('Muster und Klein 2001')
    await expect(card).toContainText(OPENED)
    // What stands in no source is not shown, what may be about something else only when asked for.
    await expect(card).not.toContainText('1900')
    await expect(card).not.toContainText('1870')
    // The passages are folded under a certain answer, and say which of them it is from.
    const fold = card.getByRole('button', { name: 'Nächste Stellen (' })
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await fold.click()
    const near = card.getByRole('group', { name: 'Nächste Stellen' })
    await near.getByRole('button', { name: '5 weitere' }).click()
    await expect(near.locator('.cm-ask-passage')).toHaveCount(8)
    await expect(near.getByText('In der Antwort').first()).toBeVisible()
    await shot(page, 'unfolded')
    await fold.click()
    await expect(near).toHaveCount(0)
    await card.getByRole('button', { name: 'Unsicher (1)' }).click()
    await expect(card).toContainText(CLOCK)
    await shot(page, 'card')

    await card.getByRole('button', { name: 'Einsetzen', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect.poll(sheet).toMatch(/im Jahr 1857 @bahn2001\[S\. 4\d\] und blieb\./)
    // One step back is the question again, with its answer.
    await page.keyboard.press(`${MOD}+z`)
    await expect(pill).toHaveAttribute('data-sign', 'found')
    expect(errors).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('sources that differ are for the writer to decide, and nothing found is said', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await open()
  try {
    await atText(page)
    await page.keyboard.type(' ??welches Jahr nennt das Buch für den Bahnhof der Stadt??')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveAttribute('data-sign', 'several', { timeout: 20_000 })
    await pill.click()
    const card = page.getByRole('dialog', { name: 'Frage an die Literatur' })
    await expect(card).toContainText('Deine Quellen nennen Verschiedenes.')
    await expect(card.getByRole('button', { name: 'Einsetzen', exact: true })).toHaveCount(0)
    await shot(page, 'several')
    // The work the project's literature does not have is put in without a citation.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const factory = card.getByRole('button', { name: /^1861/ }).first()
    await expect(factory).toContainText('PDF-S.')
    await expect(factory).toBeFocused()
    await factory.press('Enter')
    await expect(card.getByLabel('Antwort', { exact: true })).toHaveValue('1861')
    await shot(page, 'chosen')
    await factory.press('Enter')
    await expect.poll(sheet).toContain('im Jahr 1861\n')
    await expect(page.getByText('Ohne Beleg eingesetzt')).toBeVisible()

    // From the slash menu, written in its card.
    await page.locator('.cm-line', { hasText: 'Danach wuchs' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/frage')
    await page.getByRole('option', { name: 'Frage an die Literatur' }).click()
    const field = card.getByLabel('Frage', { exact: true })
    await expect(field).toBeFocused()
    await field.fill('welche Kapelle spielte am Bahnhof')
    await field.press('Enter')
    await expect(card).toContainText('In deiner Literatur wurde keine Antwort gefunden.', {
      timeout: 20_000,
    })
    await expect(card).toContainText('Gesucht in 3 Werken.')
    // What is nearest can be read, and cited without an answer.
    const near = card.getByRole('group', { name: 'Nächste Stellen' })
    await expect(near.locator('.cm-ask-passage')).toHaveCount(3)
    await shot(page, 'none')
    await near
      .getByRole('button', { name: /^Muster und Klein/ })
      .first()
      .click()
    await expect(card.getByRole('button', { name: 'Einsetzen', exact: true })).toHaveCount(0)
    await shot(page, 'near')
    await near.getByRole('button', { name: 'Beleg einsetzen' }).click()
    await expect.poll(sheet).toMatch(/Stadt\.\n\n@bahn2001\[S\. 4\d\]/)
    await page.keyboard.press(`${MOD}+z`)
    await page.locator('.cm-question').last().click()
    await expect(card).toContainText('In deiner Literatur wurde keine Antwort gefunden.')
    await card.getByRole('button', { name: '„Beleg fehlt“ daraus machen' }).click()
    await expect.poll(sheet).toContain('Stadt.\n\n/*#cite-needed*/')

    // One without words is taken out again when it is left.
    await page.keyboard.press('Enter')
    await page.keyboard.type('/frage')
    await page.getByRole('option', { name: 'Frage an die Literatur' }).click()
    await expect(field).toBeFocused()
    await field.press('Escape')
    await expect(card).toHaveCount(0)
    await expect.poll(sheet).not.toContain('#ask')
    await page.keyboard.type('Weiter.')
    await expect.poll(sheet).toContain('Weiter.')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('the nearest passages are there before the answer, and stay while they are read', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await open()
  try {
    await atText(page)
    await page.keyboard.type(' ??wann wurde der Bahnhof der Stadt langsam eröffnet??')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveAttribute('data-sign', 'busy')
    await pill.click()
    const card = page.getByRole('dialog', { name: 'Frage an die Literatur' })
    const near = card.getByRole('group', { name: 'Nächste Stellen' })
    await expect(card).toContainText('Eine Antwort wird gesucht.')
    const rows = near.locator('.cm-ask-passage')
    await expect(rows).toHaveCount(3, { timeout: 20_000 })
    await shot(page, 'reading')
    // Pressed, a passage is shown whole; its text can be copied.
    await rows.nth(1).getByRole('button').click()
    await expect(rows.nth(1).getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
    await expect(rows.nth(1).getByRole('button').first()).toBeFocused()
    await quietFor(page, 400)
    const top = async () => Math.round((await rows.nth(1).boundingBox())!.y)
    const before = await top()
    await shot(page, 'opened')
    await writeFile(join(sandbox.base, 'reader.cjs.go'), '')
    await expect(card.getByLabel('Antwort', { exact: true })).toHaveValue('1857', {
      timeout: 20_000,
    })
    await quietFor(page, 400)
    await shot(page, 'came')
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1)
    await expect(rows.nth(1).getByRole('button').first()).toBeFocused()
    // The works wait behind a button.
    await expect(card.getByRole('group', { name: /Werk/ })).toHaveCount(0)
    await card.getByRole('button', { name: /^\d Werke?$/ }).click()
    await expect(card.getByRole('group', { name: /Werk/ })).toBeVisible()
    // Opened anew, the passages are folded.
    await page.keyboard.press('Escape')
    await pill.click()
    await expect(card.getByRole('button', { name: 'Nächste Stellen (' })).toBeVisible()
    await expect(near).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('without the model the nearest passages are shown alone', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await open(false)
  try {
    await atText(page)
    await page.keyboard.type(' ??wann wurde der Bahnhof der Stadt eröffnet??')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveAttribute('data-sign', 'near', { timeout: 20_000 })
    await pill.click()
    const card = page.getByRole('dialog', { name: 'Frage an die Literatur' })
    const near = card.getByRole('group', { name: 'Nächste Stellen' })
    await expect(near).toContainText('1861')
    await expect(card).not.toContainText('gesucht')
    await shot(page, 'no-model')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(near.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('a press on another question opens that one', async () => {
  test.setTimeout(120_000)
  const { app, page, errors } = await open()
  try {
    await atText(page)
    await page.keyboard.type(' ??wann wurde der Bahnhof der Stadt eröffnet?? und ??wann kam er??')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveCount(2)
    await expect(pill.nth(1)).toHaveAttribute('data-sign', 'found', { timeout: 30_000 })
    const card = page.getByRole('dialog', { name: 'Frage an die Literatur' })
    const field = card.getByLabel('Frage', { exact: true })
    await pill.nth(0).click()
    await expect(field).toHaveValue('wann wurde der Bahnhof der Stadt eröffnet')
    await pill.nth(1).click()
    await expect(field).toHaveValue('wann kam er')
    await expect(pill.nth(1)).toHaveClass(/open/)
    // It stays open, and neither question has the words of the other.
    await quietFor(page, 400)
    await expect(field).toHaveValue('wann kam er')
    // What was changed in one is kept when the other is opened.
    await field.fill('wann kam die Uhr')
    await pill.nth(0).click()
    await expect(field).toHaveValue('wann wurde der Bahnhof der Stadt eröffnet')
    await expect
      .poll(sheet)
      .toContain(
        '/*#ask: wann wurde der Bahnhof der Stadt eröffnet*/ und /*#ask: wann kam die Uhr*/',
      )
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('typing can be taken back, and answers are there again after a restart', async () => {
  test.setTimeout(150_000)
  let { app, page, errors } = await open()
  try {
    await atText(page)
    await page.keyboard.type(' ??wann kam der Bahnhof der Stadt??')
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveCount(1)
    await page.keyboard.press(`${MOD}+z`)
    await expect(pill).toHaveCount(0)
    await expect.poll(sheet).toContain('Jahr ??wann kam der Bahnhof der Stadt??')
    await page.keyboard.press(`${MOD}+Shift+z`)
    // A third question mark belongs to the question.
    await page.keyboard.press(`${MOD}+z`)
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('???')
    await expect(pill).toHaveText('wann kam der Bahnhof der Stadt?')
    await expect(pill).toHaveAttribute('data-sign', 'found', { timeout: 20_000 })
    // The view beside and the group show it too.
    await page.keyboard.press(`${MOD}+4`)
    await expect(pill).toHaveCount(2)
    await expect(pill.nth(1)).toHaveAttribute('data-sign', 'found')
    await expect(pill.nth(0)).toHaveAttribute('data-sign', 'found')
    await page.keyboard.press(`${MOD}+4`)
    await expect.poll(sheet).toContain('#ask')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
  // The program would say nothing now: what is shown was kept.
  await writeFile(join(sandbox.base, 'reader.cjs'), 'not a program')
  ;({ app, page, errors } = await open())
  try {
    const pill = page.locator('.cm-question')
    await expect(pill).toHaveAttribute('data-sign', 'found', { timeout: 20_000 })
    await openSheet(page, 'methoden/auswertung.typ')
    await expect(pill).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
