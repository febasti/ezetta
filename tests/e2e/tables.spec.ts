import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  createSandbox,
  launch,
  launchAt,
  MOD,
  openSheet,
  pastMenuGuard,
  POINTER,
  TYPST,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const TABLE = `#figure(
  table(
    columns: 3,
    align: (left, right, right),
    table.header[Gruppe][n][Anteil],
    [A], [12], [40 %],
    [B], [18], [60 %],
  ),
  caption: [Stichprobe nach Gruppe],
) <tbl-stichprobe>`
const SAMPLE = `Vor der Tabelle.\n\n${TABLE}\n\nNach der Tabelle.\n`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')

async function open(content?: string) {
  if (content !== undefined) {
    await rm(sandbox.base, { recursive: true, force: true })
    sandbox = await createSandbox({ [SHEET]: content })
  }
  return launchAt(sandbox, 'methoden/design.typ')
}

const block = (page: Page) => page.locator('.cm-content .cm-table-block')
/** The cell of the row and column, counted from 0, header row included. */
const cell = (page: Page, row: number, column: number): Locator =>
  block(page).locator(`[data-row="${row}"][data-column="${column}"]`)
/** The text of the small editor of a cell that is being typed in. */
const field = (page: Page, row: number, column: number): Locator =>
  cell(page, row, column).locator('.cm-table-field .cm-content')
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Tabelle bearbeiten' })
/** The toolbar's two menus; with several rows or columns chosen they say how many. */
const MENUS = { row: /^(\d+ )?Zeilen?$/, column: /^(\d+ )?Spalten?$/ }
const menuButton = (page: Page, menu: keyof typeof MENUS) =>
  toolbar(page).getByRole('button', { name: MENUS[menu] })
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
/** Opens one of the menus and chooses in it. */
async function choose(page: Page, menu: keyof typeof MENUS, name: string): Promise<void> {
  await menuButton(page, menu).click()
  await item(page, name).click()
}

test('draws the table with its number and caption, and the source stays out of sight', async () => {
  const { app, page } = await open()
  try {
    await expect(block(page)).toHaveCount(1)
    await expect(block(page).locator('th')).toHaveText(['Gruppe', 'n', 'Anteil'])
    await expect(block(page).locator('tbody td')).toHaveText(['A', '12', '40 %', 'B', '18', '60 %'])
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle 1:')
    await expect(block(page).locator('.cm-table-caption-input')).toHaveValue(
      'Stichprobe nach Gruppe',
    )
    const text = await page.locator('.cm-content').innerText()
    expect(text).not.toContain('#figure')
    expect(text).not.toContain('table.header')
    // Alignment of the columns.
    await expect(cell(page, 1, 1)).toHaveClass(/align-right/)
    await expect(cell(page, 1, 0)).toHaveClass(/align-left/)
  } finally {
    await app.close()
  }
})

test('a cell is edited in place: only its text changes in the sheet, and the focus stays while typing', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 1).click()
    await expect(field(page, 1, 1)).toBeFocused()
    await expect(field(page, 1, 1)).toHaveText('12')
    await page.keyboard.press(`${MOD}+a`)
    // One key after the other: each one goes into the sheet, the table is redrawn under the
    // field, and the field must keep the focus and the caret.
    await page.keyboard.type('1957', { delay: 40 })
    await expect(field(page, 1, 1)).toBeFocused()
    await expect(field(page, 1, 1)).toHaveText('1957')
    await expect.poll(read).toBe(SAMPLE.replace('[12]', '[1957]'))
    // Typing in the middle keeps the caret where it is.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('_', { delay: 40 })
    await expect(field(page, 1, 1)).toHaveText('19_57')
    await expect.poll(read).toContain('[19_57]')
    await page.keyboard.type('x', { delay: 40 })
    await expect(field(page, 1, 1)).toHaveText('19_x57')
  } finally {
    await app.close()
  }
})

test('typing in a table whose last row is not full writes the table out, and the typing goes on', async () => {
  const { app, page } = await open(
    'Vor der Tabelle.\n\n#table(\n  columns: 2,\n  [A], [B],\n  [C],\n)\n\nNach der Tabelle.\n',
  )
  try {
    await cell(page, 1, 0).click()
    await expect(field(page, 1, 0)).toHaveText('C')
    // The first key writes the whole table, with the cell that was missing; the caret stays
    // behind what was typed, so the next keys add to it.
    await page.keyboard.type('xyz', { delay: 40 })
    await expect(field(page, 1, 0)).toBeFocused()
    await expect(field(page, 1, 0)).toHaveText('Cxyz')
    await expect.poll(read).toContain('[Cxyz], [],')
    // In the middle of the text too.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('_', { delay: 40 })
    await expect(field(page, 1, 0)).toHaveText('Cxy_z')
  } finally {
    await app.close()
  }
})

test('the keyboard moves between cells: Tab, Shift+Tab, Enter, and the arrow keys at the edges', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 0, 0).click()
    await page.keyboard.press('Tab')
    await expect(field(page, 0, 1)).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab') // end of the row: the first cell of the next row
    await expect(field(page, 1, 0)).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(field(page, 0, 2)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(field(page, 1, 2)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(field(page, 0, 2)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    // A cell entered with the keyboard has its text selected. The first arrow key ends the
    // selection, and at the start of the text the next one moves to the cell before.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(field(page, 1, 1)).toBeFocused()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    await expect(field(page, 1, 0)).toBeFocused()
    // Tab out of the last cell leaves the table, with the caret behind it.
    await cell(page, 2, 2).click()
    await page.keyboard.press('Tab')
    await expect(block(page).locator('textarea:visible')).toHaveCount(0)
    await page.keyboard.type('Neu')
    // The caret is on the line below the table.
    await expect.poll(read).toContain(') <tbl-stichprobe>\nNeu\n')
  } finally {
    await app.close()
  }
})

test('undo goes through the sheet: it takes typing back, and the field shows the result', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('Neu', { delay: 40 })
    await expect.poll(read).toContain('[Neu]')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toBe(SAMPLE)
    await expect(field(page, 1, 0)).toHaveText('A')
    await page.keyboard.press(`${MOD}+Shift+z`)
    await expect.poll(read).toContain('[Neu]')
    await expect(field(page, 1, 0)).toHaveText('Neu')
  } finally {
    await app.close()
  }
})

test('brackets that do not match are not written, and the cell says so', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('a [ b')
    await expect(cell(page, 1, 0).locator('.cm-table-field')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(await read()).toBe(SAMPLE)
    await page.keyboard.type(']')
    await expect(cell(page, 1, 0).locator('.cm-table-field')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await expect.poll(read).toContain('[a [ b]]')
  } finally {
    await app.close()
  }
})

const RAW_TABLE = `#figure(
  table(
    columns: 3,
    table.header[Gruppe][n][Anteil],
    [A], [12], [$x^2$],
    [B], [18], [\`code\`],
  ),
  caption: [Stichprobe nach Gruppe],
) <tbl-stichprobe>`
const RAW_SAMPLE = `Vor der Tabelle.\n\n${RAW_TABLE}\n\nNach der Tabelle.\n`

