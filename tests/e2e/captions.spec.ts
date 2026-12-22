import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createSandbox, launchAt, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
/** A figure, a table and a code block, each once with a caption and once without. */
const SAMPLE = [
  'Text davor.',
  '#figure(\n  rect(width: 60%, height: 2cm),\n  caption: [Ein Bild],\n) <fig-a>',
  '#figure(\n  rect(width: 60%, height: 2cm),\n  caption: [],\n) <fig-b>',
  '#figure(\n  table(\n    columns: 2,\n    [A], [B],\n  ),\n  caption: [Werte],\n) <tbl-a>',
  '#table(\n  columns: 2,\n  [A], [B],\n)',
  '#figure(caption: [Der Mittelwert])[\n```python\nx = 1\n```\n] <lst-a>',
  '```\ny = 2\n```',
  'Siehe @fig-a und @fig-b.',
  '',
].join('\n\n')

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))
const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')

test('the captions of figures, tables and code blocks look the same, with a label once there are words', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const rows = page.locator('.cm-content .cm-caption')
    // The label has its number for what has a caption; what has none (which the export does not
    // number) shows only the place of the words.
    await expect(rows.locator('.cm-caption-label')).toHaveText([
      'Abbildung 1:',
      'Abbildung',
      'Tabelle 1:',
      'Tabelle',
      'Listing 1:',
      'Listing',
    ])
    expect(
      await rows
        .locator('.cm-caption-input')
        .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value)),
    ).toEqual(['Ein Bild', '', 'Werte', '', 'Der Mittelwert', ''])
    // One look: the same face, size, weight and space for all, whatever they stand under.
    const looks = await rows.evaluateAll((els) =>
      els.map((el) => {
        const row = getComputedStyle(el)
        const label = getComputedStyle(el.querySelector('.cm-caption-label')!)
        const input = getComputedStyle(el.querySelector('.cm-caption-input')!)
        return {
          look: [
            row.fontFamily,
            row.fontSize,
            row.lineHeight,
            row.paddingTop,
            label.fontWeight,
            input.fontSize,
          ].join('|'),
          label: label.display === 'none' ? null : label.color,
          empty: el.hasAttribute('data-empty'),
        }
      }),
    )
    expect(new Set(looks.map((l) => l.look)).size).toBe(1)
    expect(looks.map((l) => l.empty)).toEqual([false, true, false, true, false, true])
    // One colour for the labels, and none drawn without a caption.
    expect(new Set(looks.filter((l) => !l.empty).map((l) => l.label)).size).toBe(1)
    expect(looks.map((l) => l.label === null)).toEqual(looks.map((l) => l.empty))
    // The line is centred under what it belongs to: the label and the caption as one.
    const centres = await rows.evaluateAll((els) =>
      els.map((el) => {
        const row = el.getBoundingClientRect()
        const last = el.querySelector('.cm-caption-input')!.getBoundingClientRect()
        const label = el.querySelector('.cm-caption-label')!
        const first = el.hasAttribute('data-empty') ? last : label.getBoundingClientRect()
        return Math.abs((first.left + last.right) / 2 - (row.left + row.right) / 2)
      }),
    )
    for (const off of centres) expect(off).toBeLessThan(2)
  } finally {
    await app.close()
  }
})

test('a caption typed under a bare table makes it a numbered table, and the field keeps the focus', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const row = page.locator('.cm-content .cm-table-caption').nth(1)
    await expect(row.locator('.cm-caption-label')).toHaveText('Tabelle')
    await row.locator('input').click()
    await page.keyboard.type('Zwei Spalten')
    await expect(row.locator('.cm-caption-label')).toHaveText('Tabelle 2:')
    await expect(row.locator('input')).toBeFocused()
    await expect(row.locator('input')).toHaveValue('Zwei Spalten')
    await expect(row).not.toHaveAttribute('data-empty', '')
    await expect.poll(read).toMatch(/caption: \[Zwei Spalten\],\n\) <tbl-[a-z0-9]{6}>/)
  } finally {
    await app.close()
  }
})

