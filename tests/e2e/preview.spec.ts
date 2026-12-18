import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, POINTER, TYPST } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = '= Design\n\nDas Design der Studie ist qualitativ.\n'

// The pages are made by the Typst compiler, so these tests need one installed.
test.skip(!TYPST, 'needs the typst command')

let sandbox: Sandbox
test.beforeEach(async () => {
  // The sandbox's other sheets cite this work: with no bibliography the compiler would stop at it.
  sandbox = await createSandbox({
    [SHEET]: SAMPLE,
    'library.bib':
      '@article{smith2020, author = {Smith, John}, title = {Eine Studie}, year = {2020}}\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

async function open() {
  return launchAt(sandbox, 'methoden/design.typ', { env: { EZETTA_TYPST: TYPST! } })
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export und Vorlagen' })
const pane = (page: Page) => dialog(page).getByRole('region', { name: 'Vorschau' })
const pages = (page: Page) => pane(page).locator('img.page')

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
  await expect(dialog(page)).toBeVisible()
}

test('the pages are shown in the export dialog only, not beside the text', async () => {
  const { app, page } = await open()
  try {
    // The editor has no preview: no button in the toolbar, and Cmd+Alt+P opens nothing.
    await expect(page.locator('.toolbar').getByRole('button', { name: 'Vorschau' })).toHaveCount(0)
    await page.keyboard.press(`${MOD}+Alt+p`)
    await expect(page.locator('img.page')).toHaveCount(0)

    // The export dialog shows the pages, made by the compiler: each a decodable image.
    await openDialog(page)
    await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(() =>
        pages(page)
          .first()
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
      )
      .toBeGreaterThan(500)
    // Closing it leaves no pages behind in the window.
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('img.page')).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('Das Design der Studie')
  } finally {
    await app.close()
  }
})

test('an error in a sheet is shown where the pages would be', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), '= Design\n\nText.\n\n#nicht_vorhanden(1)\n')
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(pane(page).getByRole('alert')).toContainText(
      'Die Vorschau konnte nicht erstellt werden',
      { timeout: 30_000 },
    )
    await expect(pages(page)).toHaveCount(0)
    // Why, and where: the compiler's word with the sheet and the line, which leads there.
    const error = pane(page).locator('.diagnostics li.error').first()
    await expect(error).toContainText('unknown variable')
    await expect(error).toContainText('Zeile 5')
    await error.getByRole('button').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('#nicht_vorhanden(1)')
  } finally {
    await app.close()
  }
})

test('citations do not stop the pages: an unknown work, a flawed bibliography, a chapter', async () => {
  // A Zotero-like file with what would stop a whole document: an entry that is not closed, a key
  // used twice, a date that is words; and a chapter with its book.
  await writeFile(
    join(sandbox.projectDir, 'library.bib'),
    [
      '@article{smith2020, author = {Smith, John}, title = {Eine Studie}, year = {2020}}',
      '@incollection{lee2018, author = {Lee, Ann}, title = {Kapitel}, booktitle = {Handbuch}, editor = {Klein, Peter}, year = {2018}}',
      '@book{old, author = {Roe, Max}, title = {Alt}, year = {circa 1900}}',
      '@book{dup, title = {A}, year = {2001}}',
      '@book{dup, title = {B}, year = {2002}}',
      '@book{broken, title = {Kaputt, year = {2004}',
    ].join('\n'),
  )
  await writeFile(
    join(sandbox.projectDir, SHEET),
    '= Design\n\nWie @smith2020, @lee2018 und @old zeigen, und @fehlt2000.#footnote[Siehe #cite(<weg1999>).]\n',
  )
  const { app, page } = await open()
  try {
    await openDialog(page)
    // The pages come, rather than "Die Vorschau konnte nicht erstellt werden".
    await expect(pages(page).first()).toBeVisible({ timeout: 60_000 })
    await expect(pane(page).getByRole('alert')).toHaveCount(0)
    // The writer's file is left as it was; the citations are made of the works that can be read.
    expect(await readFile(join(sandbox.projectDir, 'library.bib'), 'utf8')).toContain('Kaputt')
    const cited = JSON.parse(
      await readFile(join(sandbox.projectDir, '_build/citations.json'), 'utf8'),
    ) as { works: { entries: { key: string; runs: { t: string }[] }[] } }
    const listed = new Map(
      cited.works.entries.map((entry) => [entry.key, entry.runs.map((run) => run.t).join('')]),
    )
    expect([...listed.keys()].sort()).toEqual(['lee2018', 'old', 'smith2020'])
    // The chapter names its book once, and the year that is words is a year.
    expect(listed.get('lee2018')!.split('Handbuch')).toHaveLength(2)
    expect(listed.get('old')).toContain('1900')
    // The unknown works print as placeholders.
    const sheet = await readFile(
      join(sandbox.projectDir, '_build/content/methoden/design.typ'),
      'utf8',
    )
    expect(sheet).toContain('fehlt2000?')
    expect(sheet).toContain('weg1999?')
  } finally {
    await app.close()
  }
})