test('code, a formula and a backslash typed into a cell are written only once they fit it', async () => {
  const { app, page } = await open(RAW_SAMPLE)
  try {
    const invalid = cell(page, 1, 0).locator('.cm-table-field')
    // A lone backtick would open raw text up to the backtick of `code` two rows down.
    await cell(page, 1, 0).click()
    await page.keyboard.type(' `a', { delay: 20 })
    await expect(invalid).toHaveAttribute('aria-invalid', 'true')
    expect(await read()).toBe(RAW_SAMPLE)
    await page.keyboard.type('` Z $b', { delay: 20 })
    await expect(invalid).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('[A `a` Z ], [12], [$x^2$],')
    await page.keyboard.type('$ 5\\', { delay: 20 })
    // A backslash at the end would escape the closing bracket.
    await expect(invalid).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('[A `a` Z $b$ 5], [12], [$x^2$],')
    await page.keyboard.type('\\', { delay: 20 })
    await expect(invalid).not.toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('[A `a` Z $b$ 5\\\\], [12], [$x^2$],')
    const text = await read()
    expect(text).toContain('[B], [18], [`code`],')
    await expect(block(page)).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a cell or a caption left while its text is held back keeps the words, the lone sign escaped', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('5 $ je Stück', { delay: 10 })
    await expect(cell(page, 1, 0).locator('.cm-table-field')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    // On to the next cell: what the first held back is written.
    await page.keyboard.press('Tab')
    await expect.poll(read).toContain('[5 \\$ je Stück]')
    await page.keyboard.type('x [ y', { delay: 10 })
    // Out of the table with a press in the text.
    await page.locator('.cm-content > .cm-line', { hasText: 'Nach der Tabelle.' }).click()
    await expect.poll(read).toContain('[x \\[ y]')

    const input = block(page).locator('.cm-table-caption-input')
    await input.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' in $', { delay: 10 })
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('caption: [Stichprobe nach Gruppe in \\$],')
    await expect(block(page)).toHaveCount(1)
    expect(await read()).toContain('Nach der Tabelle.')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a backslash at the end of the caption is held back until it fits', async () => {
  const { app, page } = await open()
  try {
    const input = block(page).locator('.cm-table-caption-input')
    await input.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' 5\\', { delay: 20 })
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('caption: [Stichprobe nach Gruppe 5],')
    await page.keyboard.type('\\', { delay: 20 })
    await expect(input).not.toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('caption: [Stichprobe nach Gruppe 5\\\\],')
    await expect(block(page)).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('the toolbar is centered above the table, which is centered in the text', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 1).click()
    await expect(toolbar(page)).toBeVisible()
    const middle = async (box: () => Promise<{ x: number; width: number } | null>) => {
      const b = (await box())!
      return b.x + b.width / 2
    }
    const text = () => page.locator('.cm-content').first().boundingBox()
    const bar = () => toolbar(page).boundingBox()
    const table = () => block(page).locator('table').first().boundingBox()
    await expect
      .poll(async () => Math.abs((await middle(bar)) - (await middle(text))))
      .toBeLessThan(2)
    expect(Math.abs((await middle(table)) - (await middle(text)))).toBeLessThan(2)
    // It stays above the table.
    expect((await bar())!.y + (await bar())!.height).toBeLessThanOrEqual((await table())!.y)
  } finally {
    await app.close()
  }
})

test('the toolbar changes the structure while a cell is being edited, and the editing goes on', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 1).click()
    await expect(toolbar(page)).toBeVisible()
    await choose(page, 'row', 'Unterhalb einfügen')
    await expect(block(page).locator('tbody tr')).toHaveCount(3)
    await expect(field(page, 2, 1)).toBeFocused() // the new row
    await page.keyboard.type('neu')
    await expect.poll(read).toContain('[], [neu], [],')

    await choose(page, 'column', 'Rechts einfügen')
    await expect(block(page).locator('th')).toHaveCount(4)
    await expect.poll(read).toContain('columns: 4,')
    await expect.poll(read).toContain('align: (left, right, auto, right)')

    // The alignments are radio buttons: the column's own is checked (the new column has none yet),
    // a click chooses one, and a click on the chosen one changes nothing.
    const radio = (name: string) => toolbar(page).getByRole('radio', { name })
    await expect(toolbar(page).getByRole('radiogroup', { name: 'Ausrichtung' })).toBeVisible()
    await expect(radio('Rechtsbündig')).toHaveAttribute('aria-checked', 'false')
    await expect(radio('Zentriert')).toHaveAttribute('aria-checked', 'false')
    await radio('Zentriert').click()
    await expect.poll(read).toContain('align: (left, right, center, right)')
    await expect(radio('Zentriert')).toHaveAttribute('aria-checked', 'true')
    await expect(radio('Rechtsbündig')).toHaveAttribute('aria-checked', 'false')
    await radio('Zentriert').click()
    await expect(radio('Zentriert')).toHaveAttribute('aria-checked', 'true')
    expect(await read()).toContain('align: (left, right, center, right)')

    // What deletes something is red.
    const red = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--color-danger').trim(),
    )
    await expect(toolbar(page).getByRole('button', { name: 'Tabelle entfernen' })).toHaveClass(
      /danger/,
    )
    await menuButton(page, 'row').click()
    await expect(item(page, 'Zeile löschen')).toHaveClass(/danger/)
    await page.keyboard.press('Escape')
    await menuButton(page, 'column').click()
    const color = await item(page, 'Spalte löschen').evaluate((b) => getComputedStyle(b).color)
    const probe = await page.evaluate((c) => {
      const e = document.createElement('i')
      e.style.color = c
      document.body.append(e)
      const v = getComputedStyle(e).color
      e.remove()
      return v
    }, red)
    expect(color).toBe(probe)
    await item(page, 'Spalte löschen').click()
    await expect(block(page).locator('th')).toHaveCount(3)

    await toolbar(page).getByRole('button', { name: 'Kopfzeile' }).click()
    await expect.poll(read).not.toContain('table.header')
    await expect(block(page).locator('th')).toHaveCount(0)
    await choose(page, 'row', 'Zeile löschen')

    // Everything is one step back for undo.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('[], [neu], [],')
  } finally {
    await app.close()
  }
})

test('a table is created from a size, and its first cell is ready to type in', async () => {
  const { app, page } = await open('Ein Absatz.\n')
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.locator('.toolbar').getByRole('button', { name: 'Tabelle', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Tabellengröße' })
    await expect(picker).toBeVisible()
    await picker.getByRole('gridcell', { name: '3 Zeilen × 2 Spalten' }).click()

    await expect(block(page)).toHaveCount(1)
    await expect(block(page).locator('th')).toHaveCount(2)
    await expect(block(page).locator('tbody tr')).toHaveCount(2)
    await expect(field(page, 0, 0)).toBeFocused()
    await page.keyboard.type('Name')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Wert')
    await page.keyboard.press('Tab')
    await page.keyboard.type('x')
    await expect.poll(read).toContain('table.header[Name][Wert],')
    await expect.poll(read).toContain('[x], [],')
    // Without a caption it has no number yet: the word alone stands before the empty field.
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle')
    // The label is the table's id, made when it was placed: random, not a word of any caption.
    await expect.poll(read).toMatch(/\) <tbl-[a-z0-9]{6}>\s*$/)
  } finally {
    await app.close()
  }
})

test('Enter in the last row adds a row, so a table can be typed in without the mouse', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 2, 0).click()
    await page.keyboard.press('Enter')
    await expect(block(page).locator('tbody tr')).toHaveCount(3)
    await expect(field(page, 3, 0)).toBeFocused()
    await page.keyboard.type('C')
    await page.keyboard.press('Tab')
    await page.keyboard.type('7')
    await expect.poll(read).toContain('[C], [7], [],')
  } finally {
    await app.close()
  }
})

test('cells pasted from a spreadsheet fill the table, which grows to hold them', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 2, 1).click()
    await page.evaluate(() => {
      const target = document.activeElement as HTMLTextAreaElement
      const data = new DataTransfer()
      data.setData('text/plain', '1\t2\t3\n4\t5\t6\n')
      target.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
    })
    await expect(block(page).locator('tbody tr')).toHaveCount(3)
    await expect(block(page).locator('th')).toHaveCount(4)
    await expect.poll(read).toContain('[B], [1], [2], [3],')
    await expect.poll(read).toContain('[], [4], [5], [6],')
    await expect(field(page, 2, 1)).toBeFocused()
  } finally {
    await app.close()
  }
})

test('the caption is edited under the table, and an empty one is taken out', async () => {
  const { app, page } = await open()
  try {
    const caption = block(page).locator('.cm-table-caption-input')
    await caption.click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('Neue Beschriftung', { delay: 20 })
    await expect.poll(read).toContain('caption: [Neue Beschriftung],')
    await caption.fill('')
    await expect.poll(read).not.toContain('caption')
    // Without its caption the table has no number: the word alone is left.
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle')
    await caption.fill('Wieder da')
    await expect.poll(read).toContain('caption: [Wieder da],')
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle 1:')
  } finally {
    await app.close()
  }
})

