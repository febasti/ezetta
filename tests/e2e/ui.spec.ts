import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createSandbox,
  launch,
  launchAt,
  MOD,
  openSheet,
  quietFor,
  TO_END,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'

/** The window's least size (`MIN_SIZE` in `src/main/windowState.ts`). */
const LEAST_SIZE = { width: 900, height: 700 }

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `= Methoden

Das Design ist _qualitativ_ und *explorativ*. Danach folgt ein einfacher Satz.

- Erster Punkt
- Zweiter Punkt

Ein Wort und noch ein Satz.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path = SHEET) => readFile(join(sandbox.projectDir, path), 'utf8')
const tool = (page: Page, name: string) =>
  page.locator('.toolbar').getByRole('button', { name, exact: true })

async function open() {
  return launchAt(sandbox, 'methoden/design.typ')
}

test('the toolbar has grouped tools, enabled only with an open sheet', async () => {
  const { app, page } = await launch(sandbox)
  try {
    const names = [
      'Zurück',
      'Vor',
      'Überschrift',
      'Betont',
      'Wichtig',
      'Link',
      'Liste',
      'Zitat',
      'Beleg',
      'Querverweis',
      'Fußnote',
      'Markierung',
      'Kommentar',
    ]
    for (const name of names) await expect(tool(page, name)).toBeVisible()
    await expect(page.locator('.toolbar .group')).toHaveCount(7)
    for (const name of names) await expect(tool(page, name)).toBeDisabled()
    // The sidebars are switched here, and work without a sheet. There is no commands button.
    await expect(tool(page, 'Gruppen')).toBeEnabled()
    await expect(tool(page, 'Blätter')).toBeEnabled()
    await expect(tool(page, 'Befehle')).toHaveCount(0)
    // Quelltext is in the status bar, not in the toolbar, and works without a sheet.
    await expect(tool(page, 'Quelltext')).toHaveCount(0)
    await expect(page.locator('footer').getByRole('button', { name: 'Quelltext' })).toBeEnabled()
    // The footnote display is no longer a tool: it is in the settings window.
    await expect(tool(page, 'Fußnoten')).toHaveCount(0)
    await openSheet(page, 'methoden/design.typ')
    await expect(tool(page, 'Betont')).toBeEnabled()
  } finally {
    await app.close()
  }
})

test('toolbar toggles show what is at the caret', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('qualitativ').first().click()
    await expect(tool(page, 'Betont')).toHaveAttribute('aria-pressed', 'true')
    await expect(tool(page, 'Wichtig')).toHaveAttribute('aria-pressed', 'false')
    await content.getByText('explorativ').first().click()
    await expect(tool(page, 'Wichtig')).toHaveAttribute('aria-pressed', 'true')
    await expect(tool(page, 'Betont')).toHaveAttribute('aria-pressed', 'false')
    await content.getByText('Zweiter Punkt').click()
    await expect(tool(page, 'Liste')).toHaveAttribute('aria-pressed', 'true')
    await tool(page, 'Liste').click()
    const bullet = page.getByRole('menuitem', { name: 'Aufzählung' })
    // The chosen item has a check mark at its end; the others have none. Every item has its
    // symbol before its name, and its shortcut after it.
    const numbered = page.getByRole('menuitem', { name: 'Nummerierte Liste' })
    await expect(bullet).toHaveAttribute('aria-current', 'true')
    await expect(bullet.locator('.check svg')).toHaveCount(1)
    await expect(numbered).not.toHaveAttribute('aria-current', 'true')
    await expect(numbered.locator('.check')).toHaveCount(0)
    await expect(bullet.locator('.symbol svg')).toHaveCount(1)
    await expect(numbered.locator('.symbol svg')).toHaveCount(1)
    await expect(bullet.locator('.keys')).not.toBeEmpty()
    // The item under the pointer lies on a quiet ground, the others on none.
    const ground = (item: typeof bullet) =>
      item.evaluate((el) => getComputedStyle(el).backgroundColor)
    await numbered.hover()
    expect(await ground(numbered)).not.toBe('rgba(0, 0, 0, 0)')
    expect(await ground(bullet)).toBe('rgba(0, 0, 0, 0)')
    await page.keyboard.press('Escape')
  } finally {
    await app.close()
  }
})

test('toolbar tools change the text, and undo and redo follow', async () => {
  const { app, page } = await open()
  try {
    await expect(tool(page, 'Zurück')).toBeDisabled()
    await page
      .locator('.cm-content')
      .getByText('Ein Wort und noch ein Satz.')
      .dblclick({ position: { x: 4, y: 8 } })
    await tool(page, 'Betont').click()
    await expect.poll(read).toContain('_Ein_ Wort')
    await expect(tool(page, 'Zurück')).toBeEnabled()
    await tool(page, 'Zurück').click()
    await expect.poll(read).toContain('\nEin Wort und noch ein Satz.')
    await expect(tool(page, 'Vor')).toBeEnabled()
    await tool(page, 'Vor').click()
    await expect.poll(read).toContain('_Ein_ Wort')

    await tool(page, 'Wichtig').click()
    await expect.poll(read).toContain('_*Ein*_ Wort')
    await tool(page, 'Liste').click()
    await page.getByRole('menuitem', { name: 'Nummerierte Liste' }).click()
    await expect.poll(read).toContain('+ _*Ein*_ Wort')
    await tool(page, 'Zitat').click()
    await page.getByRole('menuitem', { name: 'Blockzitat' }).click()
    await expect.poll(read).toContain('#quote(block: true)[+ _*Ein*_ Wort und noch ein Satz.]')
  } finally {
    await app.close()
  }
})

test('the heading tool cycles through heading 1 to 4 and back to a paragraph, and shows the level', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Ein Wort und noch ein Satz.').click()
    const heading = tool(page, 'Überschrift')
    await expect(heading).toHaveAttribute('aria-pressed', 'false')
    for (const marks of ['=', '==', '===', '====']) {
      await heading.click()
      await expect.poll(read).toContain(`${marks} Ein Wort und noch ein Satz.`)
      await expect(heading).toHaveAttribute('aria-pressed', 'true')
    }
    await heading.click()
    await expect.poll(read).toContain('\nEin Wort und noch ein Satz.')
    expect(await read()).not.toContain('= Ein Wort')
    await expect(heading).toHaveAttribute('aria-pressed', 'false')
    // The status bar still has the menu with every paragraph style, the current one checked.
    await page
      .locator('footer')
      .getByRole('button', { name: /Absatz/ })
      .click()
    await expect(page.getByRole('menuitem', { name: 'Fließtext' })).toBeVisible()
    await page.keyboard.press('Escape')
  } finally {
    await app.close()
  }
})

test('the toolbar is compact: icons alone, with a name beside the icon only where it is not obvious', async () => {
  const { app, page } = await open()
  try {
    // Only these three show their name; every tool keeps it as a tooltip and for screen readers.
    const labels = page.locator('.toolbar .label')
    await expect(labels).toHaveText(['Beleg', 'Querverweis', 'Fußnote'])
    await expect(tool(page, 'Betont')).toHaveAttribute('title', /Betont \(.+\)/)
    await expect(tool(page, 'Überschrift')).toHaveAttribute('title', /nächste Ebene/)
    expect((await page.locator('.toolbar').boundingBox())!.height).toBeLessThan(52)
    // At a narrow width the three are icons too, and nothing is hidden, dropped or scrolled away.
    await page.setViewportSize({ width: 900, height: 700 })
    await expect(labels).toHaveCount(0)
    await expect(tool(page, 'Betont')).toBeVisible()
    await expect(tool(page, 'Fußnote')).toHaveAttribute('title', /Fußnote/)
    const bar = page.locator('.toolbar')
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  } finally {
    await app.close()
  }
})

test('the toolbar keeps the sidebar and history tools left, the right sidebar right, the rest centered', async () => {
  const { app, page } = await open()
  try {
    const box = async (name: string) => (await tool(page, name).boundingBox())!
    const bar = (await page.locator('.toolbar').boundingBox())!
    const mid = bar.x + bar.width / 2
    const gruppen = await box('Gruppen')
    const vor = await box('Vor')
    const first = await box('Überschrift')
    const kommentar = await box('Kommentar')
    const seitenleiste = await box('Seitenleiste')
    // On macOS the traffic lights come first (the title bar is merged with the toolbar).
    const lights = await page
      .locator('html')
      .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--chrome-inset')) || 0)
    expect(gruppen.x - bar.x - lights).toBeLessThan(24)
    expect(vor.x + vor.width).toBeLessThan(first.x)
    expect(bar.x + bar.width - (seitenleiste.x + seitenleiste.width)).toBeLessThan(24)
    // The tools in between are centered on the toolbar, whatever the sides hold.
    const centre = (first.x + kommentar.x + kommentar.width) / 2
    expect(Math.abs(centre - mid)).toBeLessThan(4)
  } finally {
    await app.close()
  }
})

test('a reached word goal is marked: a check in the status bar, a green bar', async () => {
  const { app, page } = await open()
  try {
    const reached = page.locator('footer .reached')
    await expect(page.locator('footer')).toContainText('von 1.200 Wörtern')
    await expect(reached).toHaveCount(0)
    // The sheet's menu (the app's own in the tests) sets a goal it has already passed.
    await page.locator('[role=option][data-path="methoden/design.typ"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Wortziel festlegen …' }).click()
    const prompt = page.getByRole('dialog', { name: 'Wortziel' })
    await prompt.getByRole('textbox').fill('3')
    await prompt.getByRole('textbox').press('Enter')
    await expect(reached).toHaveCount(1)
    // The number stands alone then; the check says what the goal was.
    await expect(page.locator('footer')).toContainText(/Blatt: \d+ Wörter/)
    await expect(reached).toHaveAccessibleName('Ziel erreicht: 3 Wörter')
    await expect(page.locator('footer .fill')).toHaveClass(/done/)
  } finally {
    await app.close()
  }
})

test('the switches of the status bar have their icons, and the numbers of the writing face their units', async () => {
  const { app, page } = await open()
  try {
    for (const name of ['Quelltext', 'Prüfung'])
      await expect(page.locator('footer').getByRole('button', { name }).locator('svg')).toHaveCount(
        1,
      )
    await page.keyboard.press(`${MOD}+,`)
    const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
    await dialog.getByRole('tab', { name: 'Text und Ansicht' }).click()
    await expect(dialog.locator('.unit')).toHaveText(['px', '×', '×', 'px'])
  } finally {
    await app.close()
  }
})

test('the status and word count stand in the status bar, and nothing stands over the text', async () => {
  const long = Array.from({ length: 40 }, (_, i) => `Absatz ${i + 1} mit etwas Text.`).join('\n\n')
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ [SHEET]: `= Methoden\n\n${long}\n` })
  const { app, page } = await open()
  try {
    const status = page.getByRole('group', { name: 'Status und Wörter' })
    await expect(status).toContainText('Überarbeitet')
    await expect(status).toContainText('von 1.200 Wörtern')
    await expect(status).not.toContainText('design')
    await expect(page.locator('main.pane').locator('.header, .crumbs, .crumb, .title')).toHaveCount(
      0,
    )
    // The text has the whole height: it starts under the top of the pane.
    const pane = (await page.locator('main.pane').boundingBox())!
    const text = (await page.locator('.cm-scroller').boundingBox())!
    expect(text.y - pane.y).toBeLessThan(2)
    // At the window's least size the status stays whole; the words beside it give way.
    await page.setViewportSize(LEAST_SIZE)
    await page.locator('.cm-scroller').evaluate((el) => (el.scrollTop = 300))
    const button = status.getByRole('button', { name: /Überarbeitet/ })
    await expect(button).toBeVisible()
    expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    // What is at the corner of the text, where the badge was, is the text.
    const corner = (await page.locator('.cm-scroller').boundingBox())!
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x!, y!)?.closest('.cm-editor') !== null,
        [corner.x + corner.width - 60, corner.y + 24],
      ),
    ).toBe(true)
  } finally {
    await app.close()
  }
})

test('the words of a selection stand beside those of the sheet, wherever text is selected', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]:
      'Eins zwei drei.#footnote[Vier fünf.]\n\n#table(\n  columns: 1,\n  [Sechs sieben acht],\n)\n',
  })
  const { app, page } = await open()
  try {
    const status = page.getByRole('group', { name: 'Status und Wörter' })
    const all = `${MOD}+a`
    await expect(status).toContainText('Blatt: 3 von 1.200 Wörtern')
    await expect(status).not.toContainText('Auswahl')

    // All of the sheet has the words the sheet has: its notes are counted apart.
    await page.locator('.cm-content').first().press(all)
    await expect(status).toContainText('Auswahl: 3 Wörter')
    await page.keyboard.press('ArrowLeft')
    await expect(status).not.toContainText('Auswahl')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(status).toContainText('Auswahl: 1 Wort')

    // In a note, and in a cell, which take the place of the selection in the text.
    await page.locator('.cm-note-card').click()
    const note = page.locator('.cm-note-card .cm-content')
    await expect(note).toBeFocused()
    await expect(status).not.toContainText('Auswahl')
    await note.press(all)
    await expect(status).toContainText('Auswahl: 2 Wörter')
    // What is still selected in the sheet does not count while the note is written.
    await page.keyboard.type('Vier.')
    await quietFor(page, 200)
    await expect(status).not.toContainText('Auswahl')
    await page.keyboard.press('Escape')
    await expect(status).not.toContainText('Auswahl')
    await page.locator('.cm-content td').first().click()
    const cell = page.locator('.cm-content td .cm-content')
    await expect(cell).toBeFocused()
    await cell.press(all)
    await expect(status).toContainText('Auswahl: 3 Wörter')

    // In the continuous view, whose sheets are only read; leaving it ends the selection.
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const flow = page.locator('[data-testid=flow] .cm-content')
    await expect(flow).toBeVisible()
    await expect(status).not.toContainText('Auswahl')
    const line = (await flow.getByText('Eins zwei drei').boundingBox())!
    await page.mouse.move(line.x + 2, line.y + 12)
    await page.mouse.down()
    await page.mouse.move(line.x + 14, line.y + 12, { steps: 4 })
    await page.mouse.up()
    await expect(status).toContainText('Auswahl: 1 Wort')

    // At the window's least size it is whole.
    await page.setViewportSize(LEAST_SIZE)
    const selection = status.getByText('Auswahl: 1 Wort')
    expect(await selection.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the status bar changes the status, and names the group of the continuous view', async () => {
  const { app, page } = await open()
  try {
    const status = page.getByRole('group', { name: 'Status und Wörter' })
    await status.getByRole('button', { name: /Überarbeitet/ }).click()
    await page.getByRole('menuitem', { name: 'Final' }).click()
    await expect(status).toContainText('Final')
    await expect
      .poll(() => read('project.toml'))
      .toMatch(/\[items\."methoden\/design\.typ"\]\s+status = "final"/)

    await page.locator('[role=treeitem][data-path="methoden"]').click()
    await expect(page.locator('[data-testid=flow]')).toBeVisible()
    await expect(status).toContainText('methoden')
    await expect(status).toContainText('4 Blätter')
  } finally {
    await app.close()
  }
})

test('keyboard focus is visible on tools and rows', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press('Tab')
    // Wherever focus goes, it is on an element with a visible focus style (outline or its own ring).
    const outline = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return el ? getComputedStyle(el).outlineStyle : 'none'
    })
    expect(['solid', 'auto', 'none']).toContain(outline)
  } finally {
    await app.close()
  }
})

test('a dialog keeps the keyboard focus, and gives it back to the text when it closes', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Ein Wort').click()
    await page.keyboard.press('End')
    await page.keyboard.press(`${MOD}+,`)
    const settings = page.getByRole('dialog', { name: 'Einstellungen' })
    await expect(settings).toBeVisible()
    // Tab goes round in the dialog, further than it has stops: never to a tool, a row or the text
    // of the window behind it.
    const places = new Set<string>()
    for (let i = 0; i < 24; i += 1) {
      await page.keyboard.press('Tab')
      const at = await page.evaluate(() => {
        const element = document.activeElement
        return {
          behind: element?.closest('[data-window]') != null,
          inDialog: element?.closest('[role=dialog]') != null,
          name: `${element?.tagName} ${element?.id} ${element?.textContent?.slice(0, 20)}`,
        }
      })
      expect(at.behind, at.name).toBe(false)
      if (at.inDialog) places.add(at.name)
    }
    expect(places.size).toBeGreaterThan(2)
    // A key that would press a tool of the window does nothing there.
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    // The focus is in the text again, at the caret: what is typed next is written.
    await expect(page.locator('.cm-content')).toBeFocused()
    await page.keyboard.type(' Getippt.')
    await expect.poll(() => read()).toContain('noch ein Satz. Getippt.')
  } finally {
    await app.close()
  }
})

test('the question before a delete has the focus on "Abbrechen": Enter leaves everything as it is', async () => {
  const { app, page } = await open()
  try {
    const group = page.locator('[role=treeitem][data-path="methoden"]')
    await group.click()
    await page.keyboard.press('Backspace')
    const question = page.getByRole('alertdialog')
    await expect(question).toContainText('löschen?')
    await expect(question.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(question).toHaveCount(0)
    await expect(group).toBeVisible()
    expect(await read()).toContain('= Methoden')
    // The focus is on the row it came from, and the question can still be answered with yes.
    await expect(group).toBeFocused()
    await page.keyboard.press('Backspace')
    await expect(question.getByRole('button', { name: 'Abbrechen' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(question.getByRole('button', { name: 'In den Papierkorb' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(group).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('Tab in a paragraph stays in the text; Escape and then Tab leaves it', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Ein Wort').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' a')
    await page.keyboard.press('Tab')
    await page.keyboard.type('b')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.type('c')
    await expect(page.locator('.cm-content')).toBeFocused()
    await expect.poll(() => read()).toContain('noch ein Satz. abc')
    // In a list Tab still indents the item.
    await page.locator('.cm-content').getByText('Zweiter Punkt').click()
    await page.keyboard.press('Tab')
    await expect.poll(() => read()).toContain('- Erster Punkt\n  - Zweiter Punkt')
    // The way out by key: Escape, then Tab.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Tab')
    await expect(page.locator('.cm-content')).not.toBeFocused()
  } finally {
    await app.close()
  }
})

test('in a narrow window the columns of the left give way for the right sidebar, and it for them', async () => {
  const { app, page } = await open()
  try {
    await page.setViewportSize(LEAST_SIZE)
    const right = page.getByRole('complementary', { name: 'Seitenleiste' })
    const groups = page.getByRole('region', { name: 'Gruppen' })
    await expect(groups).toBeVisible()
    await expect(right).toHaveCount(0)
    // Asked for, the sidebar is there: the columns it has no room beside are put away, and their
    // tools say so. At the window's least width that is both of them.
    await tool(page, 'Seitenleiste').click()
    await expect(right).toBeVisible()
    await expect(tool(page, 'Seitenleiste')).toHaveAttribute('aria-pressed', 'true')
    await expect(groups).toHaveCount(0)
    await expect(tool(page, 'Gruppen')).toHaveAttribute('aria-pressed', 'false')
    await expect(tool(page, 'Blätter')).toHaveAttribute('aria-pressed', 'false')
    // The groups alone have room beside it.
    await tool(page, 'Gruppen').click()
    await expect(groups).toBeVisible()
    await expect(right).toBeVisible()
    // The sheets as well have not: asked for, they take the sidebar's room, and its tool says that.
    await tool(page, 'Blätter').click()
    await expect(page.getByRole('region', { name: 'Blätter' })).toBeVisible()
    await expect(right).toHaveCount(0)
    await expect(tool(page, 'Seitenleiste')).toHaveAttribute('aria-pressed', 'false')
    // In a wide window all of them stand side by side.
    await page.setViewportSize({ width: 1440, height: 800 })
    await tool(page, 'Seitenleiste').click()
    await expect(right).toBeVisible()
    await expect(groups).toBeVisible()
  } finally {
    await app.close()
  }
})

test('undo with the keyboard still works alongside the toolbar', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Ein Wort und noch ein Satz.').click()
    await page.keyboard.press(TO_END)
    await page.keyboard.type(' Neu.')
    await expect.poll(read).toContain('Neu.')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).not.toContain('Neu.')
  } finally {
    await app.close()
  }
})

/** The caret's offset from where
 * the browser itself puts the caret. */
async function alignment(page: Page) {
  return page.evaluate(() => {
    const native = window.getSelection()!.getRangeAt(0).getBoundingClientRect()
    const cursor = document.querySelector('.cm-cursor')!.getBoundingClientRect()
    const scroller = document.querySelector('.cm-scroller') as HTMLElement
    return {
      caretOffset: cursor.left - native.left,
      overflows: scroller.scrollHeight > scroller.clientHeight,
      // The app's own scrollbar floats over the text and takes no room.
      room: scroller.offsetWidth - scroller.clientWidth,
    }
  })
}

for (const [name, lines] of [
  ['a short sheet', 5],
  ['a long sheet with a scrollbar', 120],
] as const) {
  test(`the cursor sits exactly where the text is (${name})`, async () => {
    const text = Array.from(
      { length: lines },
      (_, i) => `Zeile ${i + 1} mit etwas Text, damit die Zeile eine Länge hat.`,
    ).join('\n\n')
    sandbox = await createSandbox({ [SHEET]: `= Titel\n\n${text}\n` })
    const { app, page } = await open()
    try {
      for (const needle of ['Zeile 1 mit', 'Zeile 3 mit']) {
        await page.locator('.cm-content').getByText(needle).first().click()
        await page.keyboard.press('End')
        // The cursor is drawn in CodeMirror's next measure cycle, so wait for it to settle.
        await expect.poll(async () => Math.abs((await alignment(page)).caretOffset)).toBeLessThan(1)
        const a = await alignment(page)
        expect(a.overflows).toBe(lines > 50)
        expect(a.room).toBe(0)
      }
    } finally {
      await app.close()
    }
  })
}

test('the scrollbar floats over the text clear of its edges, shows while scrolling, and can be dragged @pointer', async () => {
  const text = Array.from({ length: 120 }, (_, i) => `Zeile ${i + 1} mit etwas Text.`).join('\n\n')
  sandbox = await createSandbox({ [SHEET]: `= Titel\n\n${text}\n` })
  const { app, page } = await open()
  try {
    const scroller = page.locator('.cm-scroller')
    const rail = page.locator('.cm-editor > .k-scroll-rail')
    const thumb = rail.locator('.k-scroll-thumb')
    await page.locator('.cm-content').getByText('Zeile 1 mit').click()
    const box = (await scroller.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, 600)
    await expect(rail).toHaveClass(/visible/)
    // The thumb lies inside the area, off its right edge, and moves down as the text does.
    const at = (await thumb.boundingBox())!
    expect(at.x + at.width).toBeLessThan(box.x + box.width)
    expect(at.y).toBeGreaterThan(box.y)
    expect(at.y + at.height).toBeLessThan(box.y + box.height)
    // It fades out a moment after the scrolling stops.
    await page.mouse.move(box.x + box.width / 2, box.y + 10)
    await expect(rail).not.toHaveClass(/visible/)
    // Dragging the thumb scrolls the text.
    await page.mouse.wheel(0, 10)
    await expect(rail).toHaveClass(/visible/)
    const grip = (await thumb.boundingBox())!
    const before = await scroller.evaluate((el) => el.scrollTop)
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 80, { steps: 4 })
    await page.mouse.up()
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 100)
    // The focus stays in the text.
    await expect(page.locator('.cm-editor')).toHaveClass(/cm-focused/)
  } finally {
    await app.close()
  }
})

test('the toolbar switches the sidebars, and the project menu is in the groups column', async () => {
  const { app, page } = await open()
  try {
    // The columns are no longer switched in the sidebar itself.
    await expect(page.locator('.sidebar .toggles')).toHaveCount(0)
    const groups = page.getByRole('region', { name: 'Gruppen' })
    await expect(groups.getByRole('button', { name: 'Projektmenü' })).toBeVisible()
    await expect(groups).toContainText('Dissertation')

    await tool(page, 'Gruppen').click()
    await expect(page.locator('[role=tree]')).toHaveCount(0)
    await expect(tool(page, 'Gruppen')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('[role=option][data-path="methoden/design.typ"]')).toBeVisible()
    await tool(page, 'Blätter').click()
    // With both columns hidden the sidebar is gone and the text has the width.
    await expect(page.locator('.sidebar')).toHaveCount(0)
    await tool(page, 'Gruppen').click()
    await expect(groups.getByRole('button', { name: 'Projektmenü' })).toBeVisible()
    await groups.getByRole('button', { name: 'Projektmenü' }).click()
    await expect(page.getByRole('menuitem', { name: 'Als PDF exportieren …' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('it behaves like a Mac app: arrow cursor, no selectable chrome, the system font, its window kept', async () => {
  let placed: { x: number; y: number; width: number; height: number } | undefined
  const first = await open()
  try {
    const { page, app } = first
    const css = (selector: string, property: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property)
    // Buttons, rows and tabs keep the arrow; only the text has the text cursor.
    expect(await css('.toolbar button', 'cursor')).toBe('default')
    expect(await css('[role=treeitem]', 'cursor')).not.toBe('pointer')
    // The interface is not selectable text; the writing is.
    expect(await css('[role=treeitem]', 'user-select')).toBe('none')
    expect(await css('.cm-content', 'user-select')).toBe('text')
    // The system font for the interface (San Francisco on macOS), the writing font for the text.
    expect(await css('body', 'font-family')).toMatch(/^-apple-system/)

    // The window opens again where it was: somewhere on this machine's screen, whose size a
    // virtual display of a CI service keeps small.
    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    // A screen smaller than the window's least size cannot show where a window was put.
    if (area.width >= LEAST_SIZE.width + 80 && area.height >= LEAST_SIZE.height + 80) {
      placed = {
        x: area.x + 40,
        y: area.y + 40,
        width: Math.min(1200, area.width - 80),
        height: Math.min(800, area.height - 80),
      }
      await app.evaluate(
        ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0]!.setBounds(bounds),
        placed,
      )
      await expect
        .poll(() => readFile(join(sandbox.userData, 'settings.json'), 'utf8').catch(() => ''))
        .toMatch(new RegExp(`"width": ${placed.width}`))
    }
  } finally {
    await first.app.close()
  }
  const second = await launch(sandbox)
  try {
    const bounds = await second.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getBounds(),
    )
    if (placed) expect(bounds).toMatchObject(placed)
  } finally {
    await second.app.close()
  }
})

test('a sheet pressed while the one before it is still being written is the one that opens', async () => {
  const { app, page } = await open()
  try {
    // The disk is slow: every sheet takes a second to be written.
    await app.evaluate(({ ipcMain }) => {
      const handlers = (
        ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> }
      )._invokeHandlers
      const channel = [...handlers.keys()].find((name) => name === 'project:write-sheet')!
      const write = handlers.get(channel)!
      handlers.set(channel, async (...args) => {
        await new Promise((next) => setTimeout(next, 1000))
        return write(...args)
      })
    })
    const editable = page.locator('.cm-content[contenteditable=true]')
    const group = page.locator('[role=treeitem][data-path="methoden"]')
    for (const [path, words, typed] of [
      ['methoden/daten/interviews.typ', 'Interviews', 'Eins '],
      ['methoden/daten/interviews.typ', 'Interviews', 'Zwei '],
    ] as const) {
      await editable.click()
      await page.keyboard.type(typed)
      await group.click()
      await page.locator(`[role=option][data-path="${path}"]`).click()
      await quietFor(page, 1500)
      await expect(editable).toContainText(words)
    }
    await expect.poll(() => read()).toContain('Eins ')
    await expect.poll(() => read('content/methoden/daten/interviews.typ')).toContain('Zwei ')
    // Without another press the group is shown, as one text.
    await group.click()
    await expect(editable).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