test('the pages zoom, and a sidebar shows them small or the headings, which lead to them', async () => {
  // Long enough for several pages, with chapters and sections.
  const paragraph =
    'Ein Absatz, der lang genug ist, um eine Zeile zu füllen und weiter zu laufen. '.repeat(8)
  await writeFile(
    join(sandbox.projectDir, SHEET),
    [
      '= Design',
      '',
      ...Array.from({ length: 4 }, (_, i) => [
        `== Teil ${i + 1}`,
        '',
        ...Array(6).fill(paragraph + '\n'),
      ]).flat(),
    ].join('\n'),
  )
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
    // One page after the other, not as the open book.
    await pane(page).getByRole('button', { name: 'Doppelseiten' }).click()
    const count = await pages(page).count()
    expect(count).toBeGreaterThan(3)
    // Each page has its size before it is loaded: the last one is as tall as the first.
    const height = (n: number) =>
      pages(page)
        .nth(n)
        .evaluate((img: HTMLImageElement) => img.offsetHeight)
    expect(await height(count - 1)).toBe(await height(0))
    const width = () =>
      pages(page)
        .first()
        .evaluate((img: HTMLImageElement) => img.offsetWidth)
    const zoom = pane(page).getByLabel('Zoom', { exact: true })
    await expect(zoom).toHaveValue('width')
    if (process.env['EZETTA_SHOTS'])
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/1-width.png` })

    // The real size: A4 is 794 pixels wide; a step up makes it larger, Cmd 0 brings the page's width back.
    await zoom.selectOption('1')
    await expect.poll(width).toBe(794)
    await pane(page).getByRole('button', { name: 'Vergrößern' }).click()
    await expect.poll(width).toBe(992)
    await expect(zoom).toHaveValue('1.25')
    // A page wider than the desk scrolls across.
    const desk = pane(page).locator('.desk')
    expect(await desk.evaluate((d) => d.scrollWidth > d.clientWidth)).toBe(true)
    if (process.env['EZETTA_SHOTS'])
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/2-zoomed.png` })
    await page.keyboard.press(`${MOD}+-`)
    await expect.poll(width).toBe(794)
    await page.keyboard.press(`${MOD}+0`)
    await expect(zoom).toHaveValue('width')
    await zoom.selectOption('page')
    const whole = await desk.evaluate((d) => {
      const img = d.querySelector('img.page') as HTMLImageElement
      return img.offsetHeight <= d.clientHeight
    })
    expect(whole).toBe(true)
    await zoom.selectOption('width')

    // The sidebar with the pages small: a click on one brings it into view and marks it.
    const sidebar = pane(page).getByRole('complementary', { name: 'Seitenleiste' })
    await expect(sidebar).toHaveCount(0)
    await pane(page).getByRole('button', { name: 'Seitenleiste' }).click()
    await expect(sidebar).toBeVisible()
    const thumbs = sidebar.getByRole('button', { name: /^Seite \d+$/ })
    await expect(thumbs).toHaveCount(count)
    await expect(thumbs.first()).toHaveAttribute('aria-current', 'page')
    await thumbs.nth(2).click()
    await expect(thumbs.nth(2)).toHaveAttribute('aria-current', 'page')
    await expect(pane(page)).toContainText(`Seite 3 von ${count}`)
    if (process.env['EZETTA_SHOTS'])
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/3-thumbs.png` })

    // The headings, numbered as the template prints them; a click goes to the page it is on.
    await sidebar.getByRole('radio', { name: 'Gliederung' }).click()
    const last = sidebar.getByRole('button', { name: /Teil 4/ })
    await expect(last).toBeVisible()
    await last.click()
    await expect(last).toHaveAttribute('aria-current', 'location')
    const onPage = Number(await last.locator('.page-number').textContent())
    await expect(pane(page)).toContainText(`Seite ${onPage} von ${count}`)
    if (process.env['EZETTA_SHOTS'])
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/4-outline.png` })

    // The sidebar is remembered when the dialog opens again.
    await page.keyboard.press('Escape')
    await openDialog(page)
    await expect(sidebar).toBeVisible()
  } finally {
    await app.close()
  }
})