test('a table is atomic: Backspace from the line below selects it, a second press removes it whole', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Nach der Tabelle.').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp') // the empty line below the table
    await page.keyboard.press('Backspace')
    await expect(block(page)).toHaveClass(/selected/)
    expect(await read()).toContain('tbl-stichprobe')
    await page.keyboard.press('Backspace')
    await expect.poll(read).not.toContain('table')
    expect(await read()).toContain('Nach der Tabelle.')
  } finally {
    await app.close()
  }
})

test('markup and citations in a cell are drawn, and a table the grid cannot hold stays source', async () => {
  const { app, page } = await open(
    '#table(columns: 2, [_kursiv_ und *fett*], [Siehe @smith2020], [$x^2$], [b])\n\n#table(columns: 2, [a], [b], table.vline(x: 1))\n',
  )
  try {
    await expect(block(page)).toHaveCount(1)
    await expect(cell(page, 0, 0).locator('em')).toHaveText('kursiv')
    await expect(cell(page, 0, 0).locator('strong')).toHaveText('fett')
    await expect(cell(page, 0, 1).locator('.cm-cite')).toHaveText('smith2020')
    // A formula is a formula: drawn by the compiler, or its source where there is none.
    await expect(cell(page, 1, 0).locator('.cm-math-widget')).toHaveAttribute('aria-label', 'x^2')
    // A bare table has no number and no caption: the word alone stands before the empty field.
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle')
    // The second table has a line between two columns: it stays as source.
    await expect(page.locator('.cm-content')).toContainText('table.vline(x: 1)')
  } finally {
    await app.close()
  }
})

test('a bare table gets its id when a caption makes it a numbered table', async () => {
  const { app, page } = await open('#table(columns: 2, [a], [b])\n')
  try {
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle')
    expect(await read()).not.toContain('<tbl-')
    await cell(page, 0, 0).click()
    await toolbar(page).getByRole('button', { name: 'Beschriftung hinzufügen' }).click()
    // It is a figure now, with its id; its number comes with the words of the caption.
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle')
    await expect.poll(read).toMatch(/\) <tbl-[a-z0-9]{6}>\s*$/)
    // The id is not shown in the text, and it is not written again by later changes.
    const id = /<(tbl-[a-z0-9]{6})>/.exec(await read())![1]!
    await page.keyboard.type('x')
    await expect.poll(async () => (await read()).split(`<${id}>`).length).toBe(2)
  } finally {
    await app.close()
  }
})