test('undo in a caption shows in the field: of a figure, a table and a listing', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const fields = page.locator('.cm-content .cm-caption .cm-caption-input')
    for (const [index, words, source] of [
      [0, 'Ein Bild', 'caption: [Ein Bild]'],
      [2, 'Werte', 'caption: [Werte]'],
      [4, 'Der Mittelwert', 'caption: [Der Mittelwert]'],
    ] as const) {
      const field = fields.nth(index)
      await field.click()
      await field.evaluate((input: HTMLInputElement) =>
        input.setSelectionRange(input.value.length, input.value.length),
      )
      await page.keyboard.type(' neu')
      await expect.poll(read).toContain(source.replace(']', ' neu]'))
      // The step back is the sheet's, and the field that is typed in shows it.
      await page.keyboard.press(`${MOD}+z`)
      await expect.poll(read).toContain(source)
      await expect(field).toHaveValue(words)
      await expect(field).toBeFocused()
      // What is typed next goes on from what the field shows.
      await page.keyboard.type('!')
      await expect.poll(read).toContain(source.replace(']', '!]'))
      await page.keyboard.press(`${MOD}+z`)
      await expect(field).toHaveValue(words)
      await page.keyboard.press(`${MOD}+Shift+z`)
      await expect(field).toHaveValue(`${words}!`)
      await page.keyboard.press(`${MOD}+z`)
      await expect.poll(read).toContain(source)
    }
  } finally {
    await app.close()
  }
})

test('a backslash or a backtick that would take the text after it is held back: in a figure and a listing', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const fields = page.locator('.cm-content .cm-caption .cm-caption-input')
    for (const [index, source] of [
      [0, 'caption: [Ein Bild'],
      [4, 'caption: [Der Mittelwert'],
    ] as const) {
      const field = fields.nth(index)
      await field.click()
      await field.evaluate((input: HTMLInputElement) =>
        input.setSelectionRange(input.value.length, input.value.length),
      )
      // A backslash at the end would escape the closing bracket.
      await page.keyboard.type(' 5\\', { delay: 20 })
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect.poll(read).toContain(`${source} 5]`)
      await page.keyboard.type('\\', { delay: 20 })
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
      await expect.poll(read).toContain(`${source} 5\\\\]`)
      // A lone backtick would open raw text up to the next one in the sheet.
      await page.keyboard.type(' `x', { delay: 20 })
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await page.keyboard.type('`', { delay: 20 })
      await expect(field).not.toHaveAttribute('aria-invalid', 'true')
      await expect.poll(read).toContain(`${source} 5\\\\ \`x\`]`)
    }
    // Everything around them is as it was.
    const text = await read()
    expect(text).toContain('Text davor.')
    expect(text).toContain('```\ny = 2\n```')
    expect(text).toContain('Siehe @fig-a und @fig-b.')
    await expect(page.locator('.cm-content .cm-caption .cm-caption-input')).toHaveCount(6)
  } finally {
    await app.close()
  }
})

test('where nothing can be typed, only what has a caption shows one', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const flow = page.locator('[data-testid=flow]')
    await expect(flow.locator('.cm-caption:visible .cm-caption-label')).toHaveText([
      'Abbildung 1:',
      'Tabelle 1:',
      'Listing 1:',
    ])
    await expect(flow.locator('.cm-caption-input')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('what has no caption has no number: the next one goes on without a gap, and a reference to it names nothing', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const chips = page.locator('.cm-content .cm-xref')
    await expect(chips.nth(0)).toHaveText('Abbildung 1')
    await expect(chips.nth(0)).not.toHaveClass(/missing/)
    await expect(chips.nth(1)).toHaveClass(/missing/)
    // The second figure gets its caption: it is Abbildung 2 now, and the reference finds it.
    const second = page.locator('.cm-content .cm-figure-caption').nth(1)
    await second.locator('input').click()
    await page.keyboard.type('Noch ein Bild')
    await expect(second.locator('.cm-caption-label')).toHaveText('Abbildung 2:')
    await expect(chips.nth(1)).toHaveText('Abbildung 2')
    await expect(chips.nth(1)).not.toHaveClass(/missing/)
    // The first loses its words: the other is Abbildung 1, and nothing is left of the gap.
    const first = page.locator('.cm-content .cm-figure-caption').nth(0)
    await first.locator('input').fill('')
    await expect(first.locator('.cm-caption-label')).toHaveText('Abbildung')
    await expect(second.locator('.cm-caption-label')).toHaveText('Abbildung 1:')
    await expect(chips.nth(0)).toHaveClass(/missing/)
    await expect(chips.nth(1)).toHaveText('Abbildung 1')
  } finally {
    await app.close()
  }
})

