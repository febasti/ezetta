import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createSandbox,
  launchAt,
  MOD,
  pastMenuGuard,
  quietFor,
  AUTOSAVE_SETTLE_MS,
  POINTER,
} from './helpers'
import type { Sandbox } from './helpers'

const DESIGN = 'content/methoden/design.typ'
const AUSWERTUNG = 'content/methoden/auswertung.typ'

const DESIGN_TEXT = `= Design

Das Design der Studie.

== Stichprobe <sec-stichprobe>

Die Stichprobe ist klein.

#figure(
  table(
    columns: 1,
    table.header[Wert],
    [x],
  ),
  caption: [Werte],
) <tbl-werte>

$ E = m c^2 $

Ende des Abschnitts.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [DESIGN]: DESIGN_TEXT,
    [AUSWERTUNG]: '= Auswertung\n\nEin Satz.\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path: string) => readFile(join(sandbox.projectDir, path), 'utf8')

async function open(sheet = 'design.typ') {
  return launchAt(sandbox, `methoden/${sheet}`)
}

const picker = (page: Page) => page.getByRole('dialog', { name: 'Querverweis' })
const chips = (page: Page) => page.locator('.cm-content .cm-xref')
/** The list of targets, and its rows. */
const listbox = (page: Page) => picker(page).getByRole('listbox')
const rows = (page: Page) => listbox(page).getByRole('option')
const search = (page: Page) => picker(page).locator('input.cm-ref-field')
/** The tabs over the list: all targets, or one kind. */
const tab = (page: Page, name: string) =>
  picker(page).getByRole('tab', { name: new RegExp(`^${name}`) })
const tool = (page: Page) =>
  page.locator('.toolbar').getByRole('button', { name: 'Querverweis', exact: true })

/** Puts the caret at the very end of the sheet's last line. */
async function caretAtEnd(page: Page) {
  // The top left corner is the first line: the middle of the sheet may be a table.
  await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
  await page.keyboard.press(`${MOD}+End`)
}

test('draws references as chips with the number the PDF prints, and marks a missing target', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('Siehe @sec-stichprobe, @tbl-werte, @eq-fehlt und mehr.')
    // The headings of the project count in order: Einleitung is 1, Design 2, Stichprobe 2.1.
    // A reference that nothing answers to is a chip too once the caret has left it.
    await expect(chips(page)).toHaveText(['Abschnitt 2.1', 'Tabelle 1', 'eq-fehlt'])
    await expect(chips(page).nth(2)).toHaveClass(/missing/)
    await expect(chips(page).nth(0)).not.toHaveClass(/missing/)
  } finally {
    await app.close()
  }
})

test('a block formula shows the number the export gives it, and the reference to it says the same', async () => {
  const { app, page } = await open()
  try {
    await expect(page.locator('.cm-content .cm-math-number')).toHaveText(['(1)'])
    await caretAtEnd(page)
    await page.keyboard.press('Enter')
    await page.keyboard.type('$ a = b $')
    await page.keyboard.press('Enter')
    await expect(page.locator('.cm-content .cm-math-number')).toHaveText(['(1)', '(2)'])
  } finally {
    await app.close()
  }
})

test('Tab goes round inside the picker and does not leave it', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await tool(page).click()
    await expect(picker(page)).toBeVisible()
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key)
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null),
      ).toBe(true)
    }
    await expect(picker(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the picker closed with Escape leaves the caret right behind the reference', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('Siehe @tbl-werte und mehr.')
    await expect(chips(page)).toHaveText(['Tabelle 1'])
    await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
    await chips(page).first().click()
    await expect(picker(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.type(' (oben)')
    await expect.poll(() => read(DESIGN)).toContain('Siehe @tbl-werte (oben) und mehr.')
  } finally {
    await app.close()
  }
})

test('the label of a heading stays out of sight, and Enter at the end keeps it on the heading', async () => {
  const { app, page } = await open()
  try {
    const heading = page.locator('.cm-content .cm-line', { hasText: 'Stichprobe' }).first()
    await expect(heading).toHaveText('== Stichprobe')
    // Click to the right of the text, then press Enter: the new paragraph starts after the label.
    const box = (await heading.boundingBox())!
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
    await page.keyboard.press('Enter')
    await page.keyboard.type('Neuer Absatz')
    await expect
      .poll(() => read(DESIGN))
      .toContain('== Stichprobe <sec-stichprobe>\n\nNeuer Absatz\n')
    await expect(page.locator('.cm-content')).not.toContainText('<sec-')
  } finally {
    await app.close()
  }
})

test('a paragraph joined to a heading goes in front of the heading’s label', async () => {
  const { app, page } = await open()
  try {
    // Backspace at the start of the paragraph under the heading: the two become one line, and the
    // label still ends it.
    await page.locator('.cm-content').getByText('Die Stichprobe ist klein.').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await expect
      .poll(() => read(DESIGN))
      .toContain('== StichprobeDie Stichprobe ist klein. <sec-stichprobe>\n')
    await expect(page.locator('.cm-content')).not.toContainText('<sec-')
    // The caret stands where the two were joined.
    await page.keyboard.type(': ')
    await expect
      .poll(() => read(DESIGN))
      .toContain('== Stichprobe: Die Stichprobe ist klein. <sec-stichprobe>\n')
  } finally {
    await app.close()
  }
})

test('Delete at the end of a heading with a label joins the paragraph below in front of the label', async () => {
  const { app, page } = await open()
  try {
    const heading = page.locator('.cm-content .cm-line', { hasText: 'Stichprobe' }).first()
    const box = (await heading.boundingBox())!
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
    await page.keyboard.press('Delete')
    await expect
      .poll(() => read(DESIGN))
      .toContain('== StichprobeDie Stichprobe ist klein. <sec-stichprobe>\n')
    await expect(page.locator('.cm-content')).not.toContainText('<sec-')
    // The caret is where the two were joined, and a second press takes a letter, not the label.
    await page.keyboard.press('Delete')
    await expect
      .poll(() => read(DESIGN))
      .toContain('== Stichprobeie Stichprobe ist klein. <sec-stichprobe>\n')
  } finally {
    await app.close()
  }
})

test('the Querverweis tool picks a target and writes the reference, giving a heading its label', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await tool(page).click()
    await expect(picker(page)).toBeVisible()
    // Without words the list is the book's contents: every heading, and what stands under it.
    await expect(rows(page).filter({ hasText: 'Design' })).toHaveCount(1)
    await expect(rows(page).filter({ hasText: 'Tabelle 1' })).toHaveCount(1)
    await expect(rows(page).filter({ hasText: 'Gleichung (1)' })).toHaveCount(1)
    // The writer is at the end: the place is marked after the last target.
    await expect(picker(page).locator('.cm-ref-here')).toHaveText('Hier schreibst du')
    await search(page).fill('stichprobe')
    await expect(rows(page)).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(picker(page)).toHaveCount(0)
    await expect(chips(page)).toHaveText(['Abschnitt 2.1'])
    await expect.poll(() => read(DESIGN)).toContain('Ende des Abschnitts.\n@sec-stichprobe')
  } finally {
    await app.close()
  }
})

test('the card stands under the line of the reference, and the text makes room for it', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('Siehe @tbl-werte und weiter.')
    const line = page.locator('.cm-content .cm-line', { hasText: 'Siehe' })
    /** How far the text above stands from the line, both read at one moment: the room is under it. */
    const apart = () =>
      page.evaluate(() => {
        const chip = document.querySelector('.cm-content .cm-xref')!.getBoundingClientRect()
        const para = Array.from(document.querySelectorAll('.cm-content .cm-line')).find((line) =>
          line.textContent?.startsWith('Die Stichprobe'),
        )!
        return Math.round(chip.top - para.getBoundingClientRect().top)
      })
    const before = await apart()
    await chips(page).first().click()
    await expect(picker(page)).toBeVisible()
    await expect(chips(page).first()).toHaveClass(/away/)
    const card = (await picker(page).boundingBox())!
    const chip = (await chips(page).first().boundingBox())!
    expect(card.y).toBeGreaterThanOrEqual(chip.y + chip.height)
    expect(card.y - (chip.y + chip.height)).toBeLessThan(24)
    // What stands above the line has not moved against it; the card is in sight.
    await expect.poll(apart).toBe(before)
    await expect(line).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect(chips(page).first()).not.toHaveClass(/away/)
  } finally {
    await app.close()
  }
})

test('a block formula without a label gets one when it is referred to', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.press(`${MOD}+Alt+r`)
    await expect(picker(page)).toBeVisible()
    await search(page).fill('gleichung')
    await expect(rows(page)).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Gleichung (1)'])
    await expect.poll(() => read(DESIGN)).toContain('$ E = m c^2 $ <eq-')
    const text = await read(DESIGN)
    expect(text).toMatch(/Ende des Abschnitts\.\n@eq-[a-z0-9-]+$/)
    // The formula keeps its place and the label stays inside its widget.
    await expect(page.locator('.cm-content')).not.toContainText('<eq-')
  } finally {
    await app.close()
  }
})

test('a heading in another sheet gets its label in that sheet’s file', async () => {
  const { app, page } = await open('auswertung.typ')
  try {
    await caretAtEnd(page)
    await tool(page).click()
    await search(page).fill('design')
    // The heading "Design" is in design.typ and has no label yet.
    await expect(rows(page).first()).toContainText('Design')
    // Found elsewhere, it says where it stands.
    await expect(rows(page).first().locator('.where')).toHaveText(/Design/)
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Abschnitt 2'])
    expect(await read(DESIGN)).toContain('= Design <sec-design>\n')
    await expect.poll(() => read(AUSWERTUNG)).toContain('Ein Satz.\n@sec-design')
    // The chip stays resolved after the watcher reports the change.
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    await expect(chips(page)).toHaveText(['Abschnitt 2'])
    await expect(chips(page).first()).not.toHaveClass(/missing/)
  } finally {
    await app.close()
  }
})

test('@ offers the targets next to the works, and Enter writes the label', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('Vgl. @tab')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu).toBeVisible()
    await expect(menu).toContainText('Tabelle 1')
    // A table is marked as one.
    const table = menu.getByRole('option').filter({ hasText: 'Tabelle 1' })
    await expect(table.locator('.pic svg')).toHaveCount(1)
    // What asks for a reference finds those first.
    await expect(menu.getByRole('option').first()).toContainText('Tabelle 1')
    // Another word goes on with the search, and the first is no citation meanwhile.
    await page.keyboard.type(' wert')
    await expect(table).toHaveCount(1)
    await expect(page.locator('.cm-content .cm-cite')).toHaveCount(0)
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Tabelle 1'])
    await expect.poll(() => read(DESIGN)).toContain('Vgl. @tbl-werte')
  } finally {
    await app.close()
  }
})

test('a lone @ offers what is near, and the row of the rest opens the card of references', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('Vgl. @')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu).toContainText('In der Nähe')
    const more = menu.getByRole('option').filter({ hasText: 'im Querverweis' })
    await expect(menu.locator('li.target')).toHaveCount(4)
    await pastMenuGuard(page)
    await more.click()
    await expect(picker(page)).toBeVisible()
    await expect(search(page)).toBeFocused()
    await expect(search(page)).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect.poll(() => read(DESIGN)).not.toContain('@')
  } finally {
    await app.close()
  }
})

test('clicking a chip opens the card: pick another target, go to the target, or remove it', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('@tbl-werte ')
    await expect(chips(page)).toHaveText(['Tabelle 1'])
    await chips(page).first().click()
    await expect(picker(page)).toBeVisible()
    // The current target stands over the field, and is marked in the list.
    await expect(picker(page).locator('.cm-ref-chosen')).toHaveText('Tabelle 1')
    await expect(listbox(page).locator('.now')).toContainText('Tabelle 1')
    await expect(picker(page).locator('.cm-ref-foot')).toContainText('Werte')
    await search(page).fill('stichprobe')
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Abschnitt 2.1'])
    await expect.poll(() => read(DESIGN)).toContain('@sec-stichprobe')
    expect(await read(DESIGN)).not.toContain('@tbl-werte')

    // Go to the target: the caret moves to the heading.
    await chips(page).first().click()
    await picker(page).getByRole('button', { name: 'Zum Ziel' }).click()
    await expect(picker(page)).toHaveCount(0)
    await page.keyboard.type('ZZ')
    await expect.poll(() => read(DESIGN)).toContain('ZZ== Stichprobe')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')

    // Remove, with the bin or with Backspace pressed twice in the empty field.
    await chips(page).first().click()
    await picker(page).getByRole('button', { name: 'Verweis entfernen' }).click()
    await expect(chips(page)).toHaveCount(0)
    await page.keyboard.type(' @tbl-werte ')
    await chips(page).first().click()
    await page.keyboard.press('Backspace')
    await expect(picker(page).locator('.cm-ref-chosen')).toHaveClass(/armed/)
    await expect(chips(page)).toHaveCount(1)
    await page.keyboard.press('Backspace')
    await expect(chips(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('Backspace next to a chip selects it first, and a second press deletes it', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type('@tbl-werte')
    await page.keyboard.type(' ')
    await page.keyboard.press('Backspace') // the space
    await page.keyboard.press('Backspace') // selects the chip
    await expect(chips(page).first()).toHaveClass(/selected/)
    await page.keyboard.press('Backspace')
    await expect(chips(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a tab for each kind narrows the list, the counts follow the words, and Tab goes from tab to tab', async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await tool(page).click()
    await expect(picker(page)).toBeVisible()
    await expect(picker(page).getByRole('tab')).toHaveText([
      'Alle',
      /^Abschnitte\s*4$/,
      /^Abbildungen\s*0$/,
      /^Tabellen\s*1$/,
      /^Formeln\s*1$/,
      /^Listings\s*0$/,
    ])
    await expect(tab(page, 'Alle')).toHaveAttribute('aria-selected', 'true')
    // Every row that is no heading has a picture of what it is.
    await expect(rows(page).filter({ hasText: 'Tabelle 1' }).locator('.pic svg')).toHaveCount(1)

    await tab(page, 'Tabellen').click()
    await expect(rows(page)).toHaveText([/Tabelle 1/])
    // The tabs are reached from the field with Tab; Shift+Tab goes back.
    await page.keyboard.press('Tab')
    await expect(tab(page, 'Formeln')).toHaveAttribute('aria-selected', 'true')
    await expect(rows(page)).toHaveText([/Gleichung \(1\)/])
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(tab(page, 'Abbildungen')).toHaveAttribute('aria-selected', 'true')
    await expect(rows(page)).toHaveCount(0)

    // Words with a slip of the keys find what they mean, and a tab without it says where it is.
    await search(page).fill('stichprbe')
    await expect(picker(page).locator('.cm-ref-none')).toContainText('Unter Abbildungen nichts')
    await expect(tab(page, 'Abschnitte')).toContainText('1')
    await picker(page)
      .getByRole('button', { name: /Abschnitte \(1\)/ })
      .click()
    await expect(rows(page)).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(chips(page)).toHaveText(['Abschnitt 2.1'])
  } finally {
    await app.close()
  }
})

test(
  'hovering a reference shows the heading it points at, or the caption of a figure or table',
  POINTER,
  async () => {
    const { app, page } = await open()
    try {
      await caretAtEnd(page)
      await page.keyboard.type(' Siehe @sec-stichprobe und @tbl-werte und @fig-fehlt später.')
      const tip = page.locator('.cm-chip-tooltip')
      await expect(chips(page)).toHaveCount(3)
      await chips(page).nth(0).hover()
      await expect(tip).toBeVisible()
      await expect(tip).toContainText('Abschnitt 2.1')
      await expect(tip).toContainText('Stichprobe')
      await page.mouse.move(0, 0)
      await expect(tip).toHaveCount(0)
      await chips(page).nth(1).hover()
      await expect(tip).toContainText('Tabelle 1')
      await expect(tip).toContainText('Werte')
      await page.mouse.move(0, 0)
      await chips(page).nth(2).hover()
      await expect(tip).toContainText('„fig-fehlt“ gibt es nicht')
    } finally {
      await app.close()
    }
  },
)

test('a chip that has to be scrolled into view still shows its tooltip', POINTER, async () => {
  const { app, page } = await open()
  try {
    await caretAtEnd(page)
    await page.keyboard.type(' Siehe @tbl-werte später.')
    // A short window, at the top of the sheet: the chip is below its edge, and hovering scrolls
    // it into view, whose scroll event comes after the pointer has arrived.
    await page.setViewportSize({ width: 1280, height: 600 })
    await page.locator('.cm-scroller').evaluate((element) => (element.scrollTop = 0))
    await chips(page).last().hover()
    await expect(page.locator('.cm-chip-tooltip')).toContainText('Tabelle 1')
  } finally {
    await app.close()
  }
})

test(
  'a chip drawn again while the pointer rests on it still shows its tooltip, and it goes when the pointer leaves',
  POINTER,
  async () => {
    const { app, page } = await open()
    try {
      // A reference to another sheet's heading, saved: in the first paragraph, so the chip is in view
      // with the heading that is changed below (the end of the sheet is under the window's edge).
      await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      await page.keyboard.type(' Siehe @sec-einleitung dort.')
      await expect.poll(() => read(DESIGN)).toContain('Siehe @sec-einleitung dort.')
      const chip = chips(page).filter({ hasText: 'Abschnitt 1' }).last()
      const tip = page.locator('.cm-chip-tooltip')
      // A changed heading: when its autosave (about a second later) brings the project's targets back,
      // the editor draws the chips again, as new elements. Resting on the chip from just before that,
      // the tooltip must still come, for the chip that is there now.
      await page.locator('.cm-content').click({ position: { x: 4, y: 4 } })
      await page.keyboard.press('End')
      const box = (await chip.boundingBox())!
      const before = await chip.elementHandle()
      await page.keyboard.type(' neu')
      const typed = Date.now()
      // The chip is drawn again about 1,020 ms after the last key (measured): the pointer arrives at
      // 850 ms, so the new element appears during the 350 ms rest, where no mouseenter reaches it.
      await quietFor(page, Math.max(0, 850 - (Date.now() - typed)))
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await expect(tip).toContainText('Einleitung')
      expect(await before!.evaluate((el) => el.isConnected)).toBe(false)
      await page.mouse.move(0, 0)
      await expect(tip).toHaveCount(0)
    } finally {
      await app.close()
    }
  },
)