test('a caption typed under a bare table stays in its field, after a cell was typed in', async () => {
  const { app, page } = await open('#table(columns: 2, [a], [b])\n')
  const errors = uncaughtErrors(page)
  try {
    await cell(page, 0, 0).click()
    const caption = block(page).locator('.cm-table-caption-input')
    await caption.click()
    // The first letter makes the table a numbered one, and its grid is drawn again: the typing goes
    // on in the caption, not in the cell that was typed in before.
    await page.keyboard.type('Stichprobe')
    await expect(caption).toHaveValue('Stichprobe')
    await expect(caption).toBeFocused()
    await expect.poll(read).toContain('caption: [Stichprobe],')
    expect(await read()).toContain('[a], [b]')
    await expect(toolbar(page)).toBeHidden()
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('tables are numbered across the sheets, in the continuous view too', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    'content/einleitung/einleitung.typ': `${TABLE.replace('tbl-stichprobe', 'tbl-eins')}\n`,
    [SHEET]: `${TABLE}\n`,
  })
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden/design.typ')
    await expect(block(page).locator('.cm-table-number')).toHaveText('Tabelle 2:')
    // The continuous view shows them read-only, and a click opens the sheet.
    await page.locator('[role=treeitem][data-path=""]').first().click()
    await expect(block(page).locator('.cm-table-number')).toHaveText(['Tabelle 1:', 'Tabelle 2:'])
    await expect(block(page).first().locator('textarea')).toHaveCount(0)
    await block(page).nth(1).locator('td').first().click()
    await expect(page.locator('.cm-content .cm-table-block textarea:visible')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

/** A header of two rows with merged cells, a cell over two rows, and a line between two groups. */
const MERGED = `#figure(
  table(
    columns: 5,
    align: (left, right, right, right, right),
    table.header(
      table.cell(rowspan: 2)[Gruppe], table.cell(colspan: 2)[Vorher], table.cell(colspan: 2)[Nachher],
      [M], [SD], [M], [SD],
    ),
    table.cell(rowspan: 2)[Kontrolle], [1,2], [0,4], [1,3], [0,5],
    [1,1], [0,3], [1,2], [0,4],
    table.hline(),
    [Versuch], [1,4], [0,6], [2,3], [0,7],
  ),
  caption: [Mittelwerte],
) <tbl-werte>`

test('merged cells, a header of two rows and a line are drawn, and the keys step over what is covered', async () => {
  const { app, page } = await open(`${MERGED}\n`)
  try {
    await expect(block(page)).toHaveCount(1)
    await expect(block(page).locator('thead tr')).toHaveCount(2)
    await expect(block(page).locator('th')).toHaveCount(7)
    await expect(cell(page, 0, 0)).toHaveAttribute('rowspan', '2')
    await expect(cell(page, 0, 1)).toHaveAttribute('colspan', '2')
    await expect(cell(page, 0, 2)).toHaveCount(0) // covered by "Vorher"
    await expect(cell(page, 2, 0)).toHaveAttribute('rowspan', '2')
    // The line is under the cells that end at it, the merged one too, and is the header's rule: a
    // line the eye tells from the hairline between two rows.
    await expect(block(page).locator('.rule-under')).toHaveCount(5)
    await expect(cell(page, 2, 0)).toHaveClass(/rule-under/)
    const under = (at: Locator) => at.evaluate((e) => getComputedStyle(e).borderBottomColor)
    expect(await under(cell(page, 3, 1))).toBe(await under(cell(page, 1, 1)))
    expect(await under(cell(page, 3, 1))).not.toBe(await under(cell(page, 2, 1)))
    // A merged cell takes the whole width of its columns.
    const wide = (await cell(page, 0, 1).boundingBox())!
    const m = (await cell(page, 1, 1).boundingBox())!
    const sd = (await cell(page, 1, 2).boundingBox())!
    expect(Math.abs(wide.width - (m.width + sd.width))).toBeLessThan(2)

    // Tab goes from "Vorher" to "Nachher" and on to "M": the places they cover are no stops.
    await cell(page, 0, 1).click()
    await page.keyboard.press('Tab')
    await expect(field(page, 0, 3)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(field(page, 1, 1)).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(field(page, 0, 3)).toBeFocused()
    // Down from "Gruppe", which is two rows high, is "Kontrolle"; up from "1,1" beside it too.
    await cell(page, 0, 0).click()
    await page.keyboard.press('ArrowDown')
    await expect(field(page, 2, 0)).toBeFocused()
    await cell(page, 3, 1).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    await expect(field(page, 2, 0)).toBeFocused()

    // The text of a merged cell is typed in place: only it changes.
    await cell(page, 0, 1).click()
    await page.keyboard.type('!')
    await expect
      .poll(read)
      .toContain('table.cell(colspan: 2)[Vorher!], table.cell(colspan: 2)[Nachher],')
    // The cell keeps its ring while it is typed in.
    await expect(cell(page, 0, 1)).toHaveClass(/editing/)
    expect(await read()).toContain('table.cell(rowspan: 2)[Kontrolle], [1,2], [0,4], [1,3], [0,5],')
  } finally {
    await app.close()
  }
})

test('cells chosen with Shift are merged from the toolbar, and a merged cell is split again', async () => {
  const { app, page } = await open()
  try {
    const merge = toolbar(page).getByRole('button', { name: 'Zellen verbinden' })
    const split = toolbar(page).getByRole('button', { name: 'Zelle teilen' })
    await cell(page, 1, 0).click()
    // The two are there only while they can be used.
    await expect(toolbar(page)).toBeVisible()
    await expect(merge).toBeHidden()
    await expect(split).toBeHidden()

    await cell(page, 2, 1).click({ modifiers: ['Shift'] })
    await expect(block(page).locator('.in-range')).toHaveCount(4)
    await expect(field(page, 1, 0)).toBeFocused()
    await expect(merge).toHaveText('Verbinden')
    await merge.click()
    await expect
      .poll(read)
      .toContain('    table.cell(colspan: 2, rowspan: 2)[A 12 B 18], [40 %],\n    [60 %],')
    await expect(cell(page, 1, 0)).toHaveAttribute('colspan', '2')
    await expect(block(page).locator('td')).toHaveCount(3)
    await expect(block(page).locator('.in-range')).toHaveCount(0)
    await expect(field(page, 1, 0)).toBeFocused()
    await expect(field(page, 1, 0)).toHaveText('A 12 B 18')

    await expect(split).toHaveText('Teilen')
    await expect(merge).toBeHidden()
    await split.click()
    await expect.poll(read).toContain('    [A 12 B 18], [], [40 %],\n    [], [], [60 %],')
    await expect(block(page).locator('td')).toHaveCount(6)

    // Each is one step for undo.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('table.cell(colspan: 2, rowspan: 2)[A 12 B 18]')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('[A], [12], [40 %],')

    // A cell of the header and one below it are not one cell: the header ends between them.
    await cell(page, 0, 0).click()
    await cell(page, 1, 0).click({ modifiers: ['Shift'] })
    await expect(block(page).locator('.in-range')).toHaveCount(2)
    await expect(merge).toBeHidden()
  } finally {
    await app.close()
  }
})

test('Shift and the arrow keys choose cells from the edge of the text, and Backspace empties them', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 1).click() // the caret is behind "12"
    await page.keyboard.press('Shift+ArrowLeft') // inside the text: the text is chosen
    await expect(block(page).locator('.in-range')).toHaveCount(0)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(block(page).locator('.in-range')).toHaveCount(2)
    await page.keyboard.press('Shift+ArrowDown')
    await expect(block(page).locator('.in-range')).toHaveCount(4)
    await page.keyboard.press('Shift+ArrowUp')
    await expect(block(page).locator('.in-range')).toHaveCount(2)
    // Escape is the one cell again, and the table is not left.
    await page.keyboard.press('Escape')
    await expect(block(page).locator('.in-range')).toHaveCount(0)
    await expect(field(page, 1, 1)).toBeFocused()

    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('    [A], [], [],\n    [B], [], [],')
    await expect(block(page).locator('.in-range')).toHaveCount(0)
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('[A], [12], [40 %],')
  } finally {
    await app.close()
  }
})

test('dragging from a cell to another chooses the cells between them', POINTER, async () => {
  const { app, page } = await open()
  try {
    const from = (await cell(page, 1, 0).boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    // The cell under the pointer is a field now, which may move the columns a little.
    await expect(field(page, 1, 0)).toBeFocused()
    const to = (await cell(page, 2, 2).boundingBox())!
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
    await expect(block(page).locator('.in-range')).toHaveCount(6)
    await page.mouse.up()
    await expect(block(page).locator('.in-range')).toHaveCount(6)
    await expect(field(page, 1, 0)).toBeFocused()
    // A click on a cell is that cell alone again.
    await cell(page, 2, 2).click()
    await expect(block(page).locator('.in-range')).toHaveCount(0)
    await expect(field(page, 2, 2)).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a row above the header row is a second header row', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 0, 0).click()
    await choose(page, 'row', 'Oberhalb einfügen')
    await expect(block(page).locator('thead tr')).toHaveCount(2)
    await expect
      .poll(read)
      .toContain('    table.header(\n      [], [], [],\n      [Gruppe], [n], [Anteil],\n    ),')
    await expect(field(page, 0, 0)).toBeFocused()
    // A row below the last header row is a row of the text, as before.
    await cell(page, 1, 0).click()
    await choose(page, 'row', 'Unterhalb einfügen')
    await expect(block(page).locator('thead tr')).toHaveCount(2)
    await expect(block(page).locator('tbody tr')).toHaveCount(3)
  } finally {
    await app.close()
  }
})

test('the last row is made the footer, and a row below it is a footer row too', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    const footer = toolbar(page).getByRole('button', { name: 'Fußzeile' })
    await expect(footer).toHaveAttribute('aria-pressed', 'false')
    await footer.click()
    await expect.poll(read).toContain('    [A], [12], [40 %],\n    table.footer[B][18][60 %],')
    await expect(footer).toHaveAttribute('aria-pressed', 'true')
    await expect(block(page).locator('tfoot tr')).toHaveCount(1)
    await expect(field(page, 1, 0)).toBeFocused()
    // The rule above the footer is the header's rule, under the cells of the row before it.
    await expect(block(page).locator('.rule-under')).toHaveCount(3)
    const under = (at: Locator) => at.evaluate((e) => getComputedStyle(e).borderBottomColor)
    expect(await under(cell(page, 1, 1))).toBe(await under(cell(page, 0, 1)))

    // Enter in the last row of the text goes on into the footer, and Enter there leaves the table.
    await page.keyboard.press('Enter')
    await expect(field(page, 2, 0)).toBeFocused()
    // A row above the footer is a row of the text, a row below it one more row of the footer.
    await choose(page, 'row', 'Oberhalb einfügen')
    await expect(block(page).locator('tbody tr')).toHaveCount(2)
    await expect(block(page).locator('tfoot tr')).toHaveCount(1)
    await cell(page, 3, 0).click()
    await choose(page, 'row', 'Unterhalb einfügen')
    await expect(block(page).locator('tfoot tr')).toHaveCount(2)
    await expect
      .poll(read)
      .toContain('    table.footer(\n      [B], [18], [60 %],\n      [], [], [],\n    ),')
    await expect(field(page, 4, 0)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(toolbar(page)).toHaveCount(0)

    await cell(page, 4, 0).click()
    await toolbar(page).getByRole('button', { name: 'Fußzeile' }).click()
    await expect.poll(read).not.toContain('table.footer')
    await expect(block(page).locator('tfoot')).toHaveCount(0)
    await expect(block(page).locator('tbody tr')).toHaveCount(4)
  } finally {
    await app.close()
  }
})

test('a subheading is put above a row, typed in, and made a row of the text again', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 0, 0).click()
    await menuButton(page, 'row').click()
    await expect(item(page, 'Zwischenüberschrift einfügen')).toBeDisabled() // not in the header
    await page.keyboard.press('Escape')
    await cell(page, 2, 1).click()
    await choose(page, 'row', 'Zwischenüberschrift einfügen')
    // One cell over all columns, ready to be typed in.
    await expect(cell(page, 2, 0)).toHaveAttribute('colspan', '3')
    await expect(field(page, 2, 0)).toBeFocused()
    await page.keyboard.type('Kontrolle')
    await expect
      .poll(read)
      .toContain(
        '    [A], [12], [40 %],\n    table.header(level: 2, table.cell(colspan: 3)[Kontrolle]),\n    [B], [18], [60 %],',
      )
    await expect(block(page).locator('tr.subhead')).toHaveCount(1)
    await expect(cell(page, 2, 0)).toHaveCSS('font-style', 'italic')
    // The rule above it is under the cells of the row before.
    await expect(cell(page, 1, 0)).toHaveClass(/rule-under/)
    // A subheading and the rows beside it are not merged.
    await cell(page, 3, 0).click({ modifiers: ['Shift'] })
    await expect(toolbar(page).getByRole('button', { name: 'Zellen verbinden' })).toBeHidden()

    await cell(page, 2, 0).click()
    await choose(page, 'row', 'Als gewöhnliche Zeile')
    await expect.poll(read).not.toContain('level: 2')
    await expect.poll(read).toContain('    table.cell(colspan: 3)[Kontrolle],\n')
    await expect(block(page).locator('tr.subhead')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

const PARTS = `#figure(
  table(
    columns: 3,
    table.header[Gruppe][n][Anteil],
    table.header(level: 2, table.cell(colspan: 3)[Übung]),
    [A], [12], [40 %],
    table.footer[Summe][12][40 %],
  ),
  caption: [Teilnehmende],
) <tbl-teile>`

test('a footer and a subheading written in the sheet are drawn as parts of the table', async () => {
  const { app, page } = await open(`${PARTS}\n`)
  try {
    await expect(block(page)).toHaveCount(1)
    await expect(block(page).locator('thead tr')).toHaveCount(1)
    await expect(block(page).locator('tbody tr')).toHaveCount(2)
    await expect(block(page).locator('tfoot tr')).toHaveCount(1)
    await expect(block(page).locator('tr.subhead')).toHaveText('Übung')
    await expect(cell(page, 3, 0)).toHaveText('Summe')
    // Typing in the footer changes only its text.
    await cell(page, 3, 1).click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('13')
    await expect.poll(read).toContain('    table.footer[Summe][13][40 %],')
  } finally {
    await app.close()
  }
})

test('a field beside the header and the footer button sets how many rows they have', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    const headerRows = toolbar(page).getByRole('textbox', { name: 'Anzahl der Kopfzeilen' })
    const footerRows = toolbar(page).getByRole('textbox', { name: 'Anzahl der Fußzeilen' })
    // The field is there while its part is.
    await expect(headerRows).toHaveValue('1')
    await expect(footerRows).toBeHidden()
    // The small button counts one up; the focus stays in the cell.
    await toolbar(page).locator('.k-number').first().getByRole('button', { name: '+' }).click()
    await expect(headerRows).toHaveValue('2')
    await expect(block(page).locator('thead tr')).toHaveCount(2)
    await expect
      .poll(read)
      .toContain(
        '    table.header(\n      [Gruppe], [n], [Anteil],\n      [A], [12], [40 %],\n    ),',
      )
    await expect(field(page, 1, 0)).toBeFocused()
    // A number typed into the field counts at once, and the field keeps the focus.
    await headerRows.click()
    await page.keyboard.type('1')
    await expect(block(page).locator('thead tr')).toHaveCount(1)
    await expect.poll(read).toContain('    table.header[Gruppe][n][Anteil],')
    await expect(headerRows).toBeFocused()
    // Return gives the focus back to the cell.
    await page.keyboard.press('Enter')
    await expect(field(page, 1, 0)).toBeFocused()

    await toolbar(page).getByRole('button', { name: 'Fußzeile' }).click()
    await expect(footerRows).toHaveValue('1')
    // The arrow keys count in the field: up to the rows the header leaves, and no further.
    await footerRows.click()
    await page.keyboard.press('ArrowUp')
    await expect(footerRows).toHaveValue('2')
    await expect(block(page).locator('tfoot tr')).toHaveCount(2)
    await expect(footerRows).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(footerRows).toHaveValue('2')
    await page.keyboard.press('ArrowDown')
    await expect(block(page).locator('tfoot tr')).toHaveCount(1)
    await expect.poll(read).toContain('    table.footer[B][18][60 %],')
    // Turning the footer off takes the field away.
    await page.keyboard.press('Escape')
    await toolbar(page).getByRole('button', { name: 'Fußzeile' }).click()
    await expect(footerRows).toBeHidden()
    await expect.poll(read).not.toContain('table.footer')
  } finally {
    await app.close()
  }
})

