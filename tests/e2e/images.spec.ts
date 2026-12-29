import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createSandbox, launch, makePng, launchAt, MOD, pastMenuGuard, POINTER } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const FIGURE = (name: string, caption: string, label: string) =>
  `#figure(\n  image("assets/${name}", width: 50%),\n  caption: [${caption}],\n) <${label}>\n`
const SAMPLE = `Vor dem Bild.\n\n${FIGURE('a.png', 'Die Stichprobe', 'fig-a')}\nZwischen den Bildern.\n\n${FIGURE('gone.png', 'Fehlt', 'fig-gone')}`

let sandbox: Sandbox
test.beforeEach(async () => {
  // The sheet before "design" in project order has a figure, so the first one here is number 2.
  sandbox = await createSandbox({
    [SHEET]: SAMPLE,
    'content/einleitung/einleitung.typ': `= Einleitung\n\n${FIGURE('a.png', 'Erstes', 'fig-first')}`,
  })
  await mkdir(join(sandbox.projectDir, 'assets'), { recursive: true })
  await writeFile(join(sandbox.projectDir, 'assets/a.png'), makePng())
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path = SHEET) => readFile(join(sandbox.projectDir, path), 'utf8')

async function open(env?: Record<string, string>) {
  return launchAt(sandbox, 'methoden/design.typ', { env })
}

const figures = (page: Page) => page.locator('.cm-content figure.cm-figure')
const caption = (page: Page, n: number) => figures(page).nth(n).locator('.cm-figure-caption-input')
/** The tools over a picture show while it is chosen: a click on the picture chooses it. */
const tools = async (page: Page, n: number) => {
  await figures(page).nth(n).locator('img').click()
  const bar = figures(page).nth(n).getByRole('toolbar', { name: 'Bildwerkzeuge' })
  await expect(bar).toBeVisible()
  return bar
}

test('shows figures as pictures with a running number and an editable caption, and an empty frame for a missing file', async () => {
  const { app, page } = await open()
  try {
    await expect(figures(page)).toHaveCount(2)
    const first = figures(page).nth(0)
    await expect(first.locator('.cm-figure-number')).toHaveText('Abbildung 2:')
    await expect(caption(page, 0)).toHaveValue('Die Stichprobe')
    // The picture itself decodes (a real PNG), at half the width of the text.
    await expect
      .poll(() => first.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(120)
    const text = await page.locator('.cm-content').innerText()
    expect(text).not.toContain('#figure(')
    // A file that is not there is an empty frame, with the way to choose another one.
    await expect(figures(page).nth(1).locator('.cm-figure-empty')).toBeVisible()
    await expect(figures(page).nth(1).locator('.cm-figure-choose')).toHaveText('Bild ersetzen')
    await expect(figures(page).nth(1).locator('.cm-figure-number')).toHaveText('Abbildung 3:')
  } finally {
    await app.close()
  }
})

test('inserting a figure places an empty frame with its own id, and the caption is typed right away', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.locator('.toolbar').getByRole('button', { name: 'Bild', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Bild mit Beschriftung' }).click()

    // No dialog: an empty frame with a button, and the caret in its caption.
    await expect(figures(page)).toHaveCount(3)
    const empty = figures(page).nth(2)
    await expect(empty.locator('.cm-figure-empty')).toHaveAccessibleName('Noch kein Bild')
    await expect(empty.getByRole('button', { name: 'Bild auswählen …' })).toBeVisible()
    await expect(caption(page, 2)).toBeFocused()
    await page.keyboard.type('Kommt noch')
    await expect.poll(read).toContain('caption: [Kommt noch]')

    // The source is a plain Typst figure with a frame, and an id that has nothing to do with a file.
    const source = await read()
    expect(source).toMatch(
      /#figure\(\n\s{2}rect\(width: 100%, height: 6cm\),\n\s{2}caption: \[Kommt noch\],\n\) <fig-[a-z0-9]{6}>/,
    )
    // Nothing was copied into the project.
    expect(await readdir(join(sandbox.projectDir, 'assets'))).toEqual(['a.png'])
  } finally {
    await app.close()
  }
})

test('choosing an image fills the frame and keeps the id and the caption', async () => {
  const source = join(sandbox.base, 'Mein Foto.png')
  await writeFile(source, makePng(40, 40, [200, 80, 80]))
  const { app, page } = await open({ EZETTA_TEST_IMAGE: source })
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.locator('.toolbar').getByRole('button', { name: 'Bild', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Bild mit Beschriftung' }).click()
    await expect(figures(page)).toHaveCount(3)
    await page.keyboard.type('Später')
    // The new figure's label is in the file once the sheet is saved.
    await expect.poll(read).toMatch(/<fig-[a-z0-9]{6}>/)
    const id = /<(fig-[a-z0-9]{6})>/.exec(await read())![1]!

    await figures(page).nth(2).getByRole('button', { name: 'Bild auswählen …' }).click()
    await expect(figures(page).nth(2).locator('img')).toBeVisible()
    await expect.poll(read).toContain('image("assets/Mein-Foto.png", width: 75%)')
    const after = await read()
    expect(after).toContain('caption: [Später]')
    expect(after).toContain(`<${id}>`)
    expect(after).not.toContain('rect(')
    expect(await readdir(join(sandbox.projectDir, 'assets'))).toContain('Mein-Foto.png')
    // The original is left where it was.
    expect(await readFile(source)).toEqual(makePng(40, 40, [200, 80, 80]))
    await expect(caption(page, 2)).toHaveValue('Später')
  } finally {
    await app.close()
  }
})

test('the tools over a picture show only while it is chosen, and set its width and replace it', async () => {
  const other = join(sandbox.base, 'Neu.png')
  await writeFile(other, makePng(60, 30, [20, 120, 60]))
  const { app, page } = await open({ EZETTA_TEST_IMAGE: other })
  try {
    // Not on hover: the tools wait for the picture to be chosen.
    const hidden = figures(page).nth(0).getByRole('toolbar', { name: 'Bildwerkzeuge' })
    await figures(page).nth(0).locator('img').hover()
    await expect(hidden).toBeHidden()

    // The width is a radio group: the current one is checked, and a click chooses another.
    const bar = await tools(page, 0)
    const before = await bar.elementHandle()
    await expect(bar.getByRole('radio', { name: 'Breite 50%' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await bar.getByRole('radio', { name: 'Breite 75%' }).click()
    await expect.poll(read).toContain('image("assets/a.png", width: 75%)')
    // The picture changes where it is: the tools are the same element, and still shown.
    expect(await before!.evaluate((node) => node.isConnected)).toBe(true)
    await expect(bar).toBeVisible()
    await expect(bar.getByRole('radio', { name: 'Breite 75%' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    // Replacing changes the file and nothing else: the id, the caption, and the width stay.
    await bar.getByRole('button', { name: 'Bild ersetzen' }).click()
    await expect.poll(read).toContain('image("assets/Neu.png", width: 75%)')
    const replaced = await read()
    expect(replaced).toContain('caption: [Die Stichprobe]')
    expect(replaced).toContain('<fig-a>')
    expect(replaced).not.toContain('assets/a.png')
    await expect
      .poll(() =>
        figures(page)
          .nth(0)
          .locator('img')
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(60)

    // There is no delete button: Backspace removes the chosen figure, and undo brings it back.
    await expect(bar.getByRole('button', { name: /entfernen/ })).toHaveCount(0)
    await figures(page).nth(0).locator('img').click()
    await page.keyboard.press('Backspace')
    await expect(figures(page)).toHaveCount(1)
    await expect.poll(read).not.toContain('Neu.png')
    expect(await readdir(join(sandbox.projectDir, 'assets'))).toContain('a.png')
    await page.keyboard.press(`${MOD}+z`)
    await expect(figures(page)).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('the tools stand over the picture, not on it, and stay in view where its top is not', async () => {
  // A picture higher than the window.
  await writeFile(join(sandbox.projectDir, 'assets/a.png'), makePng(40, 160))
  await writeFile(
    join(sandbox.projectDir, SHEET),
    SAMPLE.replace('width: 50%', 'width: 100%') + '\n\nText.'.repeat(30) + '\n',
  )
  const { app, page } = await open()
  try {
    const bar = await tools(page, 0)
    const box = async (at: Locator) => (await at.boundingBox())!
    const picture = figures(page).nth(0).locator('img')
    const gap = async () => {
      const [tool, image] = [await box(bar), await box(picture)]
      return image.y - (tool.y + tool.height)
    }
    await page.locator('.cm-scroller').evaluate((el) => (el.scrollTop = 0))
    expect(await gap()).toBeGreaterThanOrEqual(0)
    // Beside a chosen picture there is no caret as high as the picture.
    await expect(page.locator('.cm-cursor-primary')).toHaveCount(0)

    await page.locator('.cm-scroller').evaluate((el) => (el.scrollTop = 600))
    const view = await box(page.locator('.cm-scroller'))
    await expect.poll(async () => (await box(bar)).y - view.y).toBeCloseTo(8, 0)
  } finally {
    await app.close()
  }
})

test('the mark of a chosen figure follows the picture, not the width of the text', async () => {
  const { app, page } = await open()
  try {
    const figure = figures(page).nth(0)
    await figure.locator('img').click()
    await expect(figure).toHaveClass(/selected/)
    const holder = (await figure.locator('.cm-figure-holder').boundingBox())!
    const image = (await figure.locator('img').boundingBox())!
    const text = (await page.locator('.cm-content').boundingBox())!
    // The box the mark is drawn around is the picture's own, and the picture is half the text.
    expect(Math.abs(holder.width - image.width)).toBeLessThan(2)
    expect(Math.abs(holder.height - image.height)).toBeLessThan(2)
    expect(image.width).toBeLessThan(text.width * 0.6)
    // A narrower width narrows the mark with it.
    await (await tools(page, 0)).getByRole('radio', { name: 'Breite 25%' }).click()
    await expect
      .poll(async () => (await figure.locator('.cm-figure-holder').boundingBox())!.width)
      .toBeLessThan(image.width * 0.7)
    const narrow = (await figure.locator('.cm-figure-holder').boundingBox())!
    const narrowImage = (await figure.locator('img').boundingBox())!
    expect(Math.abs(narrow.width - narrowImage.width)).toBeLessThan(2)
  } finally {
    await app.close()
  }
})

test('a reference to a figure survives replacing its image, because it points at the id', async () => {
  const other = join(sandbox.base, 'Neu.png')
  await writeFile(other, makePng(60, 30, [20, 120, 60]))
  await rm(sandbox.base + '/x', { force: true })
  await writeFile(
    join(sandbox.projectDir, SHEET),
    `Siehe @fig-a.\n\n${FIGURE('a.png', 'Die Stichprobe', 'fig-a')}`,
  )
  const { app, page } = await open({ EZETTA_TEST_IMAGE: other })
  try {
    const chip = page.locator('.cm-content .cm-xref')
    await expect(chip).toHaveText('Abbildung 2')
    await (await tools(page, 0)).getByRole('button', { name: 'Bild ersetzen' }).click()
    await expect.poll(read).toContain('assets/Neu.png')
    await expect(chip).toHaveText('Abbildung 2')
    await expect(chip).not.toHaveClass(/missing/)
  } finally {
    await app.close()
  }
})

test('the caption is typed in place without losing the focus, and unbalanced brackets are refused', async () => {
  const { app, page } = await open()
  try {
    const field = caption(page, 0)
    await field.click()
    await field.fill('Neue Beschriftung')
    await expect.poll(read).toContain('caption: [Neue Beschriftung]')
    // Typing on: the field kept the focus through every change of the sheet.
    await page.keyboard.type(' mit mehr')
    await expect(field).toBeFocused()
    await expect.poll(read).toContain('caption: [Neue Beschriftung mit mehr]')

    // Brackets that do not match would swallow the text after the figure: they are not written.
    await field.fill('Offen [ nie')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(await read()).toContain('caption: [Neue Beschriftung mit mehr]')

    // Undo is the sheet's own, and Enter leaves the field with the caret behind the figure.
    await field.fill('Fertig')
    await page.keyboard.press('Enter')
    await expect(field).not.toBeFocused()
    await expect.poll(read).toContain('caption: [Fertig]')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).not.toContain('caption: [Fertig]')

    // A caption that is left while it is held back is written, its lone sign escaped: no word
    // typed there is lost.
    await field.click()
    await field.fill('Preis in $ je Stück')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('caption: [Preis in \\$ je Stück]')
    await expect(field).toHaveValue('Preis in \\$ je Stück')
    await expect(field).not.toHaveAttribute('aria-invalid', 'true')
  } finally {
    await app.close()
  }
})

test('a figure is atomic: Backspace from the line below selects it, a second press removes it whole', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('Zwischen den Bildern.').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp') // the empty line between the figure and the text
    await page.keyboard.press('Backspace')
    await expect(figures(page).nth(0)).toHaveClass(/selected/)
    await expect(figures(page)).toHaveCount(2)
    expect(await read()).toContain('image("assets/a.png", width: 50%)') // nothing deleted yet
    await page.keyboard.press('Backspace')
    await expect(figures(page)).toHaveCount(1)
    await expect.poll(read).not.toContain('assets/a.png')
    const text = await read()
    expect(text).not.toMatch(/#figure\(\s*\n\s*caption|Stichprobe|fig-a/)
    expect(text).toContain('Zwischen den Bildern.')
    expect(text).toContain('image("assets/gone.png", width: 50%)') // the other figure is whole
    await page.keyboard.press(`${MOD}+z`)
    await expect(figures(page)).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('the comment that says where a figure stands is the figure’s: not shown, and removed with it', async () => {
  const placed = SAMPLE.replace('<fig-a>', '<fig-a> /* #layout: full-page 30% 60% */')
  await writeFile(join(sandbox.projectDir, SHEET), placed)
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    // Drawn as the figure it is, with nothing of the comment: no source, no pill.
    await expect(figures(page)).toHaveCount(2)
    await expect(caption(page, 0)).toHaveValue('Die Stichprobe')
    expect(await content.innerText()).not.toMatch(/layout|full-page/)
    await expect(content.locator('.cm-comment-pill')).toHaveCount(0)
    // A change of the caption leaves it where it is.
    await caption(page, 0).fill('Die neue Stichprobe')
    await expect
      .poll(read)
      .toContain('caption: [Die neue Stichprobe],\n) <fig-a> /* #layout: full-page 30% 60% */')
    // Removing the figure takes it along.
    await content.getByText('Zwischen den Bildern.').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Backspace')
    await expect(figures(page).nth(0)).toHaveClass(/selected/)
    await page.keyboard.press('Backspace')
    await expect(figures(page)).toHaveCount(1)
    await expect.poll(read).not.toContain('fig-a')
    expect(await read()).not.toContain('layout')
  } finally {
    await app.close()
  }
})

/** Chooses where the picture stands on the page from the menu of its tools. */
async function place(page: Page, n: number, role: string): Promise<void> {
  const bar = await tools(page, n)
  await bar.getByRole('button', { name: 'Platzierung' }).click()
  await expect(page.getByRole('menuitem', { name: 'Standard' })).toBeVisible()
  await pastMenuGuard(page)
  await page.getByRole('menuitem', { name: role, exact: true }).click()
}

test('the tools over a picture name where it stands on the page and offer the roles: the role is written behind the figure and named in its corner', async () => {
  const { app, page } = await open()
  try {
    const tag = figures(page).nth(0).locator('.cm-figure-role')
    await expect(tag).toBeHidden()
    // The tool is the role's own name, "Standard" for a figure without one.
    const button = (await tools(page, 0)).getByRole('button', { name: 'Platzierung' })
    await expect(button).toHaveText('Standard')
    for (const [role, word] of [
      ['Textbreite', 'text-width'],
      ['Text und Rand', 'text-and-margin'],
      ['Seitenbreite', 'page-width'],
      ['Am Rand', 'margin'],
      ['Eigene Seite', 'own-page'],
      ['Ganze Seite', 'full-page'],
    ] as const) {
      await place(page, 0, role)
      await expect.poll(read).toContain(`) <fig-a> /* #layout: ${word} */\n\nZwischen`)
      // The figure is still the chosen one, with its tools: they name the role, and the word in
      // the corner, which stands where they are, gives way to them.
      await expect(figures(page).nth(0)).toHaveClass(/selected/)
      await expect(button).toHaveText(role)
      await expect(tag).toHaveText(role)
      await expect(tag).toBeHidden()
    }
    // With the caret in the text the word is in the picture's corner.
    await page.locator('.cm-line', { hasText: 'Vor dem Bild.' }).click()
    await expect(figures(page).nth(0)).not.toHaveClass(/selected/)
    await expect(tag).toBeVisible()
    await expect(tag).toHaveText('Ganze Seite')
    // Nothing of the comment shows in the text.
    expect(await page.locator('.cm-content').innerText()).not.toMatch(/layout|full-page/)
    // The menu has the seven roles, and the figure's own has the check mark.
    const bar = await tools(page, 0)
    await bar.getByRole('button', { name: 'Platzierung' }).click()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Standard',
      'Textbreite',
      'Text und Rand',
      'Seitenbreite',
      'Am Rand',
      'Eigene Seite',
      'Ganze Seite',
    ])
    await expect(page.getByRole('menuitem', { name: 'Ganze Seite' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await expect(page.getByRole('menuitem', { name: 'Standard' })).not.toHaveAttribute(
      'aria-current',
      'true',
    )
    // A standard figure has no comment and no sign.
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Standard' }).click()
    await expect.poll(read).toContain(') <fig-a>\n\nZwischen')
    expect(await read()).not.toContain('layout')
    await expect(button).toHaveText('Standard')
    await expect(tag).toHaveText('')
    // One step back in the history brings the role back.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('<fig-a> /* #layout: full-page */')
  } finally {
    await app.close()
  }
})

test('a role survives a change of the caption and of the width, and a role the app does not know stays until another is chosen', async () => {
  const { app, page } = await open()
  try {
    await place(page, 0, 'Am Rand')
    await expect.poll(read).toContain('<fig-a> /* #layout: margin */')
    await caption(page, 0).fill('Am Rand')
    await expect.poll(read).toContain('caption: [Am Rand],\n) <fig-a> /* #layout: margin */')
    const bar = await tools(page, 0)
    await bar.getByRole('radio', { name: 'Breite 75%' }).click()
    await expect
      .poll(read)
      .toContain(
        'image("assets/a.png", width: 75%),\n  caption: [Am Rand],\n) <fig-a> /* #layout: margin */',
      )
    await expect(figures(page).nth(0).locator('.cm-figure-role')).toHaveText('Am Rand')
  } finally {
    await app.close()
  }
  // A word of a later version: the figure reads as a standard one, and "Standard" leaves it alone.
  const later = SAMPLE.replace('<fig-a>', '<fig-a> /* #layout: across-the-spread */')
  await writeFile(join(sandbox.projectDir, SHEET), later)
  const again = await open()
  try {
    await expect(figures(again.page).nth(0).locator('.cm-figure-role')).toBeHidden()
    await place(again.page, 0, 'Standard')
    await place(again.page, 0, 'Seitenbreite')
    await expect.poll(read).toContain('<fig-a> /* #layout: page-width */')
    expect(await read()).not.toContain('across-the-spread')
  } finally {
    await again.app.close()
  }
})

test(
  'a picture over a whole page is drawn in the shape of the page, and dragged to choose the part that stays',
  POINTER,
  async () => {
    // A picture four times as wide as it is high: an upright page cuts it at the sides.
    await writeFile(join(sandbox.projectDir, 'assets/wide.png'), makePng(400, 100))
    await writeFile(
      join(sandbox.projectDir, SHEET),
      `Vor dem Bild.\n\n${FIGURE('wide.png', 'Breit', 'fig-w')}\nNach dem Bild.\n`,
    )
    const { app, page } = await open()
    try {
      const holder = figures(page).nth(0).locator('.cm-figure-holder')
      const img = holder.locator('img')
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(400)
      const wide = (await holder.boundingBox())!
      expect(wide.width / wide.height).toBeCloseTo(4, 1)

      await place(page, 0, 'Ganze Seite')
      await expect.poll(read).toContain('<fig-w> /* #layout: full-page */')
      // The box is as wide as the text, has the shape of the document's page (A4, upright), and the
      // picture covers it: the largest role is not drawn smaller than the others.
      await expect(holder).toHaveClass(/cover/)
      const box = (await holder.boundingBox())!
      const frame = (await figures(page).nth(0).locator('.cm-figure-frame').boundingBox())!
      expect(box.width).toBeCloseTo(frame.width, 0)
      expect(box.width).toBeGreaterThan(wide.width - 1)
      expect(box.width / box.height).toBeCloseTo(21 / 29.7, 2)
      const drawn = (await img.boundingBox())!
      expect(drawn.width).toBeCloseTo(box.width, 0)
      expect(drawn.height).toBeCloseTo(box.height, 0)
      const position = () => img.evaluate((i) => getComputedStyle(i).objectPosition)
      expect(await position()).toBe('50% 50%')
      // The page sets the size: the widths are not offered.
      const bar = figures(page).nth(0).getByRole('toolbar', { name: 'Bildwerkzeuge' })
      await expect(bar).toBeVisible()
      await expect(bar.getByRole('radio', { name: 'Breite 75%' })).toBeHidden()

      // The picture, as high as the box, is four times as wide as it: it reaches that less the
      // box's width over the box, and a tenth of that to the left is ten percent more from the
      // left. Up and down there is nothing to move.
      const over = box.height * 4 - box.width
      // The box is taller than the window may be: the press is near its top.
      const x = box.x + box.width / 2
      const y = box.y + 40
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - over * 0.04, y + 10, { steps: 4 })
      // While it is dragged the picture follows, and the sheet is not written yet.
      await expect.poll(position).toBe('54% 50%')
      expect(await read()).toContain('<fig-w> /* #layout: full-page */')
      await page.mouse.move(x - over * 0.1, y + 30, { steps: 4 })
      await page.mouse.up()
      await expect.poll(read).toContain('<fig-w> /* #layout: full-page 60% 50% */')
      expect(await position()).toBe('60% 50%')
      await expect(figures(page).nth(0)).toHaveClass(/selected/)

      // The part that stays is the full page's own: another role drops it, and the picture is
      // drawn whole again, at its width.
      await place(page, 0, 'Eigene Seite')
      await expect.poll(read).toContain('<fig-w> /* #layout: own-page */')
      await expect(holder).not.toHaveClass(/cover/)
      await expect(bar.getByRole('radio', { name: 'Breite 50%' })).toBeVisible()
      const whole = (await holder.boundingBox())!
      expect(whole.width / whole.height).toBeCloseTo(4, 1)
    } finally {
      await app.close()
    }
  },
)

test('the caret cannot enter a figure, and Delete in front of it selects it', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('Vor dem Bild.').click()
    await page.keyboard.press('End')
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight')
    // Wherever the caret is now, the source of the figures is not on screen.
    await expect(content).not.toContainText('#figure(')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Delete')
    await expect(content).not.toContainText('#figure(')
    await expect(figures(page)).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('a dropped image file becomes a figure at the drop position', async () => {
  const { app, page } = await open()
  try {
    const bytes = [...makePng(30, 30)]
    await page.locator('.cm-content').evaluate((content, data) => {
      const file = new File([new Uint8Array(data)], 'Gedropt.png', { type: 'image/png' })
      const transfer = new DataTransfer()
      transfer.items.add(file)
      const box = content.getBoundingClientRect()
      content.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
          clientX: box.left + 20,
          clientY: box.top + 10,
        }),
      )
    }, bytes)
    await expect(figures(page)).toHaveCount(3)
    await expect
      .poll(async () => readdir(join(sandbox.projectDir, 'assets')))
      .toContain('Gedropt.png')
    await expect.poll(read).toContain('image("assets/Gedropt.png"')
  } finally {
    await app.close()
  }
})

test('text pasted with a picture of itself is text, and a picture alone is a figure', async () => {
  const { app, page } = await open()
  try {
    const bytes = [...makePng(30, 30)]
    const paste = (html: string | null, plain: string | null) =>
      page.locator('.cm-content').evaluate(
        (content, { data, html, plain }) => {
          const transfer = new DataTransfer()
          if (plain !== null) transfer.setData('text/plain', plain)
          if (html !== null) transfer.setData('text/html', html)
          transfer.items.add(new File([new Uint8Array(data)], 'image.png', { type: 'image/png' }))
          content.dispatchEvent(
            new ClipboardEvent('paste', {
              clipboardData: transfer,
              bubbles: true,
              cancelable: true,
            }),
          )
        },
        { data: bytes, html, plain },
      )
    await page.locator('.cm-content').getByText('Zwischen den Bildern.').click()
    await page.keyboard.press('End')
    // What a spreadsheet copies: the cells as text and as a table, and a picture of them.
    await paste('<table><tr><td>Anna</td><td>12</td></tr></table>', 'Anna\t12')
    await expect.poll(read).toContain('Anna')
    await expect(figures(page)).toHaveCount(2)
    expect(await readdir(join(sandbox.projectDir, 'assets'))).toEqual(['a.png'])
    // A picture copied in a browser comes with HTML that holds only the picture, and a file copied
    // in the file manager with its name: both are the picture.
    await paste('<meta charset="utf-8"><img src="https://example.org/bild.png" alt="">', null)
    await expect(figures(page)).toHaveCount(3)
    await paste(null, 'image.png')
    await expect(figures(page)).toHaveCount(4)
  } finally {
    await app.close()
  }
})

test('of more dropped pictures than one drop takes, the first arrive and the rest are named', async () => {
  const { app, page } = await open()
  try {
    const bytes = [...makePng(30, 30)]
    await page.locator('.cm-content').evaluate((content, data) => {
      const transfer = new DataTransfer()
      for (let i = 1; i <= 12; i += 1)
        transfer.items.add(
          new File([new Uint8Array(data)], `Reihe-${i}.png`, { type: 'image/png' }),
        )
      const box = content.getBoundingClientRect()
      content.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
          clientX: box.left + 20,
          clientY: box.top + 10,
        }),
      )
    }, bytes)
    await expect(page.getByRole('alert')).toContainText(
      'Nur die ersten 10 von 12 Bildern wurden eingefügt.',
    )
    await expect.poll(async () => (await read()).split('image("assets/Reihe-').length - 1).toBe(10)
    expect(await read()).not.toContain('Reihe-11.png')
    expect(await readdir(join(sandbox.projectDir, 'assets'))).not.toContain('Reihe-11.png')
  } finally {
    await app.close()
  }
})

test('the continuous view shows the figures of every sheet with continuing numbers', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    await expect(page.locator('.cm-content figure.cm-figure')).toHaveCount(2)
    await expect(page.locator('.cm-content .cm-figure-number').first()).toHaveText('Abbildung 2:')
  } finally {
    await app.close()
  }
})

test('an image in the text opens no menu: a click only chooses it, and Backspace removes it', async () => {
  const source = join(sandbox.base, 'klein.png')
  await writeFile(source, makePng(20, 20))
  const { app, page } = await open({ EZETTA_TEST_IMAGE: source })
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Ein Bild: ')
    await page.locator('.toolbar').getByRole('button', { name: 'Bild', exact: true }).click()
    await page.getByRole('menuitem', { name: /Bild im Text/ }).click()
    await expect(page.locator('.cm-content img.cm-inline-image')).toHaveCount(1)
    await expect.poll(read).toContain('image("assets/klein.png"')
    // The caret is still in the text, so typing goes on after the image.
    await page.keyboard.type('weiter')
    await expect.poll(read).toContain('weiter')

    // A click on the image opens nothing (no popover, no dialog); it is chosen, like any widget.
    await page.locator('.cm-content img.cm-inline-image').click()
    await expect(page.locator('.cm-tooltip')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.cm-content .cm-figure.inline')).toHaveClass(/selected/)
    await page.keyboard.press('Backspace')
    await expect(page.locator('.cm-content img.cm-inline-image')).toHaveCount(0)
    await expect.poll(read).not.toContain('klein.png')
  } finally {
    await app.close()
  }
})

test('an image in the text stands on the baseline of the line, as Typst prints it', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Ein Bild #box(image("assets/a.png", height: 1em)) im Text und #box(image("assets/a.png", height: 2em)) größer.\n',
  )
  const { app, page } = await open()
  try {
    const images = page.locator('.cm-content img.cm-inline-image')
    await expect(images).toHaveCount(2)
    // The baseline of the line: a probe of no height, placed in the text, ends on it.
    const gaps = await page.evaluate(() => {
      const line = document.querySelector('.cm-content .cm-line')!
      const probe = document.createElement('span')
      probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
      line.append(probe)
      const baseline = probe.getBoundingClientRect().bottom
      probe.remove()
      return Array.from(line.querySelectorAll('img.cm-inline-image')).map(
        (img) => img.getBoundingClientRect().bottom - baseline,
      )
    })
    for (const gap of gaps) expect(Math.abs(gap)).toBeLessThan(1.5)
  } finally {
    await app.close()
  }
})

test('clicking a line below a tall figure puts the caret in that line', async () => {
  const lines = Array.from({ length: 5 }, (_, i) => `Nach Zeile ${i + 1} mit etwas Text.`).join(
    '\n\n',
  )
  await writeFile(
    join(sandbox.projectDir, SHEET),
    `Vor dem Bild.\n\n#figure(\n  image("assets/tall.png", width: 60%),\n  caption: [Hoch],\n)\n\n${lines}\n`,
  )
  await writeFile(join(sandbox.projectDir, 'assets/tall.png'), makePng(600, 400))
  const { app, page } = await open()
  try {
    await expect(figures(page)).toHaveCount(1)
    await expect
      .poll(() =>
        figures(page)
          .locator('img')
          .evaluate((img: HTMLImageElement) => img.complete),
      )
      .toBe(true)
    for (let n = 1; n <= 5; n += 1) {
      const line = page.locator('.cm-content .cm-line', { hasText: `Nach Zeile ${n} ` })
      await line.scrollIntoViewIfNeeded()
      const box = (await line.boundingBox())!
      await page.mouse.click(box.x + 30, box.y + box.height / 2)
      const caretLine = await page.evaluate(() => {
        const node = getSelection()!.anchorNode
        const element = node instanceof Element ? node : node?.parentElement
        return element?.closest('.cm-line')?.textContent ?? null
      })
      expect(caretLine).toContain(`Nach Zeile ${n} `)
    }
  } finally {
    await app.close()
  }
})