test(
  'a zoomed page scrolls across: a swipe, Shift with the wheel, dragged by hand, the arrow keys',
  POINTER,
  async () => {
    const { app, page } = await open()
    try {
      await openDialog(page)
      await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
      await pane(page).getByLabel('Zoom', { exact: true }).selectOption('2')
      const desk = pane(page).locator('.desk')
      await expect.poll(() => desk.evaluate((d) => d.scrollWidth > d.clientWidth + 100)).toBe(true)
      const left = () => desk.evaluate((d) => d.scrollLeft)
      // The page is wider than the desk, so it can be taken by hand.
      await expect(desk.locator('.sheets')).toHaveCSS('cursor', 'grab')
      const box = (await desk.boundingBox())!
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      await page.mouse.move(middle.x, middle.y)

      // A sideways swipe on the trackpad.
      let before = await left()
      await page.mouse.wheel(120, 0)
      await expect.poll(left).toBeGreaterThan(before)
      // Shift with a wheel that turns only up and down.
      before = await left()
      await page.keyboard.down('Shift')
      await page.mouse.wheel(0, 120)
      await page.keyboard.up('Shift')
      await expect.poll(left).toBeGreaterThan(before)
      // Dragged to the right by hand, the page moves right: the view goes left.
      before = await left()
      await page.mouse.down()
      await page.mouse.move(middle.x + 80, middle.y, { steps: 4 })
      await page.mouse.up()
      expect(await left()).toBe(before - 80)
      // The press gave the desk the focus, so the arrow keys scroll it.
      before = await left()
      await page.keyboard.press('ArrowRight')
      await expect.poll(left).toBeGreaterThan(before)
    } finally {
      await app.close()
    }
  },
)