test('a click in a cell moves nothing, and shows where the columns end', async () => {
  const { app, page } = await open()
  try {
    const widths = () =>
      block(page)
        .locator('td, th')
        .evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().width))
    const line = (at: Locator) => at.evaluate((e) => getComputedStyle(e).borderLeftColor)
    const before = await widths()
    // At rest the table has no lines between its columns, as most templates print it.
    expect(await line(cell(page, 1, 1))).toBe('rgba(0, 0, 0, 0)')
    await cell(page, 1, 1).click()
    await expect(field(page, 1, 1)).toBeFocused()
    // The field is as wide as its text: the cell keeps its size, and so does every other.
    expect(await widths()).toEqual(before)
    // While a cell is being edited a hairline stands between the columns.
    expect(await line(cell(page, 1, 1))).not.toBe('rgba(0, 0, 0, 0)')
    expect(await line(cell(page, 2, 2))).toBe(await line(cell(page, 1, 1)))
    // At the sides of the table there is none: its words stand on the edges of the text.
    expect(
      await cell(page, 1, 0).evaluate((e) => [
        getComputedStyle(e).borderLeftWidth,
        getComputedStyle(e).paddingLeft,
      ]),
    ).toEqual(['0px', '0px'])
    // The column grows with what is typed, and only then.
    await page.keyboard.type('zwölf Teilnehmende')
    await expect.poll(async () => (await widths())[4]! > before[4]!).toBe(true)
    // An empty cell is still a place to click in.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press('Backspace')
    await cell(page, 2, 2).click()
    await cell(page, 1, 1).click()
    await expect(field(page, 1, 1)).toBeFocused()
    // Leaving the table takes the lines away.
    await page.keyboard.press('Escape')
    await expect.poll(() => line(cell(page, 1, 1))).toBe('rgba(0, 0, 0, 0)')
  } finally {
    await app.close()
  }
})

test('with several cells chosen the toolbar is for all their rows and columns', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 1).click()
    await cell(page, 2, 2).click({ modifiers: ['Shift'] })
    await expect(block(page).locator('.in-range')).toHaveCount(4)
    // The alignment that shows is the one all chosen columns have, and a new one is for all.
    await expect(toolbar(page).getByRole('radio', { name: 'Rechtsbündig' })).toBeChecked()
    await toolbar(page).getByRole('radio', { name: 'Zentriert' }).click()
    await expect.poll(read).toContain('align: (left, center, center),')

    // A new column goes beside the whole of them.
    await cell(page, 1, 1).click()
    await cell(page, 2, 2).click({ modifiers: ['Shift'] })
    await choose(page, 'column', 'Rechts einfügen')
    await expect.poll(read).toContain('    [A], [12], [40 %], [],')
    await expect(field(page, 1, 3)).toBeFocused()

    // Deleting says how much goes, and takes all of it.
    await cell(page, 1, 2).click()
    await cell(page, 2, 3).click({ modifiers: ['Shift'] })
    await expect(menuButton(page, 'column')).toHaveText('2 Spalten')
    await choose(page, 'column', '2 Spalten löschen')
    await expect
      .poll(read)
      .toContain('    table.header[Gruppe][n],\n    [A], [12],\n    [B], [18],')
    // One cell again: the menu is for one column.
    await expect(menuButton(page, 'column')).toHaveText('Spalte')
    await menuButton(page, 'column').click()
    await expect(item(page, 'Spalte löschen')).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(field(page, 1, 1)).toBeFocused()

    await cell(page, 1, 0).click()
    await cell(page, 2, 1).click({ modifiers: ['Shift'] })
    // All columns are chosen: they are not deleted, that is what removing the table is for.
    await menuButton(page, 'column').click()
    await expect(item(page, '2 Spalten löschen')).toBeDisabled()
    // Escape leaves the cells chosen and the caret in its cell.
    await page.keyboard.press('Escape')
    await expect(block(page).locator('.in-range')).toHaveCount(4)
    await expect(field(page, 1, 0)).toBeFocused()
    await choose(page, 'row', '2 Zeilen löschen')
    await expect(block(page).locator('tr')).toHaveCount(1)
    await expect.poll(read).not.toContain('[A]')
    await expect(field(page, 0, 0)).toBeFocused()
    // Undo brings both rows back in one step.
    await page.keyboard.press(`${MOD}+z`)
    await expect(block(page).locator('tr')).toHaveCount(3)
  } finally {
    await app.close()
  }
})

