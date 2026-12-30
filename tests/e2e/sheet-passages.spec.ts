import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createSandbox,
  fileText,
  launchAt,
  MOD,
  openSheet,
  POINTER,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'

/** Passages of several works in a scrapsheet: described, moved, and sorted in from their excerpts. */

const mark = (color: string, key: string, words: string): string =>
  `/*#marked ${color} ${key}*/${words}/*#end*/`
const quote = (cite: string, words: string): string =>
  `#quote(block: true, attribution: [@${cite}])[${words}]`
const A = quote(
  'simmel1903[S. 188]',
  `/*#around*/Davor. /*#end*/${mark('blue', 'AAAA1111', 'Die Steigerung des Nervenlebens')}, die aus dem Wechsel kommt.`,
)
const B = quote(
  'simmel1903[S. 193]',
  `Keine Erscheinung ${mark('yellow', 'BBBB2222', 'wie die Blasiertheit')}.`,
)
const C = quote('weber1921[S. 12]', mark('red', 'CCCC3333', 'Die Stadt ist eine große Ortschaft'))
const SHEET = `= Stoff zum Tempo

Was ich habe.

== Beschleunigung

Schneller
${A}

Ein Gedanke.

${C}

== Gewöhnung
`
const EXCERPT = `/*#excerpt simmel1903*/\n\nReizüberflutung\n${A}\n\n${B}\n`
const BIB = `@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}
@book{weber1921, title = {Die Stadt}, author = {Weber, Max}, year = {1921}}
`
const PATH = 'methoden/stoff.typ'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': BIB,
    'excerpts/simmel1903.typ': EXCERPT,
    [`content/${PATH}`]: SHEET,
  })
  const toml = join(sandbox.projectDir, 'project.toml')
  await writeFile(toml, `${await readFile(toml, 'utf8')}\n[items."${PATH}"]\nexport = false\n`)
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const file = (path = `content/${PATH}`): string => join(sandbox.projectDir, path)
const text = () => fileText(file())
const passages = (page: Page) => page.locator('.cm-editor .cm-passage')
const openExcerpt = async (page: Page): Promise<void> => {
  await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
  await expect(page.getByRole('heading', { name: 'Das Geistesleben' })).toBeVisible()
}

