import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  AUTOSAVE_SETTLE_MS,
  createSandbox,
  launch,
  MOD,
  TO_END,
  POINTER,
  quietFor,
} from './helpers'
import type { Sandbox } from './helpers'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox()
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const group = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`)
const row = (page: Page, path: string) => page.locator(`[role=option][data-path="${path}"]`)
const read = (path: string) => readFile(join(sandbox.projectDir, path), 'utf8')

async function openSheet(page: Page, groupPath: string, sheetPath: string): Promise<void> {
  await group(page, groupPath).click()
  await row(page, sheetPath).click()
  await expect(page.locator('.cm-content')).toBeVisible()
}

test('opens a project whose sheet ends inside notes that are not closed', async () => {
  // The word count once looped forever on text like this, and the project never opened.
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/design.typ'),
    'Ein Satz #footnote[Notiz #emph[',
  )
  const { app, page } = await launch(sandbox)
  try {
    await expect(group(page, 'methoden')).toBeVisible()
    await openSheet(page, 'methoden', 'methoden/design.typ')
    await expect(page.locator('.cm-content')).toContainText('Ein Satz')
  } finally {
    await app.close()
  }
})

test('opens the last project with groups, sheets, status, counts, and export marks', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await expect(group(page, 'methoden')).toBeVisible()
    await expect(group(page, 'methoden/daten')).toBeVisible()
    // A folder that was marked "not in the export" is in the material, under its own heading.
    const material = page.getByRole('group', { name: 'Material' })
    await expect(material.locator('[role=treeitem][data-path=":material/notizen"]')).toBeVisible()
    await expect(group(page, 'notizen')).toHaveCount(0)
    await group(page, 'methoden').click()
    await expect(row(page, 'methoden/design.typ')).toContainText('Design')
    await expect(row(page, 'methoden/design.typ').locator('.dot')).toHaveClass(/revised/)
    await expect(row(page, 'methoden/design.typ')).toContainText('Das Design der Studie')
    await expect(page.getByText('Projekt: 36 von 80.000')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the look of a group is edited in a card beside its row', async () => {
  const { app, page } = await launch(sandbox)
  const card = page.getByRole('dialog', { name: 'Gruppe bearbeiten' })
  const name = card.getByRole('textbox', { name: 'Name' })
  const icon = (path: string) => group(page, path).locator('.folder svg')
  const symbol = (called: string) => card.getByRole('button', { name: called, exact: true })
  const edit = async (path: string) => {
    await group(page, path).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Bearbeiten …' }).click()
    await expect(name).toBeFocused()
  }
  try {
    // Renaming is in the card (and F2 in the row): the menu has one item for all of it.
    await group(page, 'methoden').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Umbenennen' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await edit('methoden')
    // It stands beside the row, which is not covered.
    const [box, row_] = [
      (await card.boundingBox())!,
      (await group(page, 'methoden').boundingBox())!,
    ]
    expect(box.x).toBeGreaterThanOrEqual(row_.x + row_.width)
    expect(Math.abs(box.y - row_.y)).toBeLessThan(20)
    // A few symbols that fit are there at once: its number, what goes with its name, its letter.
    await expect(symbol('Zahl 2')).toBeVisible()
    await expect(symbol('Buchstabe M')).toBeVisible()
    await symbol('Experiment').click()
    await expect(icon('methoden')).toHaveClass(/tabler-icon-flask/)
    await card.getByRole('radio', { name: 'Blau' }).click()
    await expect(card.getByRole('radio', { name: 'Blau' })).toBeChecked()
    await expect(group(page, 'methoden').locator('.folder-icon')).toHaveAttribute(
      'style',
      /--color-tag-blue/,
    )
    await expect.poll(() => read('project.toml')).toMatch(/icon = "flask"\s+color = "blue"/)
    // The suggestions follow the name as it is typed; nothing of it is applied yet.
    await name.fill('Interviews')
    await expect(symbol('Interview')).toBeVisible()

    // All symbols, by kind, with the arrow keys, and searched.
    await expect(symbol('Kompass')).toHaveCount(0)
    await symbol('Alle Symbole').click()
    await card.getByRole('radio', { name: 'Zahlen' }).click()
    await symbol('Zahl 3').click()
    await expect(icon('methoden')).toHaveClass(/tabler-icon-square-number-3/)
    const grid = card.locator('.grid')
    await grid.getByRole('button', { name: 'Zahl 3', exact: true }).press('ArrowRight')
    await expect(grid.getByRole('button', { name: 'Zahl 4', exact: true })).toBeFocused()
    await symbol('Symbol suchen').click()
    await page.keyboard.type('Kompass')
    await expect(grid.getByRole('button')).toHaveCount(1)
    // Escape closes the search first, and the card stays.
    await page.keyboard.press('Escape')
    await expect(card.getByRole('radio', { name: 'Zahlen' })).toBeVisible()
    await expect(symbol('Symbol suchen')).toBeFocused()

    // Return applies the name: the folder is renamed, and keeps its symbol and colour.
    await name.fill('Methodik')
    await name.press('Enter')
    await expect(card).toHaveCount(0)
    await expect(icon('Methodik')).toHaveClass(/tabler-icon-square-number-3/)
    await expect
      .poll(() => read('project.toml'))
      .toMatch(/\[items\.Methodik\]\s+icon = "square-number-3"\s+color = "blue"/)

    // Escape keeps the old name; the plain folder and grey go back to nothing stored.
    await edit('Methodik')
    await name.fill('Anders')
    await symbol('Ordner').click()
    await card.getByRole('radio', { name: 'Grau' }).click()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await expect(group(page, 'Methodik')).toBeFocused()
    await expect(icon('Methodik')).toHaveClass(/tabler-icon-folder\b/)
    await expect.poll(() => read('project.toml')).not.toContain('[items.Methodik]')

    // A press elsewhere applies the name that was typed.
    await edit('Methodik')
    await name.fill('Methode')
    await group(page, 'einleitung').click()
    await expect(card).toHaveCount(0)
    await expect(group(page, 'Methode')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('„Alle Blätter“ has the same card, and a name that is not the project’s', async () => {
  const { app, page } = await launch(sandbox)
  const card = page.getByRole('dialog', { name: '„Alle Blätter“ bearbeiten' })
  const name = card.getByRole('textbox', { name: 'Name' })
  try {
    const title = await page.locator('.project-name').textContent()
    await group(page, '').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Bearbeiten …' }).click()
    await expect(name).toBeFocused()
    await expect(name).toHaveValue('')
    await expect(name).toHaveAttribute('placeholder', 'Alle Blätter')
    await expect(card.getByRole('button', { name: /^Zahl/ })).toHaveCount(0)
    await card.getByRole('button', { name: 'Buch', exact: true }).click()
    await card.getByRole('radio', { name: 'Türkis' }).click()
    await name.fill('Manuskript')
    await name.press('Enter')
    await expect(group(page, '')).toContainText('Manuskript')
    await expect(group(page, '').locator('.folder svg')).toHaveClass(/tabler-icon-book/)
    await expect(page.locator('.project-name')).toHaveText(title!)
    await expect
      .poll(() => read('project.toml'))
      .toMatch(/\[items\.""\]\s+icon = "book"\s+color = "teal"\s+label = "Manuskript"/)
    // F2 leads to it; without a name the row says what it said.
    await group(page, '').press('F2')
    await expect(name).toHaveValue('Manuskript')
    await name.fill('')
    await name.press('Enter')
    await expect(group(page, '')).toContainText('Alle Blätter')
  } finally {
    await app.close()
  }
})

test('typing is saved to disk, and text typed just before quitting is flushed', async () => {
  const { app, page } = await launch(sandbox)
  await openSheet(page, 'methoden', 'methoden/auswertung.typ')
  await page.locator('.cm-content').click()
  await page.keyboard.press(TO_END)
  await page.keyboard.type(' Größe, Äpfel, Übung, Maß.')
  await expect
    .poll(() => read('content/methoden/auswertung.typ'))
    .toBe('Die Auswertung folgt später.\n\n Größe, Äpfel, Übung, Maß.')

  // Quit inside the autosave delay: the flush on close must still write it.
  await page.keyboard.type(' Letzter Satz.')
  await app.close()
  expect(await read('content/methoden/auswertung.typ')).toContain('Letzter Satz.')
})

test('creates a sheet with a generated file name, shown by its first lines, and records order', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'einleitung').click()
    await page.getByRole('button', { name: 'Neues Blatt' }).click()
    // An empty sheet opens, ready to type in, with nothing to name.
    const created = page.locator('[role=option][data-path^="einleitung/s-"]')
    await expect(created).toHaveCount(1)
    await expect(created).toContainText('Leeres Blatt')
    await expect(page.getByRole('textbox', { name: 'Umbenennen' })).toHaveCount(0)
    const path = (await created.getAttribute('data-path'))!
    expect(path).toMatch(/^einleitung\/s-[a-z0-9]{6}\.typ$/)
    expect(await read(`content/${path}`)).toBe('')
    expect(await read('project.toml')).toContain(`"${path.split('/')[1]}"`)
    await expect(page.locator('.cm-content')).toBeFocused()

    // The first lines are the sheet's name in the list: a heading is bold, the text follows.
    await page.keyboard.type('= Forschungsfrage\n\nWas erklärt den Unterschied?')
    await expect(created.locator('.sheet-heading')).toHaveText('Forschungsfrage')
    await expect(created.locator('.sheet-text')).toHaveText('Was erklärt den Unterschied?')
    await expect.poll(() => read(`content/${path}`)).toContain('= Forschungsfrage')
    // There is no way to rename it, and the file keeps its name.
    await created.press('F2')
    await expect(page.getByRole('textbox', { name: 'Umbenennen' })).toHaveCount(0)
    await expect(created).toHaveAttribute('data-path', path)
  } finally {
    await app.close()
  }
})

test('keeps typing in a sheet going to its file when its group is renamed', async () => {
  const { app, page } = await launch(sandbox)
  await openSheet(page, 'methoden', 'methoden/design.typ')
  await group(page, 'methoden').press('F2')
  const input = page.getByRole('textbox', { name: 'Umbenennen' })
  await input.fill('verfahren')
  await input.press('Enter')
  await expect(row(page, 'verfahren/design.typ')).toBeVisible()
  await page.locator('.cm-content').click()
  await page.keyboard.press(TO_END)
  await page.keyboard.type('Nachtrag.')
  await expect.poll(() => read('content/verfahren/design.typ')).toContain('Nachtrag.')
  await app.close()
})

test(
  'moves a sheet into another group by drag and drop, and reorders sheets',
  POINTER,
  async () => {
    const { app, page } = await launch(sandbox)
    try {
      await group(page, 'methoden').click()
      await row(page, 'methoden/auswertung.typ').dragTo(group(page, 'einleitung'))
      await expect(row(page, 'methoden/auswertung.typ')).toHaveCount(0)
      expect(await read('content/einleitung/auswertung.typ')).toContain('Auswertung')
      await expect(group(page, 'einleitung')).toContainText('2')

      // Reorder inside a folder: drop "design" below "interviews"'s section start, i.e. move it to
      // the end of its own folder by dropping it on the lower half of the last row of "daten".
      const interviews = row(page, 'methoden/daten/interviews.typ')
      const box = (await interviews.boundingBox())!
      await row(page, 'methoden/design.typ').dragTo(interviews, {
        targetPosition: { x: box.width / 2, y: 2 },
      })
      // Dropping on a row of another folder moves the sheet into that folder, before that row.
      await expect
        .poll(async () =>
          (await read('project.toml'))
            .match(/^"?methoden\/daten"? = \[([^\]]*)\]/m)?.[1]
            ?.replaceAll(/\s+/g, ' ')
            .trim(),
        )
        .toBe('"design.typ", "interviews.typ", "dokumente.typ"')
      expect(await read('content/methoden/daten/design.typ')).toContain('Design')
    } finally {
      await app.close()
    }
  },
)

test(
  'several sheets dragged together keep their order, below them or above, however they were chosen',
  POINTER,
  async () => {
    for (const name of ['x', 'y', 'z'])
      await writeFile(join(sandbox.projectDir, 'content/einleitung', `${name}.typ`), `${name}\n`)
    const order = async () =>
      (await read('project.toml'))
        .match(/^"?einleitung"? = \[([^\]]*)\]/m)?.[1]
        ?.replaceAll(/\s+/g, ' ')
        .trim()
    // Listed after the sheet that is there (a sheet the project file does not name is put by its name).
    const { app, page } = await launch(sandbox)
    const drop = async (from: string, onto: string, half: 'upper' | 'lower') => {
      const box = (await row(page, onto).boundingBox())!
      await row(page, from).dragTo(row(page, onto), {
        targetPosition: { x: box.width / 2, y: half === 'upper' ? 3 : box.height - 3 },
      })
    }
    try {
      await group(page, 'einleitung').click()
      await expect(row(page, 'einleitung/z.typ')).toBeVisible()
      // The first two, below the last: they go after it, together.
      await row(page, 'einleitung/einleitung.typ').click()
      await row(page, 'einleitung/x.typ').click({ modifiers: ['Shift'] })
      await drop('einleitung/x.typ', 'einleitung/z.typ', 'lower')
      await expect.poll(order).toBe('"y.typ", "z.typ", "einleitung.typ", "x.typ"')
      // The last two, chosen from below, above the first: in the order they were listed.
      await row(page, 'einleitung/x.typ').click()
      await row(page, 'einleitung/einleitung.typ').click({ modifiers: [MOD] })
      await drop('einleitung/einleitung.typ', 'einleitung/y.typ', 'upper')
      await expect.poll(order).toBe('"einleitung.typ", "x.typ", "y.typ", "z.typ"')
    } finally {
      await app.close()
    }
  },
)

/**
 * Holds a drag at a place until the list has caught up: the browser sends the first dragover a
 * moment after the pointer arrives, so the pointer is nudged by a pixel until `ready` holds.
 */
async function holdAt(page: Page, x: number, y: number, ready: () => Promise<void>): Promise<void> {
  let nudge = 0
  await expect(async () => {
    await page.mouse.move(x, y + (nudge++ % 2))
    await ready()
  }).toPass({ timeout: 8000 })
}

/** Picks a row up and moves it a little, so the drag has begun. */
async function pickUp(page: Page, path: string): Promise<void> {
  const box = (await row(page, path).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 12, { steps: 3 })
}

const landing = (page: Page) => page.locator('[role=option].before, [role=option].after')

test('while sheets are dragged, a line shows where they would land, in the gaps and at the end', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    await pickUp(page, 'methoden/design.typ')
    const dokumente = (await row(page, 'methoden/daten/dokumente.typ').boundingBox())!
    const interviews = (await row(page, 'methoden/daten/interviews.typ').boundingBox())!
    const centre = dokumente.x + dokumente.width / 2

    // The sheet being dragged is paler, and a row's upper half marks the place before it.
    await holdAt(page, centre, dokumente.y + 6, () =>
      expect(row(page, 'methoden/daten/dokumente.typ')).toHaveClass(/before/, { timeout: 300 }),
    )
    await expect(row(page, 'methoden/design.typ')).toHaveClass(/dragged/)
    await expect(landing(page)).toHaveCount(1)

    // The gap between two rows belongs to the nearer one: there is a line there, too.
    const gap = (interviews.y + interviews.height + dokumente.y) / 2
    await holdAt(page, centre, gap + 2, () =>
      expect(row(page, 'methoden/daten/dokumente.typ')).toHaveClass(/before/, { timeout: 300 }),
    )
    await holdAt(page, centre, gap - 2, () =>
      expect(row(page, 'methoden/daten/interviews.typ')).toHaveClass(/after/, { timeout: 300 }),
    )
    await expect(landing(page)).toHaveCount(1)

    // Under the last row the sheet would go to the end of the group, and a line says so.
    const last = (await row(page, 'methoden/auswertung.typ').boundingBox())!
    await holdAt(page, centre, last.y + last.height + 40, () =>
      expect(page.locator('.drop-end')).toHaveCount(1, { timeout: 300 }),
    )
    await expect(landing(page)).toHaveCount(0)
    await page.mouse.up()
    await expect(page.locator('.drop-end')).toHaveCount(0)
    await expect(row(page, 'methoden/design.typ')).not.toHaveClass(/dragged/)
    // It went to the end of the group.
    await expect
      .poll(async () =>
        (await read('project.toml'))
          .match(/^"?methoden"? = \[([^\]]*)\]/m)?.[1]
          ?.replaceAll(/\s+/g, ' ')
          .trim(),
      )
      .toBe('"daten", "auswertung.typ", "design.typ"')
  } finally {
    await app.close()
  }
})

test('dropping in the gap between two rows puts the sheet where the line was', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    await pickUp(page, 'methoden/design.typ')
    const interviews = (await row(page, 'methoden/daten/interviews.typ').boundingBox())!
    const dokumente = (await row(page, 'methoden/daten/dokumente.typ').boundingBox())!
    const gap = (interviews.y + interviews.height + dokumente.y) / 2
    await holdAt(page, dokumente.x + dokumente.width / 2, gap - 2, () =>
      expect(row(page, 'methoden/daten/interviews.typ')).toHaveClass(/after/, { timeout: 300 }),
    )
    await page.mouse.up()
    await expect
      .poll(async () =>
        (await read('project.toml'))
          .match(/^"?methoden\/daten"? = \[([^\]]*)\]/m)?.[1]
          ?.replaceAll(/\s+/g, ' ')
          .trim(),
      )
      .toBe('"interviews.typ", "design.typ", "dokumente.typ"')
  } finally {
    await app.close()
  }
})

test('a parent group lists its own sheets and those of all subgroups, with headings', async () => {
  const { app, page } = await launch(sandbox)
  try {
    const paths = () =>
      page
        .locator('[role=option]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-path')))
    await group(page, 'methoden').click()
    await expect
      .poll(paths)
      .toEqual([
        'methoden/design.typ',
        'methoden/daten/interviews.typ',
        'methoden/daten/dokumente.typ',
        'methoden/auswertung.typ',
      ])
    // Headings tell the folders apart: none for the first own sheet, one for the subgroup, one when
    // the group's own sheets continue after it.
    await expect(page.locator('.heading')).toHaveText(['daten', 'methoden'])

    await group(page, '').click()
    // The material is not part of it.
    await expect(page.locator('[role=option]')).toHaveCount(5)
    // Headings are paths relative to the selected group.
    await expect(page.locator('.heading')).toHaveText([
      /^\s*einleitung$/,
      /^\s*methoden$/,
      /^\s*methoden › daten$/,
      /^\s*methoden$/,
    ])

    // A heading jumps into that group.
    await page.locator('.heading', { hasText: 'methoden › daten' }).click()
    await expect
      .poll(paths)
      .toEqual(['methoden/daten/interviews.typ', 'methoden/daten/dokumente.typ'])
    await expect(page.locator('.heading')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

const flowText = (page: Page) => page.locator('[data-testid=flow] .cm-content')

test('selecting a group shows its sheets as one continuous read-only document', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    const flow = flowText(page)
    await expect(flow).toContainText('Das Design der Studie')
    // A separator for each sheet with its word count; the text shows its own headings.
    await expect(page.locator('.cm-sheet-heading')).toHaveCount(4)
    await expect(page.locator('.cm-sheet-heading-meta').first()).toContainText('Wörter')
    // One document, in sheet order, one after the other.
    const text = await flow.innerText()
    const order = ['Das Design', 'Zwölf Interviews', 'Dokumente wurden', 'Die Auswertung']
    expect(order.map((t) => text.indexOf(t))).toEqual(
      [...order.map((t) => text.indexOf(t))].sort((a, b) => a - b),
    )
    expect(order.every((t) => text.includes(t))).toBe(true)
    await expect(page.getByText('4 Blätter · 24 Wörter')).toBeVisible()

    // Read-only: typing changes nothing, on screen or on disk.
    await expect(flow).toHaveAttribute('contenteditable', 'false')
    await flow.press('x').catch(() => undefined)
    await page.keyboard.type('Nope')
    expect(await read('content/methoden/design.typ')).not.toContain('Nope')
    await expect(flow).not.toContainText('Nope')
  } finally {
    await app.close()
  }
})

test('a group in the continuous view leaves out its scrapsheets, a chosen one is shown', async () => {
  const toml = join(sandbox.projectDir, 'project.toml')
  await writeFile(
    toml,
    `${await readFile(toml, 'utf8')}\n[items."methoden/auswertung.typ"]\nexport = false\n`,
  )
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    await expect(flowText(page)).toContainText('Das Design der Studie')
    await expect(page.locator('.cm-sheet-heading')).toHaveCount(3)
    await expect(flowText(page)).not.toContainText('Die Auswertung')
    // Chosen by hand, the scrapsheet is shown.
    await row(page, 'methoden/design.typ').click()
    await row(page, 'methoden/auswertung.typ').click({ modifiers: [MOD] })
    await expect(page.locator('.cm-sheet-heading')).toHaveCount(2)
    await expect(flowText(page)).toContainText('Die Auswertung')
  } finally {
    await app.close()
  }
})

test('clicking into the continuous view opens that sheet with the cursor at the spot', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    await expect(flowText(page)).toContainText('Zwölf Interviews')
    const line = flowText(page).locator('.cm-line', { hasText: 'Zwölf Interviews' })
    const box = (await line.boundingBox())!
    await line.click({ position: { x: box.width - 2, y: box.height / 2 } }) // end of the line
    await expect(page.locator('[data-testid=flow]')).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('Zwölf Interviews wurden geführt.')
    await page.keyboard.type('!')
    await expect
      .poll(() => read('content/methoden/daten/interviews.typ'))
      .toBe('Zwölf Interviews wurden geführt.!\n')
  } finally {
    await app.close()
  }
})

test('selecting several sheets with Cmd shows just those, one sheet alone opens the editor', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    await row(page, 'methoden/design.typ').click()
    await expect(page.locator('[data-testid=flow]')).toHaveCount(0) // a single sheet edits
    await row(page, 'methoden/auswertung.typ').click({ modifiers: [MOD] })
    await expect(page.locator('.cm-sheet-heading')).toHaveCount(2)
    await expect(flowText(page)).not.toContainText('Zwölf Interviews')
    await row(page, 'methoden/design.typ').click({ modifiers: [MOD] }) // deselect one: one left
    await expect(page.locator('[data-testid=flow]')).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung folgt')
  } finally {
    await app.close()
  }
})

test('text typed just before switching to the continuous view is shown in it', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_END)
    await page.keyboard.type(' Frisch getippt.')
    await group(page, 'methoden').click() // within the autosave delay
    await expect(flowText(page)).toContainText('Frisch getippt.')
    expect(await read('content/methoden/auswertung.typ')).toContain('Frisch getippt.')
  } finally {
    await app.close()
  }
})

test('the continuous view follows changes made outside the app', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, '').click()
    await expect(flowText(page)).toContainText('Zwölf Interviews')
    await writeFile(
      join(sandbox.projectDir, 'content/methoden/daten/interviews.typ'),
      'Ganz neu von außen.\n',
    )
    await expect(flowText(page)).toContainText('Ganz neu von außen.')
    await expect(flowText(page)).not.toContainText('Zwölf Interviews')
  } finally {
    await app.close()
  }
})

test('renames the project from the project menu, without renaming its folder', async () => {
  const { app, page } = await launch(sandbox)
  try {
    // The top row stands for all the sheets and has no name of its own to change.
    await expect(group(page, '')).toContainText('Alle Blätter')
    await group(page, '').press('F2')
    await expect(page.getByRole('textbox', { name: 'Umbenennen' })).toHaveCount(0)
    await expect(page.locator('.project-name')).toHaveText('Dissertation')

    await page.locator('.project').click()
    await page.getByRole('menuitem', { name: /Projekt umbenennen/ }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('textbox')).toHaveValue('Dissertation')
    await dialog.getByRole('textbox').fill('Meine Doktorarbeit')
    await dialog.getByRole('textbox').press('Enter')
    await expect(page.locator('.project-name')).toHaveText('Meine Doktorarbeit')
    expect(await read('project.toml')).toContain('title = "Meine Doktorarbeit"')
    expect(await read('content/einleitung/einleitung.typ')).toContain('Einleitung') // nothing moved
  } finally {
    await app.close()
  }
})

test('shows an external change to the open sheet, and external renames as missing plus new', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await writeFile(
      join(sandbox.projectDir, 'content/methoden/auswertung.typ'),
      'Von außen geändert.\n',
    )
    await expect(page.locator('.cm-content')).toContainText('Von außen geändert.')

    await rename(
      join(sandbox.projectDir, 'content/methoden/design.typ'),
      join(sandbox.projectDir, 'content/methoden/entwurf.typ'),
    )
    await expect(row(page, 'methoden/design.typ')).toContainText('Fehlt')
    await expect(row(page, 'methoden/entwurf.typ')).toBeVisible()
    // Relink repairs it and keeps status and position.
    await row(page, 'methoden/design.typ').click({ button: 'right' })
    await page.getByRole('menuitem', { name: /Neu verknüpfen mit „entwurf“/ }).click()
    await expect(row(page, 'methoden/design.typ')).toHaveCount(0)
    await expect(row(page, 'methoden/entwurf.typ').locator('.dot')).toHaveClass(/revised/)
  } finally {
    await app.close()
  }
})

test('warns instead of overwriting when the open sheet has unsaved edits and changes on disk', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await page.locator('.cm-content').click()
    await page.keyboard.type('Meins ')
    await writeFile(join(sandbox.projectDir, 'content/methoden/auswertung.typ'), 'Fremd.\n')
    await expect(page.getByRole('alert')).toContainText('außerhalb der App geändert')
    await page.getByRole('button', { name: 'Neu laden' }).click()
    await expect(page.locator('.cm-content')).toContainText('Fremd.')
    await expect(page.locator('.cm-content')).not.toContainText('Meins')
  } finally {
    await app.close()
  }
})

test('a sheet read again from disk starts a new undo history, by itself and after "Neu laden"', async () => {
  const path = 'content/methoden/auswertung.typ'
  const file = join(sandbox.projectDir, path)
  const content = (page: Page) => page.locator('.cm-content')
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    // Words are typed and deleted again, and saved; then another program writes the file and the
    // editor reads it again.
    const before = await read(path)
    await content(page).locator('.cm-line').first().click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Gestrichen.')
    await expect.poll(() => read(path)).toContain('Gestrichen.')
    for (let i = 0; i < ' Gestrichen.'.length; i += 1) await page.keyboard.press('Backspace')
    await expect.poll(() => read(path)).toBe(before)
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    await writeFile(file, 'Von einem anderen Rechner.\n')
    await expect(content(page)).toHaveText('Von einem anderen Rechner.')
    // Undo has nothing from before to put into the new text (the deleted words came back).
    await content(page).click()
    await page.keyboard.press(`${MOD}+z`)
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    expect(await read(path)).toBe('Von einem anderen Rechner.\n')
    // What is typed now is undone as always.
    await content(page).getByText('Von einem anderen Rechner.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Neu.')
    await expect.poll(() => read(path)).toBe('Von einem anderen Rechner. Neu.\n')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(() => read(path)).toBe('Von einem anderen Rechner.\n')

    // In a conflict the writer gives up their edits for the file's text: they do not come back.
    await page.keyboard.type(' Meins')
    for (let i = 0; i < ' Meins'.length; i += 1) await page.keyboard.press('Backspace')
    await writeFile(file, 'Fremd.\n')
    await expect(page.getByRole('alert')).toContainText('außerhalb der App geändert')
    await page.getByRole('button', { name: 'Neu laden' }).click()
    await expect(content(page)).toHaveText('Fremd.')
    await content(page).click()
    await page.keyboard.press(`${MOD}+z`)
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    await expect(content(page)).toHaveText('Fremd.')
    expect(await read(path)).toBe('Fremd.\n')
  } finally {
    await app.close()
  }
})

test('keeps both versions when the writer moves to another sheet while a conflict is open', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await page.locator('.cm-content').click()
    await page.keyboard.type('Meins ')
    await writeFile(join(sandbox.projectDir, 'content/methoden/auswertung.typ'), 'Fremd.\n')
    await expect(page.getByRole('alert')).toContainText('außerhalb der App geändert')
    // Opening another sheet writes the writer's text, and the other version goes to the trash.
    await row(page, 'methoden/design.typ').click()
    await expect(page.getByRole('status').filter({ hasText: 'im Papierkorb' })).toBeVisible()
    expect(await read('content/methoden/auswertung.typ')).toContain('Meins')
    const names = await readdir(join(sandbox.projectDir, 'content/methoden'))
    expect(names.filter((name) => name.startsWith('auswertung '))).toEqual([]) // not left behind
  } finally {
    await app.close()
  }
})

test('a conflict stays the writer’s to decide while they only look around the sheet or open a dialog', async () => {
  const path = 'content/methoden/auswertung.typ'
  await writeFile(join(sandbox.projectDir, path), '= Auswertung\n\nDie Auswertung folgt später.\n')
  const { app, page } = await launch(sandbox)
  const banner = page.getByRole('alert').filter({ hasText: 'außerhalb der App geändert' })
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await page.locator('.cm-content').getByText('Die Auswertung folgt später.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Meins.')
    await writeFile(join(sandbox.projectDir, path), '= Auswertung\n\nFremd.\n')
    await expect(banner).toBeVisible()
    // The export dialog, then a heading of the same sheet in the Gliederung: neither leaves the sheet.
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await page.getByRole('menuitem', { name: 'Als PDF exportieren …' }).click()
    const exporting = page.getByRole('dialog', { name: 'Export und Vorlagen' })
    await expect(exporting).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(exporting).toHaveCount(0)
    await page.keyboard.press(`${MOD}+3`)
    await page
      .getByRole('region', { name: 'Gliederung' })
      .locator('.outline [role=button]')
      .filter({ hasText: 'Auswertung' })
      .first()
      .click()
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    expect(await read(path)).toBe('= Auswertung\n\nFremd.\n')
    await expect(banner).toBeVisible()
    // The writer decides.
    await page.getByRole('button', { name: 'Meine Version behalten' }).click()
    await expect.poll(() => read(path)).toContain('Meins.')
    await expect(banner).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('text that cannot be saved is not left behind without asking, for another sheet or another view', async () => {
  // A folder that cannot be written: a test of permissions, which Windows does not have this way.
  test.skip(process.platform === 'win32', 'folder permissions')
  const { app, page } = await launch(sandbox)
  const folder = join(sandbox.projectDir, 'content', 'methoden')
  const question = page.getByRole('alertdialog')
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await chmod(folder, 0o555)
    await page.locator('.cm-content').click()
    await page.keyboard.type('Nicht zu sichern. ')
    // Another sheet: the writer is asked, and goes back to the text.
    await row(page, 'methoden/design.typ').click()
    await expect(question).toContainText('konnten nicht gespeichert werden')
    await question.getByRole('button', { name: 'Zurück zum Text' }).click()
    await expect(page.locator('.cm-content')).toContainText('Nicht zu sichern.')
    // Another view (the group's sheets together): asked again.
    await group(page, 'einleitung').click()
    await expect(question).toBeVisible()
    await question.getByRole('button', { name: 'Zurück zum Text' }).click()
    await expect(page.locator('.cm-content')).toContainText('Nicht zu sichern.')
    // Once the folder can be written again, moving on saves the text and asks nothing.
    await chmod(folder, 0o755)
    await row(page, 'methoden/design.typ').click()
    await expect(page.locator('.cm-content')).toContainText('Das Design der Studie')
    await expect(question).toHaveCount(0)
    expect(await read('content/methoden/auswertung.typ')).toContain('Nicht zu sichern.')
  } finally {
    await chmod(folder, 0o755)
    await app.close()
  }
})

test('a save that fails is said over the text with its reason, until one goes through', async () => {
  test.skip(process.platform === 'win32', 'folder permissions')
  const { app, page } = await launch(sandbox)
  const folder = join(sandbox.projectDir, 'content', 'methoden')
  const line = page.locator('[data-save-failed]')
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await expect(line).toHaveCount(0)
    await chmod(folder, 0o555)
    await page.locator('.cm-content').click()
    await page.keyboard.type('Nicht zu sichern. ')
    await expect(line).toContainText('Dieses Blatt konnte nicht gespeichert werden.')
    await expect(line).toContainText('fehlt die Berechtigung')
    // It stays while the saving is tried again and fails again,
    await line.getByRole('button', { name: 'Erneut versuchen' }).click()
    await quietFor(page, 500)
    await expect(line).toBeVisible()
    expect(await read('content/methoden/auswertung.typ')).not.toContain('Nicht zu sichern.')
    // and goes with the save that works.
    await chmod(folder, 0o755)
    await line.getByRole('button', { name: 'Erneut versuchen' }).click()
    await expect(line).toHaveCount(0)
    await expect.poll(() => read('content/methoden/auswertung.typ')).toContain('Nicht zu sichern.')
  } finally {
    await chmod(folder, 0o755)
    await app.close()
  }
})

test('the writer can give up text that cannot be saved, and the sheet on disk stays as it was', async () => {
  test.skip(process.platform === 'win32', 'folder permissions')
  const { app, page } = await launch(sandbox)
  const folder = join(sandbox.projectDir, 'content', 'methoden')
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await chmod(folder, 0o555)
    await page.locator('.cm-content').click()
    await page.keyboard.type('Nicht zu sichern. ')
    await row(page, 'methoden/design.typ').click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Änderungen verwerfen' })
      .click()
    await expect(page.locator('.cm-content')).toContainText('Das Design der Studie')
    await chmod(folder, 0o755)
    // Nothing of it is written later either.
    await page.locator('.cm-content').click()
    await page.keyboard.type('Weiter. ')
    await expect.poll(() => read('content/methoden/design.typ')).toContain('Weiter.')
    expect(await read('content/methoden/auswertung.typ')).toBe('Die Auswertung folgt später.\n')
  } finally {
    await chmod(folder, 0o755)
    await app.close()
  }
})

test('a save never overwrites a file that changed on disk since the editor read it', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    // A save made from the text as it was read, after another program changed the file.
    await writeFile(join(sandbox.projectDir, 'content/methoden/auswertung.typ'), 'Fremd.\n')
    const result = await page.evaluate(() =>
      window.api.project.writeSheet({
        path: 'methoden/auswertung.typ',
        content: 'Alt.',
        base: 0,
      }),
    )
    expect(result).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(await read('content/methoden/auswertung.typ')).toBe('Fremd.\n')
  } finally {
    await app.close()
  }
})

test('asks before closing when text could not be saved, and stays open on "back to the text"', async () => {
  test.skip(process.platform === 'win32', 'a read-only folder needs POSIX permissions')
  const folder = join(sandbox.projectDir, 'content/methoden')
  const { app, page } = await launch(sandbox)
  try {
    // The system dialog cannot be clicked from a test: it is answered here, and the questions kept.
    await app.evaluate(({ dialog }) => {
      const asked: string[] = []
      ;(globalThis as { asked?: string[] }).asked = asked
      ;(globalThis as { answer?: number }).answer = 0
      dialog.showMessageBox = (async (_window: unknown, options: { message: string }) => {
        asked.push(options.message)
        return { response: (globalThis as { answer?: number }).answer ?? 0, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
    })
    const logged: string[] = []
    page.on('console', (message) => logged.push(message.text()))
    await openSheet(page, 'methoden', 'methoden/auswertung.typ')
    await chmod(folder, 0o555) // nothing can be written in the folder now
    await page.locator('.cm-content').click()
    await page.keyboard.type('Verloren? ')
    await expect(page.locator('.save')).toContainText('fehlgeschlagen')
    // The system's reason is in the log.
    expect(logged.some((text) => text.startsWith('[io] EACCES'))).toBe(true)

    const close = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    const asked = () => app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? [])
    await close()
    await expect.poll(asked).toEqual(['Deine letzten Änderungen konnten nicht gespeichert werden.'])
    // "Back to the text": the window stays, and the text is still there to be saved.
    await expect(page.locator('.cm-content')).toContainText('Verloren?')
    await chmod(folder, 0o755)
    await expect.poll(() => read('content/methoden/auswertung.typ')).toContain('Verloren?')
  } finally {
    await chmod(folder, 0o755).catch(() => undefined)
    await app.close()
  }
})

test('survives a broken project.toml without overwriting it', async () => {
  await writeFile(join(sandbox.projectDir, 'project.toml'), '[project\n')
  const { app, page } = await launch(sandbox)
  try {
    await expect(page.getByRole('button', { name: 'Neues Projekt …' })).toBeVisible()
    expect(await read('project.toml')).toBe('[project\n')
  } finally {
    await app.close()
  }
})

test('the welcome screen shows at every start, and the last project reopens only when the writer asks for it', async () => {
  await mkdir(sandbox.userData, { recursive: true })
  const { app, page } = await launch(sandbox, { project: false })
  // The folder dialog is native; drive the same code path through the host with an explicit path.
  const result = await page.evaluate(
    (path) => window.api.project.openRecent({ path }),
    sandbox.projectDir,
  )
  expect(result).toMatchObject({ ok: true })
  expect(await page.evaluate(() => window.api.app.launchBehavior({}))).toMatchObject({
    ok: true,
    value: { reopenLast: false },
  })
  await app.close()

  // The default: the welcome screen, with the project among the recent ones.
  const second = await launch(sandbox, { project: false })
  try {
    await expect(second.page.getByRole('navigation', { name: 'Zuletzt geöffnet' })).toBeVisible()
    await expect(group(second.page, 'methoden')).toHaveCount(0)
    // The writer switches it on in the settings (General tab).
    await second.page.keyboard.press(`${MOD}+,`)
    await second.page.getByRole('radio', { name: 'Letztes Projekt öffnen' }).click()
    await expect
      .poll(() => readFile(join(sandbox.userData, 'settings.json'), 'utf8'))
      .toContain('"reopenLast": true')
  } finally {
    await second.app.close()
  }

  const third = await launch(sandbox, { project: false })
  try {
    await expect(group(third.page, 'methoden')).toBeVisible() // reopened from recent projects
  } finally {
    await third.app.close()
  }
})

test('a sheet that is left out of the export is a scrapsheet in its place, without a status', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, 'methoden').click()
    const sheet = row(page, 'methoden/auswertung.typ')
    await expect(sheet.locator('.dot')).toHaveCount(1)
    await sheet.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Als Notizblatt markieren' }).click()
    // Still in the list of its folder, marked as a scrapsheet, with no status and no status in the menu.
    await expect(sheet).toHaveClass(/scratch/)
    await expect(sheet).toContainText('Notizblatt')
    await expect(sheet.locator('.dot')).toHaveCount(0)
    await sheet.click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: /Status/ })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Als Schreibblatt markieren' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Als Notizblatt markieren' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    // The status bar says so, too, instead of a status.
    await sheet.click()
    const status = page.getByRole('group', { name: 'Status und Wörter' })
    await expect(status).toContainText('Notizblatt')
    await expect(status.getByText('Entwurf')).toHaveCount(0)
    // And back into the export, as a writing sheet.
    await sheet.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Als Schreibblatt markieren' }).click()
    await expect(sheet.locator('.dot')).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a sheet and a group are shown in the file manager from their menus', async () => {
  const shown = join(sandbox.base, 'shown.txt')
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_SHOW: shown } })
  try {
    const show = page.getByRole('menuitem', { name: 'Im Ordner zeigen' })
    await group(page, 'methoden').click({ button: 'right' })
    await show.click()
    await row(page, 'methoden/design.typ').click({ button: 'right' })
    await show.click()
    const lines = async (): Promise<string[]> =>
      (await readFile(shown, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '')
    await expect.poll(async () => (await lines()).length).toBe(2)
    const [folder, file] = await lines()
    expect(folder).toMatch(/^reveal .*[\\/]content[\\/]methoden$/)
    expect(file).toMatch(/^reveal .*[\\/]content[\\/]methoden[\\/]design\.typ$/)
    // The file manager shows one place: several chosen sheets do not offer it.
    await row(page, 'methoden/design.typ').click()
    await row(page, 'methoden/auswertung.typ').click({ modifiers: ['ControlOrMeta'] })
    await row(page, 'methoden/auswertung.typ').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'In den Papierkorb legen' })).toBeVisible()
    await expect(show).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the sheets of an excluded folder are listed with it and not under the whole project', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await group(page, '').click()
    await expect(row(page, ':material/notizen/ideen.typ')).toHaveCount(0)
    await group(page, ':material/notizen').click()
    await expect(row(page, ':material/notizen/ideen.typ')).toBeVisible()
    // Taking a folder out of the export moves it into the material; bringing it back moves it in.
    await group(page, 'methoden').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'In das Material verschieben' }).click()
    await expect(
      page.getByRole('group', { name: 'Material' }).locator('[data-path=":material/methoden"]'),
    ).toBeVisible()
    await group(page, ':material/methoden').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'In den Export aufnehmen' }).click()
    await expect(
      page.getByRole('group', { name: 'Material' }).locator('[data-path=":material/methoden"]'),
    ).toHaveCount(0)
  } finally {
    await app.close()
  }
})

const PLAIN_MANIFEST = `[project]
version = 1
title = "Dissertation"
language = "de"