test('a stretched column takes the room the others leave, and the table is as wide as the text', async () => {
  const { app, page } = await open()
  try {
    const width = (at: Locator) => at.evaluate((e) => e.getBoundingClientRect().width)
    const table = block(page).locator('table')
    const room = () => width(block(page))
    await cell(page, 1, 0).click()
    const narrow = [await width(cell(page, 1, 1)), await width(cell(page, 1, 2))]
    expect(await width(table)).toBeLessThan((await room()) - 50)

    await choose(page, 'column', 'Spalte dehnen')
    await expect.poll(read).toContain('    columns: (1fr, auto, auto),')
    await expect(field(page, 1, 0)).toBeFocused()
    // The table is as wide as the text, the other columns as wide as their content, as before.
    expect(Math.abs((await width(table)) - (await room()))).toBeLessThan(1.5)
    expect(Math.abs((await width(cell(page, 1, 1))) - narrow[0]!)).toBeLessThan(1.5)
    expect(Math.abs((await width(cell(page, 1, 2))) - narrow[1]!)).toBeLessThan(1.5)
    expect(await width(cell(page, 1, 0))).toBeGreaterThan(narrow[0]! * 2)

    // Two stretched columns share what is left, half each.
    await cell(page, 1, 1).click()
    await choose(page, 'column', 'Spalte dehnen')
    await expect.poll(read).toContain('    columns: (1fr, 1fr, auto),')
    expect(
      Math.abs((await width(cell(page, 1, 0))) - (await width(cell(page, 1, 1)))),
    ).toBeLessThan(1.5)
    expect(Math.abs((await width(cell(page, 1, 2))) - narrow[1]!)).toBeLessThan(1.5)

    // Both chosen: the menu is for both and says the other way, and without a stretched column the list of widths goes.
    await cell(page, 1, 0).click()
    await cell(page, 2, 1).click({ modifiers: ['Shift'] })
    await choose(page, 'column', 'So breit wie der Inhalt')
    await expect.poll(read).toContain('    columns: 3,')
    await expect.poll(async () => (await width(table)) < (await room()) - 50).toBe(true)
  } finally {
    await app.close()
  }
})

test('widths that are written in the sheet are drawn: shares, and a width of its own', async () => {
  const { app, page } = await open(
    '#table(\n  columns: (1fr, 2fr, 20%),\n  [a], [b], [c],\n  [d], [e], [f],\n)\n',
  )
  try {
    const width = (at: Locator) => at.evaluate((e) => e.getBoundingClientRect().width)
    const all = await width(block(page).locator('table'))
    expect(Math.abs(all - (await width(block(page))))).toBeLessThan(1.5)
    const [a, b, c] = [
      await width(cell(page, 0, 0)),
      await width(cell(page, 0, 1)),
      await width(cell(page, 0, 2)),
    ]
    // The third column has its fifth of the table, the other two share the rest one to two.
    expect(Math.abs(c! / all - 0.2)).toBeLessThan(0.01)
    expect(Math.abs(b! / a! - 2)).toBeLessThan(0.05)
    // A change in the grid keeps the widths as they are written.
    await cell(page, 0, 0).click()
    await choose(page, 'column', 'Rechts einfügen')
    await expect.poll(read).toContain('  columns: (1fr, auto, 2fr, 20%),')
  } finally {
    await app.close()
  }
})

const ELEMENTS = `= Design <sec-design>

#table(
  columns: 2,
  [Siehe @sec-design], [und @fig-fehlt],
  [Code \`mean(x)\`], [ein ::wichtiger:: Wert],
  [$x^2$], [50 \\% davon],
)
`

test('cross-references, code and a highlight in a cell are drawn as in the text', async () => {
  const { app, page } = await open(ELEMENTS)
  try {
    await expect(block(page)).toHaveCount(1)
    // A cross-reference is the chip the text has for it: what the PDF prints.
    await expect(cell(page, 0, 0).locator('.cm-xref')).toHaveText('Abschnitt 2')
    await expect(cell(page, 0, 0)).toHaveText('Siehe Abschnitt 2')
    // One that points at nothing is marked, as in the text.
    await expect(cell(page, 0, 1).locator('.cm-xref.missing')).toHaveText('fig-fehlt')
    await expect(cell(page, 1, 0).locator('code')).toHaveText('mean(x)')
    await expect(cell(page, 1, 0)).toHaveText('Code mean(x)')
    await expect(cell(page, 1, 1).locator('.cm-highlight')).toHaveText('wichtiger')
    await expect(cell(page, 1, 1)).toHaveText('ein wichtiger Wert')
    await expect(cell(page, 2, 1)).toHaveText('50 % davon')
    // The cell that is typed in shows the chip too, and the caret steps over it whole.
    await cell(page, 0, 0).click()
    await expect(field(page, 0, 0).locator('.cm-xref')).toHaveText('Abschnitt 2')
    await expect(field(page, 0, 0)).toHaveText('Siehe Abschnitt 2')
    // The chip follows its target: a heading before this one moves it one section on.
    await page.keyboard.press('Escape')
    await page.locator('.cm-content .cm-line').first().click()
    await page.keyboard.press(`${MOD}+ArrowUp`)
    await page.keyboard.press('Home')
    await page.keyboard.type('= Davor')
    await page.keyboard.press('Enter')
    await expect(cell(page, 0, 0).locator('.cm-xref')).toHaveText('Abschnitt 3')
  } finally {
    await app.close()
  }
})

test('a formula in a cell is drawn by the compiler', async () => {
  test.skip(!TYPST, 'needs the typst command')
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ [SHEET]: ELEMENTS })
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TYPST: TYPST! },
  })
  try {
    const math = cell(page, 2, 0).locator('.cm-math-widget')
    await expect(math.locator('svg')).toBeVisible({ timeout: 20_000 })
    await expect(math).toHaveAttribute('aria-label', 'x^2')
    // A press on it opens its window with its source, and the cell that is typed in draws it too.
    await math.click()
    const editor = page.getByRole('dialog', { name: 'Formel bearbeiten' })
    await expect(editor.getByRole('textbox')).toHaveValue('x^2')
    await page.keyboard.press('Escape')
    await expect(field(page, 2, 0).locator('.cm-math-widget svg')).toBeVisible()
  } finally {
    await app.close()
  }
})

/** A project with one work in its literature, for the citations of a cell. */
async function openWithLibrary(content = SAMPLE) {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: content,
    'library.bib':
      '@article{smith2020, author = {Smith, John}, title = {Eine Studie}, journal = {Zeitschrift}, year = {2020}}\n',
  })
  return launchAt(sandbox, 'methoden/design.typ')
}

