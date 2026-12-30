import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { createSandbox, launchAt, modelsFolder, MOD, openSheet, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** The model is not in the repository, and a runner of the CI service has none. */
const MODEL = resolve('.dev', 'passages', 'model.onnx')
test.skip(!existsSync(MODEL), 'needs the model in .dev/passages')

let sandbox: Sandbox
let server: ZoteroServer

const SHEET = 'content/methoden/design.typ'
const CLOCKS =
  'Mit der Eisenbahn kam die gemeinsame Zeit, denn jede Uhr der Stadt musste nun gleich gehen.'
const SOUP =
  'Eine gute Suppe braucht viel Geduld.\nDie Zwiebeln werden langsam in Butter braun.\nDann kommen Wasser, Lorbeer und Salz dazu.'
const RAILS =
  'Der Fahrplan verlangte eine einheitliche Uhrzeit.\nVorher hatte jede Stadt ihre eigene Zeit nach der Sonne.\nDie Bahn stellte alle Uhren im Land gleich.\nPuenktlich zu sein wurde eine Tugend der Reisenden.'
const WOOD =
  'Unter den Buchen waechst im Sommer fast nichts.\nDas Licht reicht nicht bis zum Boden des Waldes.\nIm Herbst faellt das Laub und naehrt die Pilze.\nDer Foerster zaehlt die Staemme im Winter.'
const TOWN =
  'In der Fabrik schlug die Glocke zum Beginn der Schicht.\nWer zu spaet kam, verlor einen Teil des Lohns.\nSo lernten die Arbeiter nach der Uhr zu leben.\nDie Zeit wurde zu etwas, das man sparen kann.'

/** A full page of a text: with fewer words the PDF is taken for a scan. */
const drawn = (text: string): string =>
  `BT /F1 10 Tf 60 700 Td ${Array.from({ length: 7 }, () => text)
    .join('\n')
    .split('\n')
    .map((line) => `(${line}) Tj 0 -14 Td`)
    .join(' ')} ET`

test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': `@book{bahn2001, title = {Die Zeit der Eisenbahn}, author = {Muster, Anna and Klein, Paul}, year = {2001}}
@book{wald2002, title = {Der Wald}, author = {Anders, Bert}, year = {2002}}
@book{suppe1999, title = {Suppen}, author = {Koch, Dora}, year = {1999}}
`,
    [SHEET]: `= Uhren\n\n${CLOCKS} Das Reisen änderte sich damit, und mit ihm das Leben derer, die zu Hause blieben und warteten.\n\nIm Wald wächst wenig unter den Buchen @wald2002.\n`,
    'content/methoden/auswertung.typ': 'Ein anderes Blatt.\n',
  })
  server = await zoteroServer()
  const { zotero } = server
  zotero.putCollection('COLL0001', 'Arbeit')
  const pdf = { itemType: 'attachment', contentType: 'application/pdf' }
  const add = async (
    n: number,
    data: Record<string, unknown>,
    name: string,
    text: string,
    numbered = true,
  ) => {
    const path = join(sandbox.base, `${n}.pdf`)
    const heads = Array.from({ length: 12 }, (_, i) => (numbered ? `${i + 41}   Kopf` : 'Kopf'))
    // Each page is a passage of its own: what fits stands on the third.
    const pages = new Map(heads.map((_, i) => [i, drawn(i === 2 ? text : SOUP)]))
    await writeFile(path, simplePdf(heads, pages))
    const creators = [{ creatorType: 'author', lastName: name, firstName: 'A.' }]
    zotero.put(`WORK000${n}`, { itemType: 'book', creators, collections: ['COLL0001'], ...data })
    zotero.put(`FILE000${n}`, { ...pdf, parentItem: `WORK000${n}` })
    zotero.files.set(`FILE000${n}`, path)
  }
  await add(1, { title: 'Die Zeit der Eisenbahn', citationKey: 'bahn2001' }, 'Muster', RAILS)
  await add(2, { title: 'Der Wald', citationKey: 'wald2002' }, 'Anders', WOOD)
  await add(3, { title: 'Suppen', citationKey: 'suppe1999' }, 'Koch', SOUP)
  // Not in the project's literature, and with no number on its pages.
  await add(4, { title: 'Die Fabrik', date: '1985' }, 'Fremd', TOWN, false)
  zotero.put(
    'MARK0001',
    fakeMark('FILE0001', 2, { annotationText: 'Die Bahn stellte alle Uhren im Land gleich.' }),
  )
  await mkdir(sandbox.userData, { recursive: true })
  const passages = { on: true, collections: ['COLL0001'], paused: false }
  await writeFile(
    join(sandbox.userData, 'settings.json'),
    JSON.stringify({ zotero: true, passages }),
  )
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

async function open() {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: {
      EZETTA_ZOTERO_PORT: String(server.port),
      EZETTA_ZOTERO_LOOK_MS: '200',
      EZETTA_IGNORE_BATTERY: '1',
      EZETTA_MODELS: await modelsFolder(sandbox),
    },
  })
  await page.locator('.toolbar').getByRole('button', { name: 'Seitenleiste', exact: true }).click()
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const answer = await window.api.passages.status({})
          return answer.ok && `${answer.value.files.done} ${answer.value.state}`
        }),
      { timeout: 60_000 },
    )
    .toBe('4 done')
  const pane = page.getByRole('tabpanel', { name: 'Was passt hierzu?' })
  return { app, page, pane, errors: uncaughtErrors(page) }
}
const ask = (page: Page) => page.getByRole('button', { name: 'Was passt hierzu?' }).click()
const sheet = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')

test('the works that fit a paragraph are listed, and a place is put to use', async () => {
  test.setTimeout(120_000)
  const { app, page, pane, errors } = await open()
  try {
    await page.locator('.cm-line', { hasText: 'Mit der Eisenbahn' }).click()
    await ask(page)
    const works = pane.getByRole('list', { name: 'Passende Werke' }).locator('> li')
    const bahn = works.first()
    await expect(bahn).toContainText('Muster und Klein', { timeout: 10_000 })
    await expect(bahn).toContainText('Noch nicht zitiert')
    await expect(bahn).toContainText('Von dir markiert')
    await expect(bahn).toContainText('S. 43')
    await expect(pane.getByText('4 Werke, 3 noch nicht zitiert')).toBeVisible()
    await expect(pane.getByText('Gesucht in 4 Werken.')).toBeVisible()
    await expect(works.filter({ hasText: 'Anders' })).toContainText('Zitiert in diesem Blatt')
    const factory = works.filter({ hasText: 'Fremd' })
    await expect(factory).toContainText('Nicht in der Bibliografie')
    await expect(factory).toContainText('PDF-S. 3')
    // The line stands beside the paragraph, and only there.
    await expect(page.locator('.cm-asked')).toHaveCount(1)
    await expect(page.locator('.cm-asked')).toContainText('Mit der Eisenbahn')

    // It goes where the writer is writing, which is still the paragraph.
    await bahn.getByRole('button', { name: 'Muster und Klein' }).click()
    await expect(bahn).toContainText('1 Markierung im Werk')
    await page.keyboard.press(`${MOD}+ArrowDown`)
    await bahn.getByRole('button', { name: 'Zitat einfügen' }).click()
    await expect.poll(sheet).toMatch(/".*Uhr.*" @bahn2001\[S\. 43\]/)
    await expect(bahn).toContainText('Zitiert in diesem Blatt')

    // A comment at the paragraph's end, which one step back takes out.
    await bahn.getByRole('button', { name: 'Merken' }).click()
    await expect.poll(sheet).toMatch(/warteten\. \/\* Muster und Klein 2001, S\. 43: .* \*\/\n/)
    await expect(bahn).toContainText('Gemerkt')
    await expect(pane.getByRole('button', { name: 'Noch einmal suchen' })).toHaveCount(0)
    await page.locator('.cm-content').press(`${MOD}+z`)
    await expect(bahn).not.toContainText('Gemerkt')

    // Words chosen in the passage are what is put in, where the caret was before.
    await bahn.locator('.near').dblclick({ position: { x: 60, y: 28 } })
    await bahn.getByRole('button', { name: 'Auswahl einfügen' }).click()
    await expect.poll(sheet).toMatch(/@bahn2001\[S\. 43\] "\S+" @bahn2001\[S\. 43\]/)

    // What the literature does not have cannot be cited.
    await factory.getByRole('button', { name: /^Fremd/ }).click()
    await expect(factory.getByRole('button', { name: 'Merken' })).toBeVisible()
    await expect(factory.getByRole('button', { name: /einfügen/ })).toHaveCount(0)
    await factory.getByRole('button', { name: 'Passt nicht' }).click()
    await expect(factory).toHaveCount(0)
    await pane.getByRole('button', { name: 'Zurückholen' }).click()
    await expect(factory).toHaveCount(1)

    expect(errors).toEqual([])
    expect(server.others).toEqual([])
  } finally {
    await app.close()
  }
})

test('the list stays with its paragraph, and is made anew only when asked', async () => {
  test.setTimeout(120_000)
  const { app, page, pane, errors } = await open()
  try {
    const paragraph = page.locator('.cm-line', { hasText: 'Mit der Eisenbahn' })
    await paragraph.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Was passt zu diesem Absatz?' }).click()
    const works = pane.getByRole('list', { name: 'Passende Werke' }).locator('> li')
    await expect(works.first()).toContainText('Muster', { timeout: 10_000 })
    const anew = pane.getByRole('button', { name: 'Noch einmal suchen' })
    const again = pane.getByRole('button', { name: 'Für den Absatz suchen, in dem du bist' })
    await page.keyboard.type('Neu. ')
    await expect(anew).toBeVisible()
    await expect(works.first()).toContainText('Muster')

    // In another paragraph, and in another sheet and back.
    await page.locator('.cm-line', { hasText: 'Im Wald' }).click()
    await expect(page.locator('.cm-asked')).toContainText('Mit der Eisenbahn')
    await openSheet(page, 'methoden/auswertung.typ')
    await expect(page.locator('.cm-asked')).toHaveCount(0)
    await pane.getByRole('button', { name: /^Zum Absatz/ }).click()
    await expect(page.locator('.cm-asked')).toContainText('Mit der Eisenbahn')

    // What is cited in the paragraph is listed too, and said to be.
    await page.locator('.cm-line', { hasText: 'Im Wald' }).click()
    await again.click()
    await expect(page.locator('.cm-asked')).toContainText('Im Wald')
    const forest = works.filter({ hasText: 'Der Wald' })
    await expect(forest).toContainText('Zitiert in diesem Blatt', { timeout: 10_000 })
    await expect(works).toHaveCount(4)

    // Escape closes the open work first, then the list, and the line goes with it.
    const head = works.first().locator('.head')
    await head.focus()
    await head.press('Enter')
    await expect(head).toHaveAttribute('aria-expanded', 'true')
    await head.press('Escape')
    await expect(head).toHaveAttribute('aria-expanded', 'false')
    await head.press('Escape')
    await expect(pane).toHaveCount(0)
    await expect(page.locator('.cm-asked')).toHaveCount(0)
    await expect(page.getByRole('tabpanel', { name: 'Bibliografie' })).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('the text the writer chose is what is searched for', async () => {
  test.setTimeout(120_000)
  const { app, page, pane, errors } = await open()
  try {
    const paragraph = page.locator('.cm-line', { hasText: 'Mit der Eisenbahn' })
    await paragraph.click()
    await page.keyboard.press(`${MOD}+ArrowUp`)
    await page.keyboard.press('ArrowDown')
    await expect(paragraph).toBeVisible()
    // The first four words of the paragraph.
    const box = await page.evaluate(() => {
      const line = Array.from(document.querySelectorAll('.cm-line')).find((one) =>
        one.textContent.startsWith('Mit der Eisenbahn'),
      )!
      const range = document.createRange()
      const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!
      range.setStart(text, 0)
      range.setEnd(text, 'Mit der Eisenbahn kam'.length)
      const { left, right, top, height } = range.getBoundingClientRect()
      return { left, right, y: top + height / 2 }
    })
    await page.mouse.move(box.left + 1, box.y)
    await page.mouse.down()
    await page.mouse.move(box.right, box.y, { steps: 4 })
    await page.mouse.up()
    await page.mouse.click(box.left + 30, box.y, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Was passt zu dieser Auswahl?' }).click()
    const works = pane.getByRole('list', { name: 'Passende Werke' }).locator('> li')
    const bahn = works.first()
    await expect(bahn).toContainText('Muster', { timeout: 10_000 })
    await expect(pane.getByRole('button', { name: /^Zur Auswahl/ })).toHaveText(
      'Mit der Eisenbahn kam',
    )
    await expect(page.locator('.cm-asked-words')).toHaveText('Mit der Eisenbahn kam')
    await expect(page.locator('.cm-asked')).toHaveCount(0)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/words.png` })

    // Nothing that was chosen is lost: the quotation stands behind it, the note at the paragraph's end.
    await bahn.locator('.head').click()
    await bahn.getByRole('button', { name: 'Merken' }).click()
    await expect(bahn).toContainText('Gemerkt')
    await expect.poll(sheet).toMatch(/warteten\. \/\* Muster und Klein 2001, S\. 43: .* \*\/\n/)
    await bahn.getByRole('button', { name: 'Zitat einfügen' }).click()
    await expect
      .poll(sheet)
      .toMatch(/Mit der Eisenbahn kam ".*" @bahn2001\[S\. 43\] die gemeinsame/)
    await expect(page.locator('.cm-asked-words')).toHaveText('Mit der Eisenbahn kam')

    // Then all of the sheet, with the quotation in it: its source comes first, and it is said why.
    await page.locator('.cm-content').press(`${MOD}+a`)
    await pane.getByRole('button', { name: 'Für die Auswahl suchen' }).click()
    await expect(bahn).toContainText('Steht dort wörtlich', { timeout: 10_000 })
    await expect(bahn).toContainText('Muster')
    await expect(works).toHaveCount(4)
    expect(await page.locator('.cm-asked').count()).toBeGreaterThan(2)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sheet.png` })
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