const BIB =
  '@book{kant, author = {Immanuel Kant}, title = {Kritik}, year = {1781}}\n' +
  '@book{arendt, author = {Hannah Arendt}, title = {Vita activa}, year = {1960}}\n'
const CITED = [
  'Text davor.',
  '#figure(\n  rect(width: 60%, height: 2cm),\n  caption: [Ein _Bild_ nach @kant[S. 7]],\n) <fig-a>',
  '#figure(\n  table(\n    columns: 2,\n    [A], [B],\n  ),\n  caption: [Werte #[vgl. @kant; anders @arendt]],\n) <tbl-a>',
  '#figure(caption: [Code aus @fehlt, siehe @fig-a])[\n```python\nx = 1\n```\n] <lst-a>',
  '#grid(\n  columns: 2,\n  [#figure(rect(width: 100%, height: 3cm), caption: [Links @arendt]) <fig-c>],\n  [#figure(rect(width: 100%, height: 3cm), caption: [Rechts]) <fig-d>],\n)',
  '',
].join('\n\n')

test('citations and markup in a caption are drawn, and shown as source while it is typed in', async () => {
  const cited = await createSandbox({ [SHEET]: CITED, 'library.bib': BIB })
  const { app, page } = await launchAt(cited, 'methoden/design.typ')
  try {
    const rows = page.locator('.cm-content .cm-caption')
    const drawn = (n: number) => rows.nth(n).locator('.cm-caption-drawn')
    await expect(drawn(0)).toHaveText('Ein Bild nach (Kant 1781, S. 7)')
    await expect(drawn(0).locator('em')).toHaveText('Bild')
    await expect(drawn(0).locator('.cm-cite')).toHaveText('(Kant 1781, S. 7)')
    await expect(drawn(1)).toHaveText('Werte (vgl. Kant 1781; anders Arendt 1960)')
    await expect(drawn(2).locator('.cm-cite.missing')).toHaveText('(fehlt)')
    await expect(drawn(2).locator('.cm-xref')).toHaveText('Abbildung 1')
    await expect(drawn(3)).toHaveText('Links (Arendt 1960)')
    // A caption without markup is its field, as before.
    await expect(drawn(4)).toBeHidden()
    // The line is centred: the field takes no room beside the drawing.
    const off = await rows.nth(0).evaluate((row) => {
      const first = row.querySelector('.cm-caption-label')!.getBoundingClientRect()
      const last = row.querySelector('.cm-caption-drawn')!.getBoundingClientRect()
      const box = row.getBoundingClientRect()
      return Math.abs((first.left + last.right) / 2 - (box.left + box.right) / 2)
    })
    expect(off).toBeLessThan(2)
    if (process.env['CAPTION_SHOT']) await page.screenshot({ path: process.env['CAPTION_SHOT'] })

    // A press on the drawing gives the field, with the caret in front of the citation.
    const field = rows.nth(0).locator('input')
    await drawn(0).locator('.cm-cite').click()
    await expect(field).toBeFocused()
    await expect(drawn(0)).toBeHidden()
    await expect(field).toHaveValue('Ein _Bild_ nach @kant[S. 7]')
    await page.keyboard.type('und ')
    await page.keyboard.press('Enter')
    await expect(drawn(0)).toHaveText('Ein Bild nach und (Kant 1781, S. 7)')
    await expect
      .poll(() => readFile(join(cited.projectDir, SHEET), 'utf8'))
      .toContain('caption: [Ein _Bild_ nach und @kant[S. 7]]')

    // The bibliography changes under the captions.
    await writeFile(join(cited.projectDir, 'library.bib'), BIB.replace('1781', '1787'))
    await expect(drawn(0).locator('.cm-cite')).toHaveText('(Kant 1787, S. 7)')
    await expect(drawn(1)).toContainText('Kant 1787')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
    await rm(cited.base, { recursive: true, force: true })
  }
})