test('the tools of the toolbar work in the cell that is being typed in, not at the caret of the text', async () => {
  const { app, page } = await openWithLibrary()
  try {
    const tools = page.locator('.toolbar')
    // A word chosen in a cell is set in italics, and taken out of them again.
    await cell(page, 2, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await tools.getByRole('button', { name: /^Betont/ }).click()
    await expect.poll(read).toContain('    [_B_], [18], [60 %],')
    await expect(field(page, 2, 0)).toBeFocused()
    await tools.getByRole('button', { name: /^Betont/ }).click()
    await expect.poll(read).toContain('    [B], [18], [60 %],')
    // Nothing went to the text before the table, where its caret is.
    await expect.poll(read).toContain('Vor der Tabelle.\n\n#figure(')

    // A tool that has no place in a cell does nothing: no heading somewhere else in the sheet.
    await cell(page, 1, 1).click()
    const before = await read()
    await page.keyboard.press(`${MOD}+Alt+1`)
    await tools
      .getByRole('button', { name: /^Tabelle/ })
      .first()
      .hover()
    expect(await read()).toBe(before)
    await expect(block(page)).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a citation in a cell is a chip while the cell is typed in, with its own card', async () => {
  const { app, page } = await openWithLibrary()
  try {
    const cite = page.getByRole('dialog', { name: 'Beleg bearbeiten' })
    await cell(page, 2, 0).click()
    await page.keyboard.press('End')
    await page.locator('.toolbar').getByRole('button', { name: 'Beleg' }).click()
    await expect(cite).toHaveClass(/window/)
    await page.keyboard.type('smith')
    // The work, and the fixed row for a place that still needs a citation.
    await expect(cite.getByRole('listbox').getByRole('option')).toHaveCount(2)
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('    [B @smith2020], [18], [60 %],')
    // The card goes on with the citation, as in the text: the caret is in the place of its work.
    await expect(cite.locator('.cm-cite-work')).toHaveCount(1)
    await page.keyboard.type('4')
    await expect.poll(read).toContain('    [B @smith2020[S. 4]], [18], [60 %],')
    await page.keyboard.press('Escape')
    await expect(cite).toHaveCount(0)
    // The cell is still typed in, and the citation is its chip, not its source.
    await expect(field(page, 2, 0)).toBeFocused()
    await expect(field(page, 2, 0)).toHaveText(/^B\s*\(?Smith 2020, S\. 4\)?$/)

    // Out of the cell a press on the chip opens its card again, in the cell.
    await page.keyboard.press('Escape')
    await expect(field(page, 2, 0)).toHaveCount(0)
    await cell(page, 2, 0).locator('.cm-cite').click()
    await expect(cite).toBeVisible()
    await expect(cite.locator('.cm-cite-work')).toHaveCount(1)
    await page.keyboard.press('Escape')

    // `@` offers the works in a cell, as in the text.
    await cell(page, 1, 0).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' @smi')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu.getByRole('option')).toHaveCount(1)
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('    [A @smith2020], [12], [40 %],')
    await expect(field(page, 1, 0).locator('.cm-cite')).toHaveCount(1)
    // The card opens at the place of the work, over the table; Enter goes back into the cell.
    await expect(cite).toBeVisible()
    await page.keyboard.type('7')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('    [A @smith2020[S. 7]], [12], [40 %],')
    await expect(field(page, 1, 0)).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a footnote in a cell is a note of the sheet: its mark has the number, and it is written beside the table', async () => {
  const { app, page } = await open(
    `Davor.#footnote[Die erste Notiz.]\n\n${TABLE}\n\nDanach.#footnote[Die letzte Notiz.]\n`,
  )
  try {
    const cards = page.locator('.cm-note-card')
    await expect(cards).toHaveCount(2)
    // The numbers go on from the sheets before this one.
    const marks = page.locator('.cm-content .cm-footnote-marker')
    const first = Number(await marks.first().textContent())
    await cell(page, 1, 0).click()
    await page.keyboard.press('End')
    await page.locator('.toolbar').getByRole('button', { name: 'Fußnote' }).click()
    // The note is written in its card in the margin, like every note, not in the cell.
    const editing = page.locator('.cm-note-card.editing')
    await expect(editing).toBeVisible()
    await page.keyboard.type('Eine Notiz zur Gruppe')
    await expect.poll(read).toContain('    [A#footnote[Eine Notiz zur Gruppe]], [12], [40 %],')
    // It is the second note of the sheet, and the one after the table is the third.
    const mark = cell(page, 1, 0).locator('.cm-footnote-marker')
    await expect(mark).toHaveText(String(first + 1))
    await expect(marks.last()).toHaveText(String(first + 2))
    await expect(cards).toHaveCount(3)
    await expect(cell(page, 1, 0)).toHaveText(`A${first + 1}`)
    // Its card stands beside the row of its mark.
    const markBox = (await mark.boundingBox())!
    const cardBox = (await editing.boundingBox())!
    expect(Math.abs(cardBox.y - markBox.y)).toBeLessThan(30)
    await page.keyboard.press('Escape')
    await expect(editing).toHaveCount(0)
    // The card shows the note's words, as every card does (not "(leer)": the words are in a cell,
    // where the sheet's syntax does not go).
    const card = cards.nth(1)
    await expect(card).toContainText('Eine Notiz zur Gruppe')
    await expect(card).not.toContainText('(leer)')

    // A press on the mark opens the note again, not the cell.
    await mark.click()
    await expect(page.locator('.cm-note-card.editing')).toContainText('Eine Notiz zur Gruppe')
    await expect(field(page, 1, 0)).toHaveCount(0)
    await page.keyboard.press('Escape')

    // A press on the card opens it too, and what is typed there goes on into the cell.
    await card.click()
    await expect(editing).toBeVisible()
    await page.keyboard.type(' und mehr')
    await expect
      .poll(read)
      .toContain('    [A#footnote[Eine Notiz zur Gruppe und mehr]], [12], [40 %],')
    await page.keyboard.press('Escape')
    await expect(card).toContainText('Eine Notiz zur Gruppe und mehr')

    // A second note in another cell, while the first is there: its card is beside its own row
    // at once, also while its cell is the one being typed in.
    await cell(page, 2, 0).click()
    await page.locator('.toolbar').getByRole('button', { name: 'Fußnote' }).click()
    await expect(editing).toBeVisible()
    const second = cell(page, 2, 0).locator('.cm-footnote-marker')
    await expect(second).toHaveText(String(first + 2))
    await expect
      .poll(async () =>
        Math.abs((await editing.boundingBox())!.y - (await second.boundingBox())!.y),
      )
      .toBeLessThan(30)
    await page.keyboard.type('Zweite')
    await expect.poll(read).toContain('    [B#footnote[Zweite]], [18], [60 %],')
    await page.keyboard.press('Escape')
    // The cell with the first note is typed in: its card stays beside it.
    await cell(page, 1, 0).click()
    await expect(field(page, 1, 0)).toBeFocused()
    const inCell = field(page, 1, 0).locator('.cm-footnote-marker')
    await expect
      .poll(async () => Math.abs((await card.boundingBox())!.y - (await inCell.boundingBox())!.y))
      .toBeLessThan(30)
    // The second note goes again, so the rest of the test counts as before.
    await cell(page, 2, 0).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('    [B], [18], [60 %],')
    await page.keyboard.press('Escape')

    // While the cell is typed in, the note is its mark too, and the caret steps over it whole.
    await cell(page, 1, 0).click()
    await expect(field(page, 1, 0).locator('.cm-footnote-marker')).toHaveText(String(first + 1))
    await expect(field(page, 1, 0)).toHaveText(`A${first + 1}`)
    await page.keyboard.press('End')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('    [A], [12], [40 %],')
    await expect(cards).toHaveCount(2)
    await expect(marks.last()).toHaveText(String(first + 1))
    // The focus went from a cell to a note's card several times: leaving the cell must not be
    // told to the sheet's editor while that editor draws the card.
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a cross-reference is picked for a cell and written into it', async () => {
  const { app, page } = await open()
  try {
    await cell(page, 1, 0).click()
    await page.locator('.toolbar').getByRole('button', { name: 'Querverweis', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Querverweis' })
    await expect(picker).toBeVisible()
    // In a cell no line can make room: the card floats over the table.
    await expect(picker).toHaveClass(/window/)
    // The window has the focus now: the cell is left, and its toolbar goes with it.
    await expect(field(page, 1, 0)).toHaveCount(0)
    await expect(toolbar(page)).toHaveCount(0)
    await picker.getByRole('listbox').getByRole('option').first().click()
    await expect(picker).toHaveCount(0)
    await expect.poll(read).toMatch(/ {4}\[A @sec-[a-z0-9-]+\], \[12\], \[40 %\],/)
    await expect(cell(page, 1, 0).locator('.cm-xref')).toHaveCount(1)
    await expect(block(page)).toHaveCount(1)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('End and Home at the end of a cell stay in the cell and do not scroll the sheet away', async () => {
  const long = Array.from({ length: 60 }, (_, i) => `Absatz ${i + 1}.`).join('\n\n')
  const { app, page } = await open(`${TABLE}\n\n${long}\n`)
  try {
    const top = () =>
      page
        .locator('.cm-scroller')
        .first()
        .evaluate((e) => e.scrollTop)
    await cell(page, 1, 0).click()
    const before = await top()
    await page.keyboard.press('End')
    await page.keyboard.press('End')
    await page.keyboard.press('Home')
    await page.keyboard.press('Home')
    await page.keyboard.type('x')
    await expect.poll(read).toContain('    [xA], [12], [40 %],')
    expect(await top()).toBe(before)
    await expect(field(page, 1, 0)).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a formula is put in a cell from the toolbar, drawn there, and opened again by a press on it', async () => {
  const { app, page } = await open()
  try {
    const math = page.getByRole('dialog', { name: 'Formel bearbeiten' })
    await cell(page, 1, 0).click()
    await page.keyboard.press('End')
    // The menu takes the focus while it is open; the cell is still the one the tool works on.
    await page
      .locator('.toolbar')
      .getByRole('button', { name: /^Formel/ })
      .first()
      .click()
    await page.getByRole('menuitem', { name: 'Formel im Text' }).click()
    await expect(math).toBeVisible()
    await page.keyboard.type('a^2')
    await expect.poll(read).toContain('    [A$a^2$], [12], [40 %],')
    // Nothing went to the text before the table, where its caret is.
    await expect.poll(read).toContain('Vor der Tabelle.\n\n#figure(')
    await page.keyboard.press('Escape')
    await expect(math).toHaveCount(0)
    // The cell is still typed in, and the formula is a formula in it, not its source.
    await expect(field(page, 1, 0)).toBeFocused()
    await expect(field(page, 1, 0).locator('.cm-math-widget')).toHaveAttribute('aria-label', /a\^2/)
    await expect(field(page, 1, 0)).not.toContainText('$')

    // Out of the cell a press on the formula opens its card again, in the cell.
    await page.keyboard.press('Escape')
    await expect(field(page, 1, 0)).toHaveCount(0)
    await cell(page, 1, 0).locator('.cm-math-widget').click()
    await expect(math).toBeVisible()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('b_1')
    await expect.poll(read).toContain('    [A$b_1$], [12], [40 %],')
    await page.keyboard.press('Escape')

    // A click in the text leaves the cell.
    await page.locator('.cm-content').first().getByText('Nach der Tabelle.').click()
    await expect(field(page, 1, 0)).toHaveCount(0)
    await expect(cell(page, 1, 0).locator('.cm-math-widget')).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a quote and code are put in a cell, in the text and as a block', async () => {
  const { app, page } = await open()
  try {
    const tools = page.locator('.toolbar')
    // A quote in the text, typed over the cell's text: the sheet holds straight marks, the cell
    // shows the project's.
    await cell(page, 1, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('"')
    await expect.poll(read).toContain('    ["A"], [12], [40 %],')
    await expect(field(page, 1, 0)).toBeFocused()
    await expect(field(page, 1, 0)).toHaveText('„A“')

    // Code in the text.
    await cell(page, 2, 0).click()
    await page.keyboard.press(`${MOD}+a`)
    await tools.getByRole('button', { name: 'Code', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Code im Text' }).click()
    await expect.poll(read).toContain('    [`B`], [18], [60 %],')
    await expect(field(page, 2, 0)).toBeFocused()

    // A code block: Enter is a line of the code and Tab indents it, as in the text; the keys of
    // the table do not take them there.
    await cell(page, 2, 1).click()
    await page.keyboard.press('End')
    await tools.getByRole('button', { name: 'Code', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Codeblock' }).click()
    await expect(field(page, 2, 1)).toBeFocused()
    await page.keyboard.type('if x:')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.type('y = [2]')
    await expect.poll(read).toContain('[18\n\n```\nif x:\n  y = [2]\n```], [60 %],')
    await expect(field(page, 2, 1).locator('.cm-code-block')).not.toHaveCount(0)
    // A block in a cell has no caption field: it is no listing.
    await expect(cell(page, 2, 1).locator('.cm-code-caption')).toHaveCount(0)
    await expect(block(page).locator('tbody tr')).toHaveCount(2)

    // Out of the cell they are drawn as in the text: the marks, the code, the box of the block.
    await page.keyboard.press('Escape')
    await expect(cell(page, 1, 0)).toHaveText('„A“')
    await expect(cell(page, 2, 0).locator('code')).toHaveText('B')
    await expect(cell(page, 2, 1).locator('pre.cm-table-code')).toHaveText('if x:\n  y = [2]')
    await expect(block(page)).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a table in a figure takes two roles from its toolbar: the role is written behind it and named over its corner', async () => {
  const { app, page } = await open()
  try {
    const tag = block(page).locator('.cm-table-role')
    await expect(tag).toBeHidden()
    await cell(page, 1, 0).click()
    // The tool is the role's own name, "Standard" for a table without one.
    const place = toolbar(page).getByRole('button', { name: 'Platzierung' })
    await expect(place).toHaveText('Standard')
    await place.click()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Standard',
      'Text und Rand',
      'Eigene Seite',
    ])
    await expect(page.getByRole('menuitem', { name: 'Standard' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Eigene Seite' }).click()
    await expect.poll(read).toContain(') <tbl-stichprobe> /* #layout: own-page */\n\nNach')
    // The toolbar names the role while the table is worked in; the word over the corner keeps
    // its room and is not drawn.
    await expect(place).toHaveText('Eigene Seite')
    await expect(tag).toHaveText('Eigene Seite')
    await expect(tag.locator('.cm-role-tag')).toBeHidden()
    expect(await page.locator('.cm-content').first().innerText()).not.toMatch(/layout|own-page/)
    // The cell is still the edited one, and what is typed there leaves the role where it is.
    await expect(field(page, 1, 0)).toBeFocused()
    await page.keyboard.type('!')
    await expect.poll(read).toContain('[A!], [12], [40 %],')
    expect(await read()).toContain(') <tbl-stichprobe> /* #layout: own-page */')
    // So does a change of the table's rows.
    await choose(page, 'row', 'Unterhalb einfügen')
    await expect(block(page).locator('tbody tr')).toHaveCount(3)
    await expect.poll(read).toContain(') <tbl-stichprobe> /* #layout: own-page */')
    // The other role, and none again.
    await place.click()
    await expect(page.getByRole('menuitem', { name: 'Eigene Seite' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Text und Rand' }).click()
    await expect.poll(read).toContain('<tbl-stichprobe> /* #layout: text-and-margin */')
    await expect(place).toHaveText('Text und Rand')
    await expect(tag).toHaveText('Text und Rand')
    await place.click()
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Standard' }).click()
    await expect.poll(read).toContain(') <tbl-stichprobe>\n\nNach')
    expect(await read()).not.toContain('layout')
    await expect(tag).toBeHidden()
  } finally {
    await app.close()
  }
})

test('the toolbar stands between the line before and the table, stays in view over a long table, and never hides the cell typed in', async () => {
  const rows = Array.from({ length: 60 }, (_, n) => `    [Zeile ${n}], [${n}], [x],\n`).join('')
  const long = TABLE.replace(/ {4}\[A\][\s\S]*60 %\],\n/, rows)
  const { app, page } = await open(`Vor der Tabelle.\n\n${long}\n\nNach der Tabelle.\n`)
  const box = async (at: Locator) => (await at.boundingBox())!
  const scrolled = (to: 'start' | 'center') =>
    page.evaluate((block) => {
      document.querySelector('.cm-table .editing')!.scrollIntoView({ block })
    }, to)
  try {
    await cell(page, 1, 0).click()
    await expect(toolbar(page)).toBeVisible()
    const line = await box(page.locator('.cm-line', { hasText: 'Vor der Tabelle.' }))
    const bar = await box(toolbar(page))
    expect(bar.y).toBeGreaterThanOrEqual(line.y + line.height - 1)
    expect(bar.y + bar.height).toBeLessThanOrEqual((await box(block(page).locator('table'))).y)

    // In the middle of the table its top is out of view, and the toolbar at the top of the view.
    await cell(page, 40, 0).click()
    await scrolled('center')
    const view = await box(page.locator('main.pane .cm-scroller').first())
    await expect.poll(async () => (await box(toolbar(page))).y - view.y).toBeCloseTo(8, 0)

    // With the cell at the top of the view the toolbar makes way.
    await scrolled('start')
    await expect
      .poll(async () => (await box(toolbar(page))).y - (await box(cell(page, 40, 0))).y)
      .toBeGreaterThan(100)
    await expect(toolbar(page)).toBeInViewport({ ratio: 1 })
  } finally {
    await app.close()
  }
})