test('a passage is shown whole, and is described over it', async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await expect(passages(page)).toHaveCount(2)
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    await expect(first.locator('p')).toHaveText(
      'Die Steigerung des Nervenlebens, die aus dem Wechsel kommt.',
    )
    await expect(first.locator('.cm-passage-page')).toHaveText('Simmel188')
    await expect(second.locator('.cm-passage-page')).toHaveText('Weber12')
    const bar = page.getByRole('group', { name: 'Status und Wörter' })
    await expect(bar).toContainText('Notizblatt')
    await expect(bar).toContainText('2 Stellen')
    // What a source says is no word of the writer's, and no citation of the text.
    await expect(bar).toContainText('11 Wörter')

    // Its words stay where they are when it is chosen: the tools have their room already.
    const topOf = async (): Promise<number> => (await second.locator('p').boundingBox())!.y
    const before = await topOf()
    await second.click()
    await expect(second).toHaveClass(/chosen/)
    expect(await topOf()).toBeCloseTo(before, 0)
    await expect(page.getByText('Worum geht es hier?')).toBeVisible()
    await page.keyboard.type('Weber zählt nicht')
    await expect.poll(text()).toBe(SHEET.replace(C, `Weber zählt nicht\n${C}`))
    // Enter leads from the description to the passage.
    await page.keyboard.press('Enter')
    await expect(second).toHaveClass(/chosen/)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('nothing moves when a passage is pressed with the caret on the empty line over it', async () => {
  await writeFile(file(), `= Stoff\n\n${A}\n\n${C}\n\nEin Gedanke.\n`)
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    const top = async (): Promise<number> => (await second.locator('p').boundingBox())!.y
    const before = await top()
    const over = (await first.boundingBox())!
    await page.mouse.click(over.x + 40, over.y + over.height + 6)
    await expect(first).not.toHaveClass(/chosen/)
    expect(await top()).toBeCloseTo(before, 0)
    await second.locator('p').click()
    await expect(second).toHaveClass(/chosen/)
    expect(await top()).toBeCloseTo(before, 0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the arrow keys go through text and passages', async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await page.getByText('Ein Gedanke.').click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowRight')
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type(' Mehr.')
    await expect.poll(text()).toBe(SHEET.replace('Ein Gedanke.', 'Ein Gedanke. Mehr.'))
    await page.keyboard.press('ArrowDown')
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    await page.keyboard.type(' und Ruhe')
    await expect.poll(text()).toContain('== Gewöhnung und Ruhe\n')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage is moved with the keys, removed, and cut and pasted into another sheet', async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await passages(page).nth(0).click()
    await page.keyboard.press('Alt+ArrowDown')
    const moved = SHEET.replace(`Schneller\n${A}\n\n`, '').replace(
      'Ein Gedanke.\n\n',
      `Ein Gedanke.\n\nSchneller\n${A}\n\n`,
    )
    await expect.poll(text()).toBe(moved)
    await expect(passages(page).nth(0)).toHaveClass(/chosen/)
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(text()).toBe(SHEET)

    await passages(page).nth(1).click()
    await page.getByRole('button', { name: 'Stelle aus diesem Blatt nehmen' }).click()
    await expect.poll(text()).toBe(SHEET.replace(`${C}\n\n`, ''))
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(text()).toBe(SHEET)

    await passages(page).nth(0).click()
    await page.keyboard.press(`${MOD}+x`)
    await expect.poll(text()).not.toContain('Schneller')
    await openSheet(page, 'methoden/auswertung.typ')
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung folgt')
    await page.locator('.cm-line', { hasText: 'Die Auswertung folgt' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press(`${MOD}+v`)
    await expect(passages(page)).toHaveCount(1)
    await expect
      .poll(fileText(file('content/methoden/auswertung.typ')))
      .toBe(`Die Auswertung folgt später.\n\nSchneller\n${A}\n`)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage is dragged to another place by its grip', POINTER, async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    const grip = (await passages(page).nth(1).locator('.cm-passage-grip').boundingBox())!
    await page.mouse.move(grip.x + 8, grip.y + 8)
    await page.mouse.down()
    const title = (await page.getByText('Beschleunigung').boundingBox())!
    await page.mouse.move(grip.x + 8, title.y + title.height, { steps: 6 })
    await expect(page.locator('.cm-passage-target')).toBeVisible()
    await page.mouse.move(grip.x + 8, title.y + title.height + 12, { steps: 3 })
    await page.mouse.up()
    await expect(page.locator('.cm-passage-target')).toHaveCount(0)
    await expect
      .poll(text())
      .toBe(SHEET.replace(`${C}\n\n`, '').replace('Schneller', `${C}\n\nSchneller`))
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(text()).toBe(SHEET)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('from an excerpt a passage is sorted into a sheet and a section', async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await openExcerpt(page)
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    await expect(first).toContainText('In Stoff zum Tempo, Beschleunigung')
    // The number leads to what is in no sheet yet.
    await page.getByRole('button', { name: '1 noch nicht einsortiert' }).click()
    await expect(second).toHaveClass(/chosen/)
    const sort = page.getByRole('button', { name: 'Einsortieren' })
    await sort.click()
    await page.getByRole('menuitem', { name: 'Gewöhnung' }).click()
    await expect(second).toContainText('In Stoff zum Tempo, Gewöhnung')
    await expect.poll(text()).toBe(`${SHEET}\n${B}\n`)
    await expect(page.getByRole('button', { name: /noch nicht einsortiert/ })).toHaveCount(0)

    // Somewhere else in the same sheet it is moved; the excerpt keeps it.
    await sort.click()
    await expect(page.getByRole('menuitem', { name: 'Gewöhnung' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    // The menu has the headings of this sheet and no others; a new one is typed.
    await expect(page.getByRole('menuitem')).toHaveText([
      /^\s*Stoff zum Tempo/,
      'Ohne Überschrift',
      'Beschleunigung',
      /^\s*Gewöhnung/,
      'Neue Überschrift …',
    ])
    await page.getByRole('menuitem', { name: 'Neue Überschrift …' }).click()
    const dialog = page.getByRole('dialog', { name: 'Neue Überschrift' })
    await dialog.getByRole('textbox', { name: 'Überschrift' }).fill('Design')
    await dialog.getByRole('button', { name: 'Einsortieren' }).click()
    await expect(second).toContainText('In Stoff zum Tempo, Design')
    await expect.poll(text()).toBe(`${SHEET}\n== Design\n\n${B}\n`)

    // In a second sheet it stands too.
    await sort.click()
    await page.getByRole('menuitem', { name: 'Stoff zum Tempo' }).click()
    await page.getByRole('menuitem', { name: 'Neues Notizblatt …' }).click()
    await page.getByRole('textbox', { name: 'Überschrift' }).fill('Kapitel 4')
    await page.getByRole('button', { name: 'Anlegen' }).click()
    await expect(second).toContainText('In Kapitel 4')
    await expect(second).toContainText('In Stoff zum Tempo, Design')
    expect(await readFile(file('excerpts/simmel1903.typ'), 'utf8')).toBe(EXCERPT)

    await second.getByRole('button', { name: 'Stoff zum Tempo, Design' }).click()
    await expect(page.locator('.cm-passage.chosen')).toContainText('wie die Blasiertheit')
    await page.getByRole('button', { name: 'Im Exzerpt zeigen' }).click()
    await expect(page.getByRole('heading', { name: 'Das Geistesleben' })).toBeVisible()
    await expect(page.locator('.cm-passage.chosen')).toContainText('wie die Blasiertheit')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('only scrapsheets that hold passages are offered, the others behind a row of their own', async () => {
  // A quick note and another version of a chapter, and nothing that holds a passage yet.
  await writeFile(file(), '= Andere Fassung\n\n== Teil\n\nText.\n')
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await openExcerpt(page)
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    const sort = page.getByRole('button', { name: 'Einsortieren' })
    const rows = page.getByRole('menuitem')
    await first.locator('p').click()
    await sort.click()
    await expect(rows).toHaveText(['Neues Notizblatt …', 'Anderes Notizblatt …'])
    await rows.nth(1).click()
    await expect(rows).toHaveText([/^\s*Andere Fassung/, /^\s*Eine lose Idee/])
    await rows.nth(1).click()
    // Its headings, as of any sheet that is chosen.
    await expect(rows.nth(0)).toHaveText(/^\s*Eine lose Idee/)
    await page.getByRole('menuitem', { name: 'Ohne Überschrift' }).click()
    await expect(first).toContainText('In Eine lose Idee')

    // Now it is the one that is offered, and the other version still is not.
    await second.locator('p').click()
    await sort.click()
    await expect(rows.nth(0)).toHaveText(/^\s*Eine lose Idee/)
    await rows.nth(0).click()
    await expect(rows).toHaveText([
      /^\s*Eine lose Idee/,
      'Neues Notizblatt …',
      'Anderes Notizblatt …',
    ])
    await rows.nth(1).click()
    await page.getByRole('textbox', { name: 'Überschrift' }).fill('Kapitel 4')
    await page.getByRole('button', { name: 'Anlegen' }).click()
    await expect(second).toContainText('In Kapitel 4')
    expect(await readFile(file(), 'utf8')).toBe('= Andere Fassung\n\n== Teil\n\nText.\n')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage that is cited says so, also in the read views', async () => {
  await writeFile(
    file('content/methoden/design.typ'),
    '= Design\n\nEr nennt es "die Steigerung des Nervenlebens" @simmel1903[S. 188].\n',
  )
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    const first = passages(page).nth(0)
    await expect(first).toContainText('Zitiert in Design')
    await expect(passages(page).nth(1).locator('.cm-passage-use')).toHaveCount(0)
    await first.click()
    await first.getByRole('button', { name: 'Design' }).click()
    await expect(page.locator('.cm-content')).toContainText('Er nennt es')

    // The citation is taken out, and no passage says anything of it any more.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('Neu')
    await openSheet(page, PATH)
    await expect(first).toContainText('Die Steigerung')
    await expect(first.locator('.cm-passage-use')).toHaveCount(0)
    await openSheet(page)
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+z`)
    await page.keyboard.press(`${MOD}+z`)
    await expect(page.locator('.cm-content')).toContainText('Er nennt es')
    await openExcerpt(page)
    await expect(first).toContainText('Zitiert in Design')
    // In the continuous view a press opens the sheet at the passage; beside the text it chooses it.
    await openSheet(page)
    const card = page.locator(`[role=option][data-path="${PATH}"]`)
    const read = page.locator('.cm-passage')
    await card.click({ modifiers: ['ControlOrMeta'] })
    await expect(page.locator('.cm-content')).toContainText('Er nennt es')
    await expect(read).toHaveCount(2)
    await read.nth(1).locator('p').click()
    await expect(page.locator('.cm-passage.chosen')).toContainText('Die Stadt ist')
    await openSheet(page)
    await card.click({ modifiers: ['Alt'] })
    await expect(read).toHaveCount(2)
    await read.nth(0).locator('p').click()
    await expect(page.locator('.read .cm-passage.chosen')).toContainText('Die Steigerung')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a field that is typed in stays open and focused when the passage is cited elsewhere', async () => {
  const { app, page } = await launchAt(sandbox, PATH)
  try {
    await openExcerpt(page)
    const first = passages(page).nth(0)
    await first.locator('p').click()
    await page.getByRole('button', { name: 'Wortlaut berichtigen' }).click()
    const field = page.getByRole('textbox', { name: 'Wortlaut' })
    await expect(field).toBeFocused()
    await page.keyboard.type(' Eins')
    // The other sheet is written in, as by a second computer.
    await writeFile(
      file('content/methoden/design.typ'),
      '= Design\n\n"Die Steigerung des Nervenlebens, die aus dem" @simmel1903[S. 188].\n',
    )
    await expect(first).toContainText('Zitiert in Design')
    await expect(field).toBeFocused()
    await page.keyboard.type(' zwei')
    await page.keyboard.press('Enter')
    await expect.poll(fileText(file('excerpts/simmel1903.typ'))).toContain('Eins zwei')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
