import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  MOD,
  TO_END,
  createSandbox,
  launch,
  launchAt,
  makePng,
  pastMenuGuard,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const CELL = (name: string, caption: string, label: string) =>
  `  [#figure(image("assets/${name}"), caption: [${caption}]) <${label}>],\n`
const PAIR = `#grid(\n  columns: 2,\n${CELL('a.png', 'Die Stichprobe', 'fig-a')}${CELL('hoch.png', 'Der Ort', 'fig-b')})\n`
const PARTS = `#figure(caption: [Zwei Ansichten])[#grid(\n  columns: 2,\n${CELL('a.png', 'Von vorn', 'fig-c')}${CELL('a.png', '', 'fig-d')})] <fig-cd>\n`
const SAMPLE = `Vor den Bildern, siehe @fig-b, @fig-cd und @fig-d.\n\n${PAIR}\nDazwischen.\n\n${PARTS}\nDanach.\n`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
  await mkdir(join(sandbox.projectDir, 'assets'), { recursive: true })
  await writeFile(join(sandbox.projectDir, 'assets/a.png'), makePng())
  await writeFile(join(sandbox.projectDir, 'assets/hoch.png'), makePng(80, 160, [200, 120, 60]))
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const open = (env?: Record<string, string>) => launchAt(sandbox, 'methoden/design.typ', { env })

const grids = (page: Page) => page.locator('.cm-content figure.cm-figure-grid')
const cells = (page: Page, n: number) => grids(page).nth(n).locator('.cm-grid-cell')
const labels = (page: Page, n: number) => cells(page, n).locator('.cm-caption-label')
const whole = (page: Page, n: number) => grids(page).nth(n).locator('.cm-grid-caption')
/** The tools of a grid show while it is chosen: a click on one of its pictures chooses it, and that picture. */
const tools = async (page: Page, n: number, cell = 0) => {
  await cells(page, n).nth(cell).locator('img').click()
  const bar = grids(page).nth(n).getByRole('toolbar')
  await expect(bar).toBeVisible()
  return bar
}

