import { rm } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, openSheet } from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'content/methoden/design.typ':
      '= Methoden\n\nDie Stichprobe war _klein_.\n\n== Design\n\nMehr.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

test('the open sheet’s card is marked once, and a ring says which other cards are chosen', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden/design.typ')
    const cards = page.locator('[role=option][data-path]')
    const open = page.locator('[role=option][aria-current="true"]')
    const ring = (card: ReturnType<typeof page.locator>) =>
      card.evaluate((e) => getComputedStyle(e).boxShadow.includes('inset'))
    await expect(open).toHaveCount(1)
    // Away from the card the focus ring is gone.
    await page.locator('.cm-content').click()
    await expect.poll(() => ring(open)).toBe(false)
    const other = cards.and(page.locator(':not([aria-current="true"])')).first()
    await other.click({ button: 'right' })
    await page.keyboard.press('Escape')
    await expect.poll(() => ring(other)).toBe(true)
  } finally {
    await app.close()
  }
})

test('the name of a group stays at the top of the list while its sheets scroll', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await page.setViewportSize({ width: 1200, height: 420 })
    const list = page.getByRole('listbox')
    const heading = list.locator('button.heading').first()
    await expect(heading).toBeVisible()
    const offset = () =>
      heading.evaluate((e) =>
        Math.round(
          e.getBoundingClientRect().top - e.closest('[role=listbox]')!.getBoundingClientRect().top,
        ),
      )
    const before = await offset()
    expect(before).toBeGreaterThanOrEqual(0)
    await list.evaluate((e, by) => (e.scrollTop = by + 40), before)
    await expect.poll(offset).toBe(0)
  } finally {
    await app.close()
  }
})

test('the signs of a heading hang in the margin, so its words start where the paragraphs do', async () => {
  const { app, page } = await launchAt(sandbox)
  try {
    const left = (text: string) =>
      page
        .locator('.cm-line', { hasText: text })
        .first()
        .evaluate((line, word) => {
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const at = node.textContent!.indexOf(word)
            if (at < 0) continue
            const range = document.createRange()
            range.setStart(node, at)
            range.setEnd(node, at + 1)
            return Math.round(range.getBoundingClientRect().left)
          }
          return null
        }, text)
    await expect.poll(() => left('Die Stichprobe')).not.toBeNull()
    const edge = await left('Die Stichprobe')
    expect(await left('Methoden')).toBe(edge)
    expect(await left('Design')).toBe(edge)
    // With the source shown the line is as it is written.
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect.poll(() => left('Design')).not.toBe(edge)
  } finally {
    await app.close()
  }
})

test('a selection is seen on a highlight and on code in the text, in every theme', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    'content/methoden/design.typ': 'Vor dem ::markierten Wort:: und `Code` danach.\n',
  })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    // The selection is drawn behind the text: a ground that is not seen through would hide it.
    for (const theme of ['light', 'dark', 'sepia']) {
      await page.evaluate((name) => (document.documentElement.dataset['theme'] = name), theme)
      for (const ground of ['.cm-highlight', '.cm-raw']) {
        const colour = await page
          .locator(`.cm-content ${ground}`)
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor)
        const alpha = Number(/^rgba\(.*, ([\d.]+)\)$/.exec(colour)?.[1] ?? 1)
        expect(alpha, `${ground}, ${theme}: ${colour}`).toBeGreaterThan(0)
        expect(alpha, `${ground}, ${theme}: ${colour}`).toBeLessThanOrEqual(0.4)
      }
    }
  } finally {
    await app.close()
  }
})

test('a selection is as wide as the column of text, and the system draws none over a picture', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    'content/methoden/design.typ':
      'Eins.\n\n== Zwei\n\nDrei.\n\n#figure(\n  rect(width: 100%, height: 3cm),\n) <fig-a>\n\nVier.\n',
  })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.locator('.cm-content').first().press(`${MOD}+a`)
    const boxes = page.locator('.cm-text-selection')
    await expect(boxes.first()).toBeVisible()
    const line = (await page.locator('.cm-content > .cm-line').first().boundingBox())!
    for (const box of await boxes.all()) {
      const { x, width } = (await box.boundingBox())!
      // The last line ends where its words do.
      expect(Math.abs(x - line.x)).toBeLessThan(1)
      expect(x + width).toBeLessThan(line.x + line.width + 1)
    }
    // CodeMirror's own, which is wider, is not shown beside it.
    await expect(page.locator('.cm-selectionLayer').first()).toBeHidden()
    // The signs of a heading selected on their own are seen where they hang, in the margin.
    const sign = (await page.locator('.cm-heading-sign').first().boundingBox())!
    await page.locator('.cm-line.cm-heading').first().click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Shift+ArrowLeft')
    await expect(boxes.first()).toBeVisible()
    for (const box of await boxes.all())
      expect((await box.boundingBox())!.x).toBeGreaterThan(sign.x - 1)
    // The tools of the picture and its empty caption field keep their own ground.
    for (const part of ['.cm-figure', '.cm-caption-input']) {
      const ground = await page
        .locator(`.cm-content ${part}`)
        .first()
        .evaluate((el) => getComputedStyle(el, '::selection').backgroundColor)
      expect(ground, part).toBe('rgba(0, 0, 0, 0)')
    }
    // A field that is typed in shows what is selected in it.
    const caption = page.locator('.cm-content .cm-caption-input').first()
    await caption.fill('Ein Bild')
    await caption.press(`${MOD}+a`)
    expect(
      await caption.evaluate((el) => getComputedStyle(el, '::selection').backgroundColor),
    ).not.toBe('rgba(0, 0, 0, 0)')
  } finally {
    await app.close()
  }
})

test('a selection in a cell of a table has the colour of the app', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    'content/methoden/design.typ': '#table(\n  columns: 2,\n  [Alpha beta], [b],\n)\n',
  })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.locator('table').getByText('Alpha beta').click()
    const line = page.locator('table .cm-content .cm-line').first()
    await expect(line).toBeVisible()
    await page.keyboard.press(`${MOD}+a`)
    const drawn = page.locator('table .cm-selectionBackground').first()
    await expect(drawn).toBeVisible()
    // The accent, let through; not CodeMirror's own lavender, nor the system's blue over it.
    expect(await drawn.evaluate((el) => getComputedStyle(el).backgroundColor)).toContain('/ 0.3)')
    expect(await line.evaluate((el) => getComputedStyle(el, '::selection').backgroundColor)).toBe(
      'rgba(0, 0, 0, 0)',
    )
  } finally {
    await app.close()
  }
})