test('an element of the template says how often it stands in the document, and its arrows lead to each place', async () => {
  // Four sections on several pages, each with a footnote; no table anywhere.
  const paragraph =
    'Ein Absatz, der lang genug ist, um eine Zeile zu füllen und weiter zu laufen. '.repeat(8)
  await writeFile(
    join(sandbox.projectDir, SHEET),
    [
      '= Design',
      '',
      ...Array.from({ length: 4 }, (_, i) => [
        `== Teil ${i + 1}`,
        '',
        `Ein Satz mit einer Fußnote#footnote[Die Note ${i + 1}.] am Anfang.`,
        '',
        ...Array(6).fill(paragraph + '\n'),
      ]).flat(),
    ].join('\n'),
  )
  const { app, page } = await open()
  try {
    await openDialog(page)
    await dialog(page).getByRole('radio', { name: 'Gestaltung' }).click()
    await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
    const nav = dialog(page).getByRole('navigation', { name: 'Elemente' })
    const choose = async (group: string, name: string) => {
      const entry = nav.getByRole('button', { name, exact: true })
      if (!(await entry.isVisible()))
        await nav.getByRole('button', { name: group, exact: true }).click()
      await entry.click()
    }
    const sections = Array.from({ length: 4 }, (_, i) =>
      pane(page)
        .getByRole('complementary', { name: 'Seitenleiste' })
        .getByRole('button', { name: new RegExp(`Teil ${i + 1}`) }),
    )
    await pane(page).getByRole('button', { name: 'Seitenleiste' }).click()
    await pane(page).getByRole('radio', { name: 'Gliederung' }).click()
    const pageOf = async (n: number) =>
      Number(await sections[n]!.locator('.page-number').textContent())

    // The second level of heading stands four times in the document.
    await choose('Überschriften', 'Überschrift 2')
    const stepper = dialog(page).getByRole('group', { name: 'Überschrift 2 im Dokument' })
    const count = stepper.locator('.shown')
    // The pages show the first of them at once.
    await expect(count).toHaveText('1 von 4')
    await expect(count).toHaveAttribute('title', '4 Stellen im Dokument')
    const next = stepper.getByRole('button', { name: 'Nächste Stelle zeigen' })
    const previous = stepper.getByRole('button', { name: 'Vorherige Stelle zeigen' })
    const total = await pages(page).count()

    // The pages show the place and mark it.
    await expect(pane(page)).toContainText(`Seite ${await pageOf(0)} von ${total}`)
    // The mark is a line across the place's page, in the upper part of the view, with a dot on it.
    await expect(pane(page).locator('.here')).toBeVisible()
    const mark = await pane(page)
      .locator('.here')
      .evaluate(
        (el, n) => {
          const desk = el.closest('.desk')!.getBoundingClientRect()
          const sheet = el.closest('.desk')!.querySelectorAll('img.page')[n - 1]!
          const paper = sheet.getBoundingClientRect()
          const box = el.getBoundingClientRect()
          const dot = el.querySelector('.dot')!.getBoundingClientRect()
          return {
            down: (box.top - desk.top) / desk.height,
            across: Math.abs(box.left - paper.left) < 1 && Math.abs(box.width - paper.width) < 1,
            onPage: box.top > paper.top && box.top < paper.bottom,
            dot: (dot.left + dot.width / 2 - paper.left) / paper.width,
          }
        },
        await pageOf(0),
      )
    expect(mark.down).toBeGreaterThan(0)
    expect(mark.down).toBeLessThan(0.75)
    expect(mark.across).toBe(true)
    expect(mark.onPage).toBe(true)
    // The dot is where the heading begins: at the left of the text, not at the paper's edge.
    expect(mark.dot).toBeGreaterThan(0.05)
    expect(mark.dot).toBeLessThan(0.4)
    // The arrows lead on, and stay where they are from step to step.
    const at = (await next.boundingBox())!.x
    await next.click()
    await next.click()
    await expect(count).toHaveText('3 von 4')
    expect((await next.boundingBox())!.x).toBe(at)
    await expect(pane(page)).toContainText(`Seite ${await pageOf(2)} von ${total}`)
    await expect(sections[2]!).toHaveAttribute('aria-current', 'location')
    // Back, and round past the first to the last.
    await previous.click()
    await expect(count).toHaveText('2 von 4')
    await previous.click()
    await previous.click()
    await expect(count).toHaveText('4 von 4')
    await expect(pane(page)).toContainText(`Seite ${await pageOf(3)} von ${total}`)
    // The mark goes by itself.
    await expect(pane(page).locator('.here')).toHaveCount(0)

    // Another element counts for itself (the sandbox's first sheet has a footnote too), and is
    // shown where it first stands.
    await choose('Verweise', 'Fußnote')
    const notes = dialog(page).getByRole('group', { name: 'Fußnote im Dokument' })
    await expect(notes.locator('.shown')).toHaveText('1 von 5')
    await notes.getByRole('button', { name: 'Vorherige Stelle zeigen' }).click()
    await expect(notes.locator('.shown')).toHaveText('5 von 5')

    // An element the document does not have says so, and its arrows lead nowhere.
    await choose('Tabellen', 'Tabelle')
    const tables = dialog(page).getByRole('group', { name: 'Tabelle im Dokument' })
    await expect(tables.locator('.shown')).toHaveText('0')
    await expect(tables.locator('.shown')).toHaveAttribute('title', 'Kommt im Dokument nicht vor')
    await expect(tables.getByRole('button', { name: 'Nächste Stelle zeigen' })).toBeDisabled()
    // What is on every page has no count.
    await choose('Seite', 'Kopfzeile')
    await expect(dialog(page).getByRole('heading', { name: 'Kopfzeile' })).toBeVisible()
    await expect(dialog(page).locator('.places')).toHaveCount(0)
    if (process.env['EZETTA_SHOTS']) {
      await choose('Verweise', 'Fußnote')
      const settled = () => expect(pane(page).locator('.here')).toBeVisible()
      await notes.getByRole('button', { name: 'Nächste Stelle zeigen' }).click()
      await settled()
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/places-footnote.png` })
      await choose('Überschriften', 'Überschrift 2')
      await next.click()
      await settled()
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/places-heading.png` })
      await pane(page).getByLabel('Zoom', { exact: true }).selectOption('1.5')
      await choose('Verweise', 'Fußnote')
      await notes.getByRole('button', { name: 'Nächste Stelle zeigen' }).click()
      await settled()
      await page.screenshot({ path: `${process.env['EZETTA_SHOTS']}/places-zoomed.png` })
    }
  } finally {
    await app.close()
  }
})

