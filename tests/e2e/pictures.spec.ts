import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import { createSandbox, launchAt, MOD, settingsFile, TYPST, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

let sandbox: Sandbox
let server: ZoteroServer
let pdfs: string[]

const SHEET = 'content/methoden/design.typ'
const TEXT = `= Die Uhr der Stadt

In der Stadt fahren die Wagen nach der Uhr.

Der Wald kennt keine Eile @anders2002[S. 7].
`
const M = {
  chart: 'BILDPLAN',
  words: 'BILDTEXT',
  scan: 'BILDSCAN',
  ink: 'BILDHAND',
  mark: 'MARKWALD',
}

/** A picture as Zotero has it: a rectangle on a page counted from 1. */
const picture = (file: string, count: number, rect: number[], more = {}) =>
  fakeMark(file, count - 1, {
    annotationType: 'image',
    annotationText: '',
    annotationPosition: JSON.stringify({ pageIndex: count - 1, rects: [rect] }),
    ...more,
  })

test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': `@book{muster2001, title = {Die Zeit der Eisenbahn}, author = {Muster, Anna}, year = {2001}}
@book{anders2002, title = {Der Wald}, author = {Anders, Bert}, year = {2002}}
@book{scan1890, title = {Ein altes Buch}, author = {Alt, Carl}, year = {1890}}
`,
    [SHEET]: TEXT,
  })
  server = await zoteroServer()
  const { zotero } = server
  const book = join(sandbox.base, 'zeit.pdf')
  const lines = [
    'Die Wagen der Bahn fahren nach der',
    'Uhr, die in jeder Stadt anders ge-',
    'stellt ist.',
  ]
  await writeFile(
    book,
    // Forty pages, printed as 185 to 224: a chart on one, a passage on another.
    simplePdf(
      Array.from({ length: 40 }, (_, i) => `${i + 185}   Die Zeit`),
      new Map([
        [
          5,
          '0.2 0.4 0.8 rg 100 400 60 180 re f 0.8 0.3 0.2 rg 200 400 60 90 re f 0 0 0 RG 80 400 m 400 400 l S',
        ],
        [
          11,
          `BT /F1 11 Tf 14 TL 100 500 Td ${lines.map((line) => `(${line}) Tj T*`).join(' ')} ET`,
        ],
        // On a page that is turned, and shows only a part of itself.
        [20, '1 0 0 rg 200 300 100 40 re f 0 0 1 rg 200 300 20 10 re f'],
      ]),
      new Map([[20, '/Rotate 90 /CropBox [60 80 500 700]']]),
    ),
  )
  const wood = join(sandbox.base, 'wald.pdf')
  await writeFile(wood, simplePdf(Array.from({ length: 30 }, (_, i) => `${i + 1}   Der Wald`)))
  const scan = join(sandbox.base, 'scan.pdf')
  await writeFile(
    scan,
    simplePdf(
      Array.from({ length: 30 }, () => ''),
      new Map([[11, '0.3 g 100 400 300 8 re f 100 380 280 8 re f 100 360 150 8 re f']]),
    ),
  )
  pdfs = [book, wood, scan]
  const add = (n: number, citationKey: string, title: string, path: string) => {
    zotero.put(`WORK000${n}`, { itemType: 'book', title, citationKey })
    zotero.put(`FILE000${n}`, {
      itemType: 'attachment',
      contentType: 'application/pdf',
      parentItem: `WORK000${n}`,
    })
    zotero.files.set(`FILE000${n}`, path)
  }
  add(1, 'muster2001', 'Die Zeit der Eisenbahn', book)
  add(2, 'anders2002', 'Der Wald', wood)
  add(3, 'scan1890', 'Ein altes Buch', scan)
  zotero.put(
    M.chart,
    picture('FILE0001', 6, [80, 390, 400, 590], { annotationComment: 'Wagen je Tag [1890]' }),
  )
  zotero.put(M.words, picture('FILE0001', 12, [90, 460, 320, 515], { annotationColor: '#5fb236' }))
  zotero.put(M.scan, picture('FILE0003', 12, [90, 350, 410, 415], { annotationColor: '#ff6666' }))
  zotero.put(
    M.ink,
    fakeMark('FILE0002', 6, {
      annotationType: 'ink',
      annotationText: '',
      annotationColor: '#2ea8e5',
      annotationPosition: JSON.stringify({
        pageIndex: 6,
        width: 3,
        paths: [[100, 500, 160, 540, 220, 500, 280, 540]],
      }),
    }),
  )
  zotero.put(M.mark, fakeMark('FILE0002', 8, { annotationText: 'Hier wachsen nur Fichten.' }))
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

/** The app, once all the pictures (`count`) can be cut out. */
async function open(count = 4, env: Record<string, string> = {}) {
  await mkdir(sandbox.userData, { recursive: true })
  await writeFile(join(sandbox.userData, 'settings.json'), JSON.stringify({ zotero: true }))
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '300', ...env },
  })
  await page.locator('.toolbar').getByRole('button', { name: 'Seitenleiste', exact: true }).click()
  // The files are read in the background: a test begins when all pictures can be cut out.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const answer = await window.api.zotero.library({})
        if (!answer.ok) return -1
        const all = answer.value.works.flatMap((work) => work.marks)
        return all.filter((mark) => mark.picture?.id).length
      }),
    )
    .toBe(count)
  return { app, page }
}

const pane = (page: Page) => page.getByRole('complementary', { name: 'Seitenleiste' })
const half = (page: Page, name: 'Zitiert' | 'Bibliothek') => pane(page).getByRole('radio', { name })
/** Chooses what the Bibliothek lists. */
async function filter(page: Page, name: string): Promise<void> {
  await pane(page).getByRole('button', { name: 'Werke auswählen' }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
/** The works of the made-up library are in no collection. */
const book = (page: Page, name: string) => pane(page).locator('.parts .work', { hasText: name })
const row = (page: Page, key: string) => pane(page).locator(`.parts [data-mark="${key}"]`)
const passage = (page: Page, key: string) => row(page, key).locator('.passage')
const act = (page: Page, key: string, name: string) =>
  row(page, key).getByRole('button', { name, exact: true })
const actions = (page: Page, key: string) => row(page, key).locator('.actions button')
const sheet = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const assets = () => readdir(join(sandbox.projectDir, 'assets')).catch(() => [])
const kept = () => readdir(join(sandbox.userData, 'zotero', 'pictures')).catch(() => [])
const chosen = (page: Page) =>
  page.evaluate(() => {
    const input = document.activeElement as HTMLInputElement
    return input.value.slice(input.selectionStart!, input.selectionEnd!)
  })

async function writeAt(page: Page, words: string): Promise<void> {
  await page.locator('.cm-content').getByText(words).click()
  await page.keyboard.press('End')
}
async function finds(page: Page, name: string): Promise<void> {
  await half(page, 'Bibliothek').click()
  await book(page, name).locator('.head').click()
}
/** The color in the middle of a part of a picture, given by its share of the width and the height. */
const colorAt = (page: Page, key: string, x: number, y: number) =>
  row(page, key)
    .locator('img')
    .evaluate(
      async (node, at) => {
        const img = node as HTMLImageElement
        await img.decode()
        const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight)
        const context = canvas.getContext('2d')!
        context.drawImage(img, 0, 0)
        const { data } = context.getImageData(
          Math.floor(img.naturalWidth * at.x),
          Math.floor(img.naturalHeight * at.y),
          1,
          1,
        )
        return [...data.slice(0, 3)]
      },
      { x, y },
    )

test('pictures stand among the marks, cut out of their page, and have a filter', async () => {
  test.skip(!TYPST, 'needs the typst command')
  const { app, page } = await open()
  try {
    await half(page, 'Bibliothek').click()
    await filter(page, 'Mit offenen Markierungen')
    await book(page, 'Muster').locator('.head').click()
    await expect(pane(page)).toContainText('4 offene Markierungen')
    await expect(row(page, M.chart).locator('img')).toBeVisible()
    await expect(row(page, M.chart)).toContainText('Wagen je Tag [1890]')
    // The blue bar of the chart, and the paper beside it: the right part of the page.
    expect(await colorAt(page, M.chart, 50 / 320, 0.5)).toEqual([51, 102, 204])
    expect(await colorAt(page, M.chart, 0.9, 0.3)).toEqual([255, 255, 255])
    // Only what is in sight was made.
    expect((await kept()).map((name) => name.slice(0, 8)).sort()).toEqual([M.chart, M.words].sort())
    // Its flag has a window; that of a passage has none.
    await expect(book(page, 'Muster').locator('.window')).toHaveCount(2)
    await expect(book(page, 'Anders').locator('.flag')).toHaveCount(2)
    await expect(book(page, 'Anders').locator('.window')).toHaveCount(1)

    await filter(page, 'Mit Bildern')
    await expect(pane(page)).toContainText('4 Bilder')
    await book(page, 'Anders').locator('.head').click()
    await expect(row(page, M.ink).locator('img')).toBeVisible()
    await expect(row(page, M.mark)).toHaveCount(0)
    // The line drawn by hand is in it: Zotero has it, not the PDF.
    expect(await colorAt(page, M.ink, 65.5 / 191, 5.5 / 51)).toEqual([46, 168, 229])
    await expect
      .poll(async () => (await settingsFile(sandbox)).view)
      .toMatchObject({ 'ui.libraryFilter': 'pictures' })

    // What is cited has them too.
    await half(page, 'Zitiert').click()
    await pane(page).locator('.work', { hasText: 'Anders' }).locator('.head').click()
    // The page of the drawing is cited: it is used.
    await pane(page).getByRole('button', { name: '1 von 2 Markierungen offen' }).click()
    await expect(pane(page).locator(`[data-mark="${M.ink}"] img`)).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a picture is upright and in its place on a page that is turned and shows only a part of itself', async () => {
  test.skip(!TYPST, 'needs the typst command')
  server.zotero.put('BILDQUER', picture('FILE0001', 21, [200, 300, 300, 340]))
  const { app, page } = await open(5)
  try {
    await finds(page, 'Muster')
    await expect(row(page, 'BILDQUER').locator('img')).toBeVisible()
    // Turned to the right: what was at the left foot is at the left head, and it is higher than wide.
    const size = await row(page, 'BILDQUER')
      .locator('img')
      .evaluate(
        (node) =>
          (node as HTMLImageElement).naturalHeight / (node as HTMLImageElement).naturalWidth,
      )
    expect(size).toBeCloseTo(2.5, 1)
    expect(await colorAt(page, 'BILDQUER', 0.1, 0.1)).toEqual([0, 0, 255])
    for (const [x, y] of [
      [0.9, 0.1],
      [0.1, 0.9],
      [0.9, 0.9],
    ] as const)
      expect(await colorAt(page, 'BILDQUER', x, y)).toEqual([255, 0, 0])
  } finally {
    await app.close()
  }
})

test('the words under a picture are found and quoted', async () => {
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt fahren')
    await finds(page, 'Muster')
    await pane(page).getByRole('button', { name: 'Werk suchen' }).click()
    await page.keyboard.type('stadt anders gestellt')
    const list = pane(page).locator('.found')
    await expect(list.locator('strong')).toHaveText('Stadt anders gestellt')
    await pane(page).getByRole('button', { name: 'Suche schließen' }).click()

    await passage(page, M.words).click()
    await expect(actions(page, M.words)).toHaveText([
      'Zitat einfügen',
      'Abbildung einfügen',
      'Nur Beleg',
      'In Zotero zeigen',
    ])
    await act(page, M.words, 'Zitat einfügen').click()
    // Cleaned as a highlight is: the word the line divided is whole.
    await expect
      .poll(sheet)
      .toContain(
        '"Die Wagen der Bahn fahren nach der Uhr, die in jeder Stadt anders gestellt ist." @muster2001[S. 196]',
      )
    await expect(row(page, M.words)).toHaveClass(/used/)
  } finally {
    await app.close()
  }
})

test('a picture becomes a figure of the project, with its note as the caption', async () => {
  test.skip(!TYPST, 'needs the typst command')
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt fahren')
    await finds(page, 'Muster')
    await passage(page, M.chart).click()
    await act(page, M.chart, 'Abbildung einfügen').click()
    const caption = page.locator('.cm-figure-caption-input')
    await expect(caption).toBeFocused()
    await expect(caption).toHaveValue('Wagen je Tag \\[1890\\] @muster2001[S. 190]')
    expect(await chosen(page)).toBe('Wagen je Tag \\[1890\\]')
    await expect
      .poll(sheet)
      .toMatch(
        /nach der Uhr\.\n\n#figure\(\n {2}image\("assets\/muster2001-190-BILDPLAN\.png", width: 75%\),\n {2}caption: \[Wagen je Tag \\\[1890\\\] @muster2001\[S\. 190\]\],\n\) <fig-\w+>\n\nDer Wald/,
      )
    // Sharp enough for print: 1500 dots over the figure's 12 cm.
    expect(await assets()).toEqual(['muster2001-190-BILDPLAN.png'])
    const png = await readFile(join(sandbox.projectDir, 'assets/muster2001-190-BILDPLAN.png'))
    expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(1499)
    await expect(page.locator('.cm-figure-image')).toBeVisible()
    await expect(row(page, M.chart)).toHaveClass(/used/)
    // What is typed takes the note's place, and leaves the citation.
    await page.keyboard.type('Neu')
    await expect.poll(sheet).toContain('caption: [Neu @muster2001[S. 190]]')
    await page.locator('.cm-content').click({ position: { x: 60, y: 10 } })
    await page.locator('.cm-content').press(`${MOD}+z`)
    await expect.poll(sheet).toContain('caption: [Wagen je Tag')
    await page.locator('.cm-content').press(`${MOD}+z`)
    await expect.poll(sheet).toBe(TEXT)

    // Without a note the caption is empty, and is written in.
    await writeAt(page, 'In der Stadt fahren')
    await passage(page, M.words).click()
    await act(page, M.words, 'Abbildung einfügen').click()
    await expect(caption).toBeFocused()
    await page.keyboard.type('Aus der Vorrede')
    await expect.poll(sheet).toContain('caption: [Aus der Vorrede @muster2001[S. 196]]')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the words of a scan are typed off, with its picture in sight', async () => {
  test.skip(!TYPST, 'needs the typst command')
  const { app, page } = await open()
  try {
    await writeAt(page, 'In der Stadt fahren')
    await finds(page, 'Alt, C.')
    await filter(page, 'Mit offenen Markierungen')
    await passage(page, M.scan).click()
    await expect(actions(page, M.scan)).toHaveText([
      'Abbildung einfügen',
      'Zitat abtippen',
      'Nur Beleg',
      'In Zotero zeigen',
    ])
    await act(page, M.scan, 'Zitat abtippen').click()
    // Nothing says what is printed on its page.
    await page.keyboard.type('8')
    await page.keyboard.press('Enter')
    await expect.poll(sheet).toContain('nach der Uhr. "" @scan1890[S. 8]\n')
    await page.keyboard.type('Das steht da')
    await expect.poll(sheet).toContain('nach der Uhr. "Das steht da" @scan1890[S. 8]\n')
    await expect(row(page, M.scan)).toHaveClass(/open/)
    await expect(row(page, M.scan).locator('img')).toBeInViewport()
    // It goes on to another: the scan is used now, and leaves the open ones.
    await book(page, 'Muster').locator('.head').click()
    await expect(book(page, 'Alt, C.')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a figure asks for a page that is not known, and stands behind the note or the table', async () => {
  test.skip(!TYPST, 'needs the typst command')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Ein Satz.#footnote[Eine Note.] Weiter.\n\n#table(\n  columns: 2,\n\n  [Eins], [Zwei],\n)\n\nEnde.\n',
  )
  const { app, page } = await open()
  try {
    await finds(page, 'Alt, C.')
    await page.locator('.cm-footnote-marker').first().click()
    await expect(page.locator('.cm-note-host .cm-content')).toBeFocused()
    await passage(page, M.scan).click()
    await act(page, M.scan, 'Abbildung einfügen').click()
    await row(page, M.scan).getByRole('button', { name: 'Ohne Seite einfügen' }).click()
    await expect
      .poll(sheet)
      .toMatch(
        /Weiter\.\n\n#figure\(\n {2}image\("assets\/scan1890-BILDSCAN\.png".*\n {2}caption: \[ @scan1890\],\n\) <[\w-]+>\n\n#table/,
      )
    await expect(page.locator('.cm-figure-caption-input')).toBeFocused()

    await page.locator('.cm-table-block td, .cm-table-block th').first().click()
    await passage(page, M.scan).click({ trial: true })
    await act(page, M.scan, 'Abbildung einfügen').click()
    await row(page, M.scan).getByRole('button', { name: 'Ohne Seite einfügen' }).click()
    await expect.poll(sheet).toMatch(/\[Zwei\],\n\)\n\n#figure\([^]*BILDSCAN\.png[^]*\n\nEnde\.\n$/)
    // The same picture is one file, however often it stands in the text.
    const names = await readdir(join(sandbox.projectDir, 'assets'))
    expect(names.filter((name) => name.includes('BILDSCAN'))).toEqual(['scan1890-BILDSCAN.png'])
  } finally {
    await app.close()
  }
})

test('without its PDF a picture says so; what was made is there while Zotero is closed', async () => {
  test.skip(!TYPST, 'needs the typst command')
  const first = await open()
  await finds(first.page, 'Muster')
  await expect(row(first.page, M.chart).locator('img')).toBeVisible()
  await first.app.close()
  await server.close()
  const { app, page } = await open()
  try {
    await finds(page, 'Muster')
    await expect(row(page, M.chart).locator('img')).toBeVisible()
    await book(page, 'Alt, C.').locator('.head').click()
    await expect(row(page, M.scan)).toContainText('sobald Zotero geöffnet ist')
    await passage(page, M.scan).click()
    await act(page, M.scan, 'Abbildung einfügen').click()
    await row(page, M.scan).getByRole('button', { name: 'Ohne Seite einfügen' }).click()
    await expect(page.getByText('Das Bild ließ sich nicht aus der PDF holen.')).toBeVisible()
    expect(await sheet()).toBe(TEXT)
    // Zotero is back, and so is the picture.
    await server.open()
    await expect(row(page, M.scan).locator('img')).toBeVisible()
  } finally {
    await app.close()
  }
})

/** The files in the folder of the PDFs. */
const filesBeside = async (): Promise<string[]> =>
  (await readdir(sandbox.base, { withFileTypes: true }))
    .flatMap((entry) => (entry.isFile() ? entry.name : []))
    .sort()

test('nothing is ever written to Zotero or to its files, whatever is done with the marks', async () => {
  test.skip(!TYPST, 'needs the typst command')
  const before = await Promise.all(
    pdfs.map(async (path) => ({ bytes: await readFile(path), at: (await stat(path)).mtimeMs })),
  )
  const beside = await filesBeside()
  const shown = join(sandbox.userData, 'shown.txt')
  const { app, page } = await open(4, { EZETTA_TEST_SHOW: shown })
  try {
    // The view of what is cited: its marks, one put in.
    await writeAt(page, 'In der Stadt fahren')
    await pane(page).locator('.work', { hasText: 'Anders' }).locator('.head').click()
    await pane(page).getByRole('button', { name: '1 von 2 Markierungen offen' }).click()
    const cited = pane(page).locator(`[data-mark="${M.mark}"]`)
    await cited.locator('.passage').click()
    for (const name of ['Zitat einfügen', 'Nur Beleg', 'In Zotero zeigen'])
      await cited.getByRole('button', { name, exact: true }).click()

    // The finds: every way to put in a picture, with a page that is asked for and one that is given.
    await finds(page, 'Muster')
    await filter(page, 'Alle Werke')
    await passage(page, M.words).click()
    for (const name of ['Zitat einfügen', 'Nur Beleg', 'Abbildung einfügen', 'In Zotero zeigen'])
      await act(page, M.words, name).click()
    await expect.poll(sheet).toContain('BILDTEXT.png')
    await book(page, 'Alt, C.').locator('.head').click()
    await writeAt(page, 'In der Stadt fahren')
    await passage(page, M.scan).click()
    await act(page, M.scan, 'Nur Beleg').click()
    await row(page, M.scan).getByRole('button', { name: 'Ohne Seite einfügen' }).click()
    await act(page, M.scan, 'Zitat abtippen').click()
    await page.keyboard.type('8')
    await page.keyboard.press('Enter')
    await expect.poll(sheet).toContain('"" @scan1890[S. 8]')
    await act(page, M.scan, 'Abbildung einfügen').click()
    await expect.poll(sheet).toContain('BILDSCAN.png')
    await pane(page).getByRole('button', { name: 'Werk suchen' }).click()
    await page.keyboard.type('Fichten')
    await expect(pane(page).locator('.found')).toContainText('Fichten')

    // The settings: off, which deletes the app's own pictures, and on again.
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+,`)
    const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
    await dialog.getByRole('tab', { name: 'Bibliografie' }).click()
    const part = dialog.getByRole('region', { name: 'Markierungen aus Zotero zeigen' })
    const on = part.getByRole('switch')
    expect((await kept()).length).toBeGreaterThan(0)
    await on.click()
    await expect.poll(kept).toEqual([])
    await on.click()
    await expect(part.getByRole('status')).toContainText('5 Markierungen in 3 Werken')
  } finally {
    await app.close()
  }
  // Every request there was is a question (`others` holds all that were not).
  expect(server.zotero.asked.length).toBeGreaterThan(5)
  expect(server.zotero.asked.some((path) => path.startsWith('/collections'))).toBe(true)
  expect(server.others).toEqual([])
  const after = await Promise.all(
    pdfs.map(async (path) => ({ bytes: await readFile(path), at: (await stat(path)).mtimeMs })),
  )
  expect(after).toEqual(before)
  expect(await filesBeside()).toEqual(beside)
  expect((await readFile(shown, 'utf8')).trim().split('\n')).toEqual([
    `open zotero://open-pdf/library/items/FILE0002?annotation=${M.mark}`,
    `open zotero://open-pdf/library/items/FILE0001?annotation=${M.words}`,
  ])
})
