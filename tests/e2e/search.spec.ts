import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, rule } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `= Haus

Das Haus steht am Hang. Ein Hausbau dauert, das haus ist alt.

Noch ein Haus, #footnote[Eine Fußnote zum Haus.] und Schluss.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const bar = (page: Page) => page.getByRole('search')
const find = (page: Page) => bar(page).getByRole('textbox', { name: 'Suchen', exact: true })
const replaceField = (page: Page) => bar(page).getByRole('textbox', { name: 'Ersetzen durch' })

async function open() {
  return launchAt(sandbox, 'methoden/design.typ')
}

test('"Alle ersetzen" leaves what is no word of the text, says how many, and replaces them with the source shown', async () => {
  const text =
    '= Kant <sec-kant>\n\nWie Kant sagt, siehe @sec-kant und #link("https://kant.example")[Kant online].\n'
  await writeFile(join(sandbox.projectDir, SHEET), text)
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+Shift+r`)
    await find(page).fill('kant')
    await replaceField(page).fill('Hegel')
    // The one in the heading's label is none while labels are hidden.
    await expect(bar(page)).toContainText('von 5')
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    // The label, the reference's key and the link's address are as they were.
    await expect
      .poll(read)
      .toBe(
        '= Hegel <sec-kant>\n\nWie Hegel sagt, siehe @sec-kant und #link("https://kant.example")[Hegel online].\n',
      )
    await expect(page.getByText(/Ersetzt: 3 Unverändert: 2 in Verweisen, Adressen/)).toBeVisible()

    // With the source shown the writer sees all of them, and all are replaced.
    await page.locator('footer').getByRole('button', { name: 'Quelltext' }).click()
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect.poll(read).not.toContain('kant')
    await expect(page.getByText('Ersetzt: 3', { exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('finds matches, counts them, and steps through them with Enter and Shift+Enter', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    await expect(find(page)).toBeFocused()
    await find(page).fill('Haus')
    // Case is ignored: the heading, Haus, Hausbau, haus, Haus, and the one in the note.
    await expect(bar(page)).toContainText('von 6')
    // One match is inside the footnote, which is drawn as a marker, so only five show in the text.
    await expect(page.locator('.cm-search-match')).toHaveCount(5)
    await expect(page.locator('.cm-search-current')).toHaveCount(1)
    // Stepping on reaches the match in the note: the note shows its source.
    for (let step = 0; step < 6 && (await page.locator('.cm-footnote-marker').count()) > 0; step++)
      await find(page).press('Enter')
    await expect(page.locator('.cm-footnote-marker')).toHaveCount(0)
    await expect(page.locator('.cm-search-current')).toHaveText('Haus')
    await expect(page.locator('.cm-content')).toContainText('#footnote[Eine Fußnote zum Haus.]')
    await find(page).press('Enter')
    await expect(page.locator('.cm-footnote-marker')).toHaveCount(1)

    await find(page).press('Enter')
    const before = await bar(page).locator('.status').textContent()
    await find(page).press('Enter')
    expect(await bar(page).locator('.status').textContent()).not.toBe(before)
    await find(page).press('Shift+Enter')
    expect(await bar(page).locator('.status').textContent()).toBe(before)

    await rule(page, 'Groß-/Kleinschreibung beachten')
    await expect(bar(page)).toContainText('von 5')
    await rule(page, 'Nur ganze Wörter')
    await expect(bar(page)).toContainText('von 4')
    await find(page).fill('zzz')
    await expect(bar(page)).toContainText('Keine Treffer')
  } finally {
    await app.close()
  }
})

test('Escape closes the bar and leaves the current match selected in the text', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    await find(page).fill('Hang')
    await find(page).press('Enter')
    await find(page).press('Escape')
    await expect(bar(page)).toHaveCount(0)
    await expect(page.locator('.cm-search-match')).toHaveCount(0)
    await page.keyboard.type('Berg')
    await expect.poll(read).toContain('am Berg.')
  } finally {
    await app.close()
  }
})

test('replaces one match, or all of them in one undo step', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+Shift+r`)
    await expect(replaceField(page)).toBeVisible()
    await find(page).fill('Haus')
    await rule(page, 'Groß-/Kleinschreibung beachten')
    await rule(page, 'Nur ganze Wörter')
    await replaceField(page).fill('Heim')

    await bar(page).getByRole('button', { name: 'Ersetzen', exact: true }).click()
    await expect.poll(read).toContain('= Heim')
    await expect(bar(page)).toContainText('von 3')

    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect
      .poll(read)
      .toBe(
        '= Heim\n\nDas Heim steht am Hang. Ein Hausbau dauert, das haus ist alt.\n\nNoch ein Heim, #footnote[Eine Fußnote zum Heim.] und Schluss.\n',
      )
    await expect(page.getByText('Ersetzt: 3')).toBeVisible()

    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('= Heim\n\nDas Haus steht')
    expect(await read()).toContain('Noch ein Haus, #footnote[Eine Fußnote zum Haus.]')
  } finally {
    await app.close()
  }
})

test('replaces all matches of a sheet that has more than the bar counts', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  // More matches than the editor draws: the bar counts the first 5,000 and says there are more.
  sandbox = await createSandbox({ [SHEET]: `${'wort '.repeat(10).trim()}\n\n`.repeat(510) })
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+Shift+r`)
    await find(page).fill('wort')
    await replaceField(page).fill('Satz')
    await expect(bar(page)).toContainText('5000+')
    await bar(page).getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect(page.getByText(/Ersetzt: 5\.?100/)).toBeVisible()
    await expect.poll(async () => (await read()).includes('wort')).toBe(false)
    expect((await read()).split('Satz').length - 1).toBe(5100)
  } finally {
    await app.close()
  }
})

test('regular expressions can use groups in the replacement, and a broken one is reported', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+Shift+r`)
    await rule(page, 'Regulärer Ausdruck')
    await find(page).fill('(\\w+) (steht) (am) (\\w+)')
    await replaceField(page).fill('$4: $1 $2')
    await bar(page).getByRole('button', { name: 'Ersetzen', exact: true }).click()
    await expect.poll(read).toContain('Hang: Haus steht')
    await find(page).fill('(')
    await expect(bar(page)).toContainText('Ungültiger Ausdruck')
  } finally {
    await app.close()
  }
})

test('the button for the menu says how is searched, and the line for replacing goes with the bar', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    const how = bar(page).getByRole('button', { name: /^Suche:/ })
    await expect(how).toHaveText('Im Blatt')
    await rule(page, 'Nur ganze Wörter')
    await expect(how).toHaveText('Im Blatt, ganze Wörter')
    await expect(how).toBeFocused()
    await rule(page, 'Nur ganze Wörter')
    await expect(how).toHaveText('Im Blatt')

    await expect(replaceField(page)).toHaveCount(0)
    await bar(page).getByRole('button', { name: 'Ersetzen …' }).click()
    await expect(replaceField(page)).toBeFocused()
    await expect(bar(page).getByRole('button', { name: 'Ersetzen …' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(bar(page)).toHaveCount(0)
    await page.keyboard.press(`${MOD}+f`)
    await expect(find(page)).toBeFocused()
    await expect(replaceField(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})