[order]
"" = ["einleitung", "methoden"]
`

test('the material is made on demand, and its folders stand side by side', POINTER, async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ 'project.toml': PLAIN_MANIFEST })
  const { app, page } = await launch(sandbox)
  try {
    const material = page.getByRole('group', { name: 'Material' })
    // Without material there is no section and no button for it.
    await expect(material).toHaveCount(0)
    await expect(page.locator('.drop-zone')).toHaveCount(0)
    // The first folder comes from the menu of the whole project.
    await group(page, '').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Neuer Ordner im Material' }).click()
    const name = page.getByRole('textbox', { name: 'Umbenennen' })
    await name.fill('Recherche')
    await name.press('Enter')
    await expect(material.locator('[role=treeitem]')).toHaveCount(1)
    // More at the same level: from the menu of the heading.
    await material.locator('.material-heading').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Neuer Ordner im Material' }).click()
    await name.fill('Interviews')
    await name.press('Enter')
    const rows = material.locator('[role=treeitem]')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toHaveAttribute('aria-level', '1')
    await expect(rows.nth(1)).toHaveAttribute('aria-level', '1')
    // The second folder is "Neue Gruppe" until the new name is on disk.
    await expect
      .poll(() => rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-path'))))
      .toEqual([':material/Recherche', ':material/Interviews'])
    // The "+" of the groups still makes an ordinary group.
    await page.getByRole('button', { name: 'Neue Gruppe', exact: true }).click()
    await name.fill('Kapitel')
    await name.press('Enter')
    await expect(group(page, 'Kapitel')).toBeVisible()
    await expect(rows).toHaveCount(2)
    // The folders are on disk beside content/.
    await expect
      .poll(() => readdir(join(sandbox.projectDir, 'material')))
      .toEqual(['Interviews', 'Recherche'])
    // A folder of the document is dropped on the heading and is in the material, with its sheets.
    await group(page, 'methoden').dragTo(material.locator('.material-heading'))
    await expect(material.locator('[data-path=":material/methoden"]')).toBeVisible()
    await expect(group(page, 'methoden')).toHaveCount(0)
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'material/methoden/design.typ'), 'utf8'))
      .toContain('Design')
    // And back by dragging it onto the whole project.
    await group(page, ':material/methoden').dragTo(group(page, ''))
    await expect(group(page, 'methoden')).toBeVisible()
    await expect(material.locator('[data-path=":material/methoden"]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test(
  'while a folder is dragged, a place appears to put it in the material, which begins with it',
  POINTER,
  async () => {
    await rm(sandbox.base, { recursive: true, force: true })
    sandbox = await createSandbox({ 'project.toml': PLAIN_MANIFEST })
    const { app, page } = await launch(sandbox)
    try {
      await expect(page.locator('.drop-zone')).toHaveCount(0)
      // The place is not there to be aimed at before the drag begins: pick the folder up by hand.
      const from = (await group(page, 'methoden').boundingBox())!
      await page.mouse.move(from.x + 40, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(from.x + 60, from.y + from.height / 2 + 12, { steps: 4 })
      const zone = page.locator('.drop-zone')
      await expect(zone).toBeVisible()
      const to = (await zone.boundingBox())!
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
      await page.mouse.up()
      const material = page.getByRole('group', { name: 'Material' })
      await expect(material.locator('[data-path=":material/methoden"]')).toBeVisible()
      await expect(group(page, 'methoden')).toHaveCount(0)
      // Once there is material the place is gone: the heading takes over.
      await expect(page.locator('.drop-zone')).toHaveCount(0)
      await expect
        .poll(() => readFile(join(sandbox.projectDir, 'material/methoden/design.typ'), 'utf8'))
        .toContain('Design')
    } finally {
      await app.close()
    }
  },
)

test('a project folder that was gone for a moment is read again, and what was typed meanwhile is saved', async () => {
  const sheet = join(sandbox.projectDir, 'content', 'methoden', 'design.typ')
  const { app, page } = await launch(sandbox)
  try {
    await openSheet(page, 'methoden', 'methoden/design.typ')
    await page.locator('.cm-content').click()
    await page.keyboard.press(TO_END)
    // A drive that is unplugged, a synced folder that drops out: the folder is not there.
    const away = `${sandbox.projectDir}-weg`
    await rename(sandbox.projectDir, away)
    await page.keyboard.type(' WORTWEG')
    await expect(page.getByText('Der Projektordner ist nicht erreichbar')).toBeVisible()
    await expect(
      page.getByText('Gespeichert wird er erst, wenn die Datei wieder da ist'),
    ).toBeVisible()
    // The notice breaks into lines and does not widen the sidebar over the text.
    const text = await page.locator('main.pane').boundingBox()
    expect(text!.width).toBeGreaterThan(400)

    await rename(away, sandbox.projectDir)
    await expect(page.getByText('Der Projektordner ist nicht erreichbar')).toBeHidden({
      timeout: 15_000,
    })
    await expect(page.getByText('Gespeichert wird er erst')).toBeHidden()
    await expect.poll(() => readFile(sheet, 'utf8'), { timeout: 15_000 }).toContain('WORTWEG')
    // Writing goes on as before.
    await page.keyboard.type(' WORTDA')
    await expect.poll(() => readFile(sheet, 'utf8')).toContain('WORTWEG WORTDA')
    await expect(page.locator('[role=treeitem][data-path="methoden"]')).toBeVisible()
  } finally {
    await app.close()
  }
})