test('draws figures side by side with their own numbers, and a figure in parts with letters', async () => {
  const { app, page } = await open()
  try {
    await expect(grids(page)).toHaveCount(2)
    expect(await page.locator('.cm-content').innerText()).not.toContain('#grid(')
    // Side by side: each a figure, and no caption of the whole yet.
    await expect(labels(page, 0)).toHaveText(['Abbildung 1:', 'Abbildung 2:'])
    await expect(cells(page, 0).nth(0).locator('input')).toHaveValue('Die Stichprobe')
    await expect(cells(page, 0).nth(1).locator('input')).toHaveValue('Der Ort')
    await expect(whole(page, 0).locator('.cm-caption-label')).toHaveText('Abbildung')
    // One figure in parts: a number for the whole, letters for the parts, with words or without.
    await expect(whole(page, 1).locator('.cm-caption-label')).toHaveText('Abbildung 3:')
    await expect(whole(page, 1).locator('input')).toHaveValue('Zwei Ansichten')
    await expect(labels(page, 1)).toHaveText(['(a)', '(b)'])
    // The pictures of a row stand on one line, and so do their captions.
    const boxes = await cells(page, 0)
      .locator('img')
      .evaluateAll((imgs) => imgs.map((img) => img.getBoundingClientRect().bottom))
    expect(Math.abs(boxes[0]! - boxes[1]!)).toBeLessThan(1)
    // A reference names a part by the figure's number and its letter.
    await expect(page.locator('.cm-content')).toContainText('Abbildung 2')
    await expect(page.locator('.cm-content')).toContainText('Abbildung 3b')
    await page.screenshot({ path: process.env['GRID_SHOT'] ?? join(sandbox.base, 'grid.png') })
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the image menu offers a grid, whose size is chosen from a small grid of rows and columns, and every frame takes its picture', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), 'Ein Absatz.\n')
  const source = join(sandbox.base, 'Mein Foto.png')
  await writeFile(source, makePng(40, 40, [200, 80, 80]))
  const { app, page } = await open({ EZETTA_TEST_IMAGE: source })
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.locator('.toolbar').getByRole('button', { name: 'Bild', exact: true }).click()
    // The entry opens its grid of sizes beside it, and the menu stays: at most five rows of six.
    const entry = page.getByRole('menuitem', { name: 'Bildraster' })
    const picker = page.getByRole('dialog', { name: 'Größe des Bildrasters' })
    await expect(picker).toBeHidden()
    await entry.hover()
    await expect(picker).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Bild mit Beschriftung' })).toBeVisible()
    await expect(entry).toHaveAttribute('aria-expanded', 'true')
    const [menu, flyout] = await Promise.all([
      page.getByRole('menu').boundingBox(),
      picker.boundingBox(),
    ])
    expect(flyout!.x).toBeGreaterThanOrEqual(menu!.x + menu!.width)
    expect(flyout!.x - (menu!.x + menu!.width)).toBeLessThan(8)
    await expect(picker.getByRole('gridcell')).toHaveCount(30)
    await expect(picker.locator('.size')).toHaveText('1 Zeile × 2 Spalten')
    // On another entry the grid goes, and comes back with its own.
    await page.getByRole('menuitem', { name: 'Bild mit Beschriftung' }).hover()
    await expect(picker).toBeHidden()
    await entry.hover()
    await picker.getByRole('gridcell', { name: '2 Zeilen × 3 Spalten', exact: true }).hover()
    await page.screenshot({ path: process.env['GRID_SHOT_PICKER'] ?? join(sandbox.base, 'p.png') })
    await picker.getByRole('gridcell', { name: '2 Zeilen × 3 Spalten', exact: true }).click()

    // Six frames in three columns, each a figure with a label of its own; the grid is chosen.
    await expect(picker).toBeHidden()
    await expect(page.getByRole('menu')).toBeHidden()
    await expect(grids(page)).toHaveCount(1)
    await expect(cells(page, 0)).toHaveCount(6)
    await expect(grids(page)).toHaveClass(/selected/)
    await expect
      .poll(read)
      .toMatch(
        /^Ein Absatz\.\n#grid\(\n {2}columns: \(auto, auto, auto\),\n(?: {2}\[#figure\(rect\(width: 100%, height: 3cm\), caption: \[\]\) <fig-[a-z0-9]{6}>\],\n){6}\)$/,
      )
    expect(new Set((await read()).match(/<fig-[a-z0-9]{6}>/g)).size).toBe(6)
    await page.screenshot({ path: process.env['GRID_SHOT_FRAMES'] ?? join(sandbox.base, 'f.png') })

    // A frame's button chooses its picture: only the frame is replaced, without a width.
    const second = cells(page, 0).nth(1)
    await second.getByRole('button', { name: 'Bild auswählen …' }).click()
    await expect(second.locator('img')).toBeVisible()
    await expect
      .poll(read)
      .toMatch(/\[#figure\(image\("assets\/Mein-Foto\.png"\), caption: \[\]\) <fig-/)
    expect((await read()).match(/rect\(/g)).toHaveLength(5)
    await expect(
      cells(page, 0).nth(0).getByRole('button', { name: 'Bild auswählen …' }),
    ).toBeVisible()
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('with rows of equal height every row is shared out by its own pictures, and a short last row stands in the middle', async () => {
  // Wide beside high, then high beside wide, then one picture alone.
  const five =
    CELL('a.png', 'Eins', 'fig-1') +
    CELL('hoch.png', 'Zwei', 'fig-2') +
    CELL('hoch.png', 'Drei', 'fig-3') +
    CELL('a.png', 'Vier', 'fig-4') +
    CELL('a.png', 'Fünf', 'fig-5')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    `Davor.\n\n#grid(\n  columns: (auto, auto),\n${five})\n`,
  )
  const { app, page } = await open()
  try {
    const boxes = () =>
      cells(page, 0)
        .locator('img')
        .evaluateAll((imgs) =>
          imgs.map((img) => {
            const box = img.getBoundingClientRect()
            return { left: box.left, right: box.right, height: box.height }
          }),
        )
    await expect
      .poll(async () => {
        const all = await boxes()
        return [0, 2].map((at) => Math.abs(all[at]!.height - all[at + 1]!.height) < 2)
      })
      .toEqual([true, true])
    const all = await boxes()
    // The same two shapes in both rows, the other way round: the rows are equally high, and the
    // wide picture is at the left in the first and at the right in the second.
    expect(Math.abs(all[0]!.height - all[2]!.height)).toBeLessThan(2)
    expect(all[0]!.right - all[0]!.left).toBeGreaterThan(2 * (all[1]!.right - all[1]!.left))
    expect(all[3]!.right - all[3]!.left).toBeGreaterThan(2 * (all[2]!.right - all[2]!.left))
    // The last picture is as high as the row before it, in the middle of the grid.
    expect(Math.abs(all[4]!.height - all[2]!.height)).toBeLessThan(2)
    const middle = (all[0]!.left + all[1]!.right) / 2
    expect(Math.abs((all[4]!.left + all[4]!.right) / 2 - middle)).toBeLessThan(2)
    await page.screenshot({ path: process.env['GRID_SHOT_LEVEL'] ?? join(sandbox.base, 'l.png') })
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('eight columns of frames fit the text: a narrow frame keeps only the symbol of its button', async () => {
  const frame = (n: number) =>
    `  [#figure(rect(width: 100%, height: 3cm), caption: []) <fig-r${n}>],\n`
  const eight = Array.from({ length: 8 }, (_, n) => frame(n)).join('')
  await writeFile(join(sandbox.projectDir, SHEET), `Davor.\n\n#grid(\n  columns: 8,\n${eight})\n`)
  const { app, page } = await open()
  try {
    await expect(cells(page, 0)).toHaveCount(8)
    const edges = await grids(page).evaluate((grid) => ({
      box: grid.querySelector('.cm-grid-cells')!.getBoundingClientRect().right,
      last: Array.from(grid.querySelectorAll('.cm-grid-cell')).at(-1)!.getBoundingClientRect()
        .right,
      text: grid.getBoundingClientRect().right,
    }))
    expect(edges.last).toBeLessThanOrEqual(edges.box + 0.5)
    expect(edges.box).toBeLessThanOrEqual(edges.text + 0.5)
    const choose = cells(page, 0).first().getByRole('button', { name: 'Bild auswählen …' })
    await expect(choose).toBeVisible()
    await expect(choose.locator('.cm-grid-choose-name')).toBeHidden()
  } finally {
    await app.close()
  }
})

test('the slash menu inserts a grid of two frames side by side', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), 'Ein Absatz.\n')
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(TO_END)
    await page.keyboard.press('Enter')
    await page.keyboard.type('/bildraster')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu.getByRole('option')).toHaveText(/Bildraster/)
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect(grids(page)).toHaveCount(1)
    await expect(cells(page, 0)).toHaveCount(2)
    await expect.poll(read).toContain('#grid(\n  columns: (auto, auto),\n  [#figure(rect(')
    expect(await read()).not.toContain('/bildraster')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a picture put beside a figure makes a grid of two; its tools order the pictures, and every picture has its own button for another image', async () => {
  const single =
    '#figure(\n  image("assets/a.png", width: 50%),\n  caption: [Allein],\n) <fig-a> /* #layout: text-width */'
  await writeFile(join(sandbox.projectDir, SHEET), `Davor.\n\n${single}\n\nDanach.\n`)
  const source = join(sandbox.base, 'Mein Foto.png')
  await writeFile(source, makePng(40, 40, [200, 80, 80]))
  const { app, page } = await open({ EZETTA_TEST_IMAGE: source })
  try {
    const figure = page.locator('.cm-content figure.cm-figure')
    await figure.locator('img').click()
    await figure.getByRole('button', { name: 'Bild daneben setzen' }).click()

    // The figure is a cell as it was, the new picture a figure with an empty caption and a label,
    // and the grid stands where the figure stood on the page.
    await expect(grids(page)).toHaveCount(1)
    await expect(figure).toHaveCount(0)
    await expect
      .poll(read)
      .toMatch(
        /^Davor\.\n\n#grid\(\n {2}columns: \(auto, auto\),\n {2}\[#figure\(\n {2}image\("assets\/a\.png", width: 50%\),\n {2}caption: \[Allein\],\n\) <fig-a>\],\n {2}\[#figure\(image\("assets\/Mein-Foto\.png"\), caption: \[\]\) <fig-[a-z0-9]{6}>\],\n\) \/\* #layout: text-width \*\/\n\nDanach\.\n$/,
      )
    await expect(labels(page, 0)).toHaveText(['Abbildung 1:', 'Abbildung'])
    // It is chosen, with its tools, which name its place on the page.
    await expect(grids(page)).toHaveClass(/selected/)
    const bar = grids(page).getByRole('toolbar')
    await expect(bar.getByRole('button', { name: 'Platzierung' })).toHaveText('Textbreite')
    // A grid keeps the pictures and the columns it was made with: its tools are its place, the
    // height of its rows, and the order of its pictures.
    await expect(bar.locator('button')).toHaveCount(4)

    // The order is that of the picture pressed last.
    const order = async () =>
      [...(await read()).matchAll(/image\("assets\/([^"]+)"/g)].map((m) => m[1])
    expect(await order()).toEqual(['a.png', 'Mein-Foto.png'])
    await expect(bar.getByRole('button', { name: 'Bild nach vorn rücken' })).toBeHidden()
    await cells(page, 0).nth(1).locator('img').click()
    await expect(cells(page, 0).nth(1)).toHaveClass(/active/)
    await bar.getByRole('button', { name: 'Bild nach vorn rücken' }).click()
    await expect.poll(order).toEqual(['Mein-Foto.png', 'a.png'])
    await expect(cells(page, 0).nth(0)).toHaveClass(/active/)

    // Every picture has its own button for another image, and only that picture changes.
    const replace = grids(page).getByRole('button', { name: 'Bild ersetzen' })
    await expect(replace).toHaveCount(2)
    await expect(replace.nth(0)).toBeVisible()
    await page.screenshot({ path: process.env['GRID_SHOT_TOOLS'] ?? join(sandbox.base, 't.png') })
    await cells(page, 0).nth(1).getByRole('button', { name: 'Bild ersetzen' }).click()
    await expect.poll(order).toEqual(['Mein-Foto.png', 'Mein-Foto-2.png'])
    expect(await read()).toContain('caption: [Allein],\n) <fig-a>],')
    await expect(cells(page, 0)).toHaveCount(2)
    // At rest the pictures have no buttons.
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await expect(replace.nth(0)).toBeHidden()
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a caption too long for its cell is cut under the picture, and a press on it shows it whole in a panel, where it is typed', async () => {
  const long = 'Die Stichprobe der zweiten Erhebung im Winter nach Orten und Altersgruppen'
  const six = Array.from({ length: 6 }, (_, n) =>
    CELL('a.png', n === 1 ? long : 'Kurz', `fig-${n}`),
  ).join('')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    `Davor.\n\n#figure(caption: [Sechs Ansichten])[#grid(\n  columns: 6,\n${six})] <fig-g>\n\nDanach.\n`,
  )
  const { app, page } = await open()
  try {
    const field = (n: number) => cells(page, 0).nth(n).locator('input')
    const panel = grids(page).getByRole('dialog', { name: 'Beschriftung' })
    const area = panel.locator('textarea')
    await expect(field(1)).toHaveValue(long)
    // The long caption is one line no wider than its cell, and its picture no lower than the others.
    const [cell, line] = await Promise.all([
      cells(page, 0).nth(1).boundingBox(),
      field(1).boundingBox(),
    ])
    expect(line!.x + line!.width).toBeLessThanOrEqual(cell!.x + cell!.width + 0.5)
    expect(await field(1).evaluate((input) => input.scrollWidth > input.clientWidth)).toBe(true)
    const bottoms = await cells(page, 0)
      .locator('img')
      .evaluateAll((imgs) => imgs.map((img) => Math.round(img.getBoundingClientRect().bottom)))
    expect(new Set(bottoms).size).toBe(1)
    await page.screenshot({ path: process.env['GRID_SHOT_CUT'] ?? join(sandbox.base, 'c.png') })

    // A caption that fits is typed under its picture.
    await field(0).click()
    await expect(field(0)).toBeFocused()
    await expect(panel).toHaveCount(0)

    // A press on the cut one shows it whole, in a panel over its line and inside the grid.
    await field(1).click()
    await expect(panel).toBeVisible()
    await expect(area).toBeFocused()
    await expect(area).toHaveValue(long)
    await expect(panel.locator('.cm-caption-label')).toHaveText('(b)')
    expect(
      await area.evaluate(
        (a) => a.scrollWidth <= a.clientWidth + 1 && a.scrollHeight <= a.clientHeight + 1,
      ),
    ).toBe(true)
    const [around, shown] = await Promise.all([grids(page).boundingBox(), panel.boundingBox()])
    expect(shown!.x).toBeGreaterThanOrEqual(around!.x - 0.5)
    expect(shown!.x + shown!.width).toBeLessThanOrEqual(around!.x + around!.width + 0.5)
    expect(shown!.width).toBeGreaterThan(2 * cell!.width)
    await page.screenshot({ path: process.env['GRID_SHOT_PANEL'] ?? join(sandbox.base, 'n.png') })

    // It is typed there, into the sheet, and undone by the sheet's history.
    await page.keyboard.type(' im Jahr')
    await expect.poll(read).toContain(`caption: [${long} im Jahr]) <fig-1>`)
    await expect(area).toBeFocused()
    await page.keyboard.press(`${MOD}+z`)
    await expect(area).toHaveValue(long)
    await page.keyboard.type(' danach')
    await expect.poll(read).toContain(`caption: [${long} danach]) <fig-1>`)
    // Enter leaves it: the panel goes, and the line under the picture has the words, cut.
    await page.keyboard.press('Enter')
    await expect(panel).toHaveCount(0)
    await expect(field(1)).toHaveValue(`${long} danach`)
    await expect(page.locator('.cm-content')).toBeFocused()

    // A caption that grows past its cell while it is typed goes on in the panel.
    await field(0).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' und dann noch viel mehr Wörter')
    await expect(panel).toBeVisible()
    await expect(area).toBeFocused()
    await expect(area).toHaveValue('Kurz und dann noch viel mehr Wörter')
    await expect.poll(read).toContain('caption: [Kurz und dann noch viel mehr Wörter]) <fig-0>')
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // A press on the label opens it as well, and a press elsewhere closes it.
    await cells(page, 0).nth(1).locator('.cm-grid-cell-caption > .cm-caption-label').click()
    await expect(area).toBeFocused()
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await expect(panel).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the caption of the whole makes the grid one figure with lettered parts, and an emptied one is taken away', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), `Davor.\n\n${PAIR}\nDanach.\n`)
  const { app, page } = await open()
  try {
    const field = whole(page, 0).locator('input')
    await expect(field).toHaveAttribute('placeholder', 'Gemeinsame Beschriftung')
    await field.click()
    await page.keyboard.type('Beide')
    // The first word puts the figure around the grid; the field keeps the focus and goes on.
    await expect
      .poll(read)
      .toMatch(/#figure\(caption: \[Beide\]\)\[#grid\(\n[^]*\n\)\] <fig-[a-z0-9]{6}>\n/)
    await expect(field).toBeFocused()
    await page.keyboard.type(' Bilder')
    await expect.poll(read).toContain('#figure(caption: [Beide Bilder])[#grid(')
    await expect(whole(page, 0).locator('.cm-caption-label')).toHaveText('Abbildung 1:')
    await expect(labels(page, 0)).toHaveText(['(a)', '(b)'])

    // A part's caption is typed in its cell. A lone bracket would take the rest of the sheet with it.
    const part = cells(page, 0).nth(1).locator('input')
    await part.fill('Der Ort im Winter')
    await expect.poll(read).toContain('caption: [Der Ort im Winter]) <fig-b>')
    await part.fill('Der Ort ]')
    await expect(part).toHaveAttribute('aria-invalid', 'true')
    expect(await read()).toContain('caption: [Der Ort im Winter]) <fig-b>')
    // Left while it is held back, a caption is written with its lone sign escaped.
    await part.fill('Im $ Winter')
    await expect(part).toHaveAttribute('aria-invalid', 'true')
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await expect.poll(read).toContain('caption: [Im \\$ Winter]) <fig-b>')
    await part.fill('Der Ort')

    // Emptied and left, the caption of the whole goes, and each picture is a figure again.
    await field.fill('')
    await expect(labels(page, 0)).toHaveText(['Abbildung 1:', 'Abbildung 2:'])
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await expect.poll(read).toBe(`Davor.\n\n${PAIR}\nDanach.\n`)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a grid takes four places on the page, named in its corner, and makes the pictures of a row equally high', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), `Davor.\n\n${PAIR}\nDanach.\n`)
  const { app, page } = await open()
  try {
    const tag = grids(page).locator('.cm-figure-role')
    await expect(tag).toBeHidden()
    const bar = await tools(page, 0)
    const button = bar.getByRole('button', { name: 'Platzierung' })
    await expect(button).toHaveText('Standard')
    await button.click()
    await expect(page.getByRole('menuitem', { name: 'Standard' })).toBeVisible()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Standard',
      'Textbreite',
      'Text und Rand',
      'Seitenbreite',
      'Eigene Seite',
    ])
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Seitenbreite', exact: true }).click()
    await expect.poll(read).toContain('<fig-b>],\n) /* #layout: page-width */\n\nDanach.')
    await expect(grids(page)).toHaveClass(/selected/)
    await expect(button).toHaveText('Seitenbreite')
    // At rest the role's name stands in the corner.
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await expect(tag).toHaveText('Seitenbreite')
    await expect(tag).toBeVisible()

    // A picture 120 by 80 beside one 80 by 160: with rows of equal height each is as wide as its
    // shape asks, three parts of the width to one.
    const level = (await tools(page, 0)).getByRole('button', {
      name: 'Bilder einer Zeile gleich hoch',
    })
    await expect(level).toHaveAttribute('aria-pressed', 'false')
    await level.click()
    await expect.poll(read).toContain('columns: (auto, auto),')
    await expect(level).toHaveAttribute('aria-pressed', 'true')
    const sizes = () =>
      cells(page, 0)
        .locator('img')
        .evaluateAll((imgs) =>
          imgs.map((img) => {
            const box = img.getBoundingClientRect()
            return [box.width, box.height] as const
          }),
        )
    await expect
      .poll(async () => {
        const [first, second] = await sizes()
        return [Math.abs(first![1] - second![1]) < 2, Math.round(first![0] / second![0])]
      })
      .toEqual([true, 3])
    await page.screenshot({ path: process.env['GRID_SHOT_2'] ?? join(sandbox.base, 'grid2.png') })
    await level.click()
    await expect.poll(read).toContain('columns: 2,')
    await expect(level).toHaveAttribute('aria-pressed', 'false')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a grid is atomic: Backspace from the line below selects it, a second press removes it whole', async () => {
  await writeFile(join(sandbox.projectDir, SHEET), `Davor.\n\n${PARTS}\nDanach.\n`)
  const { app, page } = await open()
  try {
    await page.locator('.cm-line', { hasText: 'Danach.' }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(grids(page)).toHaveClass(/selected/)
    expect(await read()).toContain('#grid(')
    await page.keyboard.press('Backspace')
    await expect(grids(page)).toHaveCount(0)
    await expect.poll(read).not.toContain('grid')
    expect(await read()).not.toContain('fig-cd')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the continuous view draws a grid with its numbers and letters, and nothing to type in', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const shown = page.locator('.cm-content figure.cm-figure-grid')
    await expect(shown).toHaveCount(2)
    await expect(shown.nth(1).locator('.cm-grid-caption')).toHaveText(
      /Abbildung 3:\s*Zwei Ansichten/,
    )
    await expect(shown.nth(1).locator('.cm-grid-cell .cm-caption-label')).toHaveText(['(a)', '(b)'])
    await expect(shown.locator('input')).toHaveCount(0)
    await expect(shown.locator('[role="toolbar"]')).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