test('a document with facing pages is shown as the open book, and the pages can stand one by one', async () => {
  const paragraph =
    'Ein Absatz, der lang genug ist, um eine Zeile zu füllen und weiter zu laufen. '.repeat(8)
  await writeFile(
    join(sandbox.projectDir, SHEET),
    ['= Design', '', ...Array(30).fill(paragraph + '\n')].join('\n'),
  )
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(pages(page).first()).toBeVisible({ timeout: 30_000 })
    const boxes = () =>
      pages(page).evaluateAll((all) =>
        all.map((one) => {
          const { left, top, width } = one.getBoundingClientRect()
          return { left: Math.round(left), top: Math.round(top), width: Math.round(width) }
        }),
      )
    // The first page is a right one, alone; after it two pages lie beside each other.
    const [first, second, third] = await boxes()
    expect(second!.top).toBeGreaterThan(first!.top)
    expect(third!.top).toBe(second!.top)
    expect(first!.left).toBe(third!.left)
    expect(Math.abs(second!.left + second!.width - third!.left)).toBeLessThanOrEqual(1)
    // The bar names both pages that are open.
    await pages(page)
      .nth(1)
      .evaluate((img) => img.scrollIntoView({ block: 'start' }))
    await expect(pane(page)).toContainText(/Seite 2 und 3 von \d+/)

    // One by one: the same page stays in view. The choice is this half's, and is kept.
    const spreads = pane(page).getByRole('button', { name: 'Doppelseiten' })
    await expect(spreads).toHaveAttribute('aria-pressed', 'true')
    await spreads.click()
    await expect(pane(page)).toContainText(/Seite 2 von \d+/)
    const single = await boxes()
    expect(single[2]!.top).toBeGreaterThan(single[1]!.top)
    await page.keyboard.press('Escape')
    await openDialog(page)
    await expect(spreads).toHaveAttribute('aria-pressed', 'false')

    // A document with single pages is never shown as a book.
    await dialog(page)
      .getByRole('radiogroup', { name: 'Seitenanordnung' })
      .getByRole('radio', { name: 'Einzelseiten' })
      .click()
    await expect(spreads).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the dialog opens on the half it was left on, and a built-in template is there to be read', async () => {
  const { app, page } = await open()
  try {
    await openDialog(page)
    await expect(dialog(page).getByRole('button', { name: 'PDF exportieren …' })).toBeVisible()
    await dialog(page).getByRole('radio', { name: 'Gestaltung' }).click()
    await expect(dialog(page).getByRole('heading', { name: 'Fließtext' })).toBeVisible()
    await expect(dialog(page)).toContainText('Mitgeliefert: nur zum Ansehen')
    // Its values stand there as text, as dark as any: none can be changed, and no copy is made.
    const size = dialog(page).getByLabel('Größe', { exact: true })
    await expect(size).toHaveAttribute('data-value', '11pt')
    await expect(size).toBeDisabled()
    const colour = (target: typeof size) =>
      target.evaluate((node) => {
        const style = getComputedStyle(node)
        return `${style.color} ${style.opacity}`
      })
    expect(await colour(size)).toBe(
      await colour(dialog(page).getByRole('heading', { name: 'Fließtext' })),
    )
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await openDialog(page)
    await expect(dialog(page).getByRole('radio', { name: 'Gestaltung' })).toBeChecked()
  } finally {
    await app.close()
  }
})
