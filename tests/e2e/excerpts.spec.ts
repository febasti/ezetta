import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import {
  createSandbox,
  fileText,
  launchAt,
  makePng,
  MOD,
  quietFor,
  TYPST,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'

/** Excerpts: the passages of a work, locked, with the writer's notes between them. */

const FIRST =
  '#quote(block: true, attribution: [@simmel1903[S. 188]])[/*#around*/Der Satz davor. /*#end*/' +
  '/*#marked blue AAAA1111*/Die Steigerung des Nervenlebens/*#end*/, die aus dem Wechsel kommt. ' +
  '/*#around*/Der Satz danach./*#end*/]'
const SECOND =
  '#quote(block: true, attribution: [@simmel1903[S. 191]])[Er stellt ' +
  '/*#marked yellow BBBB2222*/die Blasiertheit/*#end*/ an den Anfang.]'
const EXCERPT = `/*#excerpt simmel1903*/\n\n${FIRST}\n\nDer Kern des Arguments.\n\n${SECOND}\n`
const BIB =
  '@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}\n'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ 'library.bib': BIB, 'excerpts/simmel1903.typ': EXCERPT })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const file = (): string => join(sandbox.projectDir, 'excerpts/simmel1903.typ')
const text = () => fileText(file())
const passages = (page: Page) => page.getByRole('group', { name: /^Stelle, S\. / })
async function openExcerpt() {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
  await expect(page.getByRole('heading', { name: 'Das Geistesleben' })).toBeVisible()
  await expect(passages(page)).toHaveCount(2)
  return { app, page }
}

test('an excerpt shows its passages with more or less of what stands around them', async () => {
  const { app, page } = await openExcerpt()
  try {
    await expect(page.locator('.row.open')).toContainText('Simmel 1903')
    await expect(page.locator('.cm-excerpt-reference')).toHaveText('Simmel, G. (1903).')
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    await expect(first.locator('p')).toHaveText(
      'Die Steigerung des Nervenlebens, die aus dem Wechsel kommt.',
    )
    await expect(first.locator('.cm-passage-page')).toHaveText('188')
    await page.getByRole('radio', { name: 'Absatz' }).click()
    await expect(first.locator('p')).toContainText('Der Satz danach.')
    await page.getByRole('radio', { name: 'Markiertes' }).click()
    await expect(first.locator('p')).toHaveText('Die Steigerung des Nervenlebens')
    await expect(second.locator('p')).toHaveText('die Blasiertheit')
    await page.getByRole('radio', { name: 'Markiertes' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Satz', exact: true })).toBeFocused()
    await expect(second.locator('p')).toHaveText('Er stellt die Blasiertheit an den Anfang.')
    await expect(page.getByRole('group', { name: 'Status und Wörter' })).toContainText(
      '2 Stellen, 1 Notiz',
    )
    // None of it is a citation, a word of the project, or a change of the file.
    await expect(page.locator('.cm-cite')).toHaveCount(0)
    expect(await readFile(file(), 'utf8')).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

/** What stands over a passage, from the top: words, prompts and tools, none over another. */
async function expectApart(page: Page, passage: number) {
  const over = await page.evaluate((n) => {
    const root = document.querySelectorAll<HTMLElement>('.cm-passage')[n]!
    const hint = root.querySelector('.cm-passage-hint')!.getBoundingClientRect()
    const tools = root.querySelector('.k-bar')!.getBoundingClientRect()
    let line = root.previousElementSibling as HTMLElement
    while (!line.textContent!.trim() && !line.matches('.cm-note-intro'))
      line = line.previousElementSibling as HTMLElement
    return {
      line: line.getBoundingClientRect().bottom,
      hint: hint.top,
      tools: tools.top,
      words: root.querySelector('p')!.getBoundingClientRect().top,
      ends: Math.max(hint.bottom, tools.bottom),
    }
  }, passage)
  expect(over.hint).toBeGreaterThanOrEqual(over.line)
  expect(over.tools).toBeGreaterThanOrEqual(over.line)
  expect(over.ends).toBeLessThanOrEqual(over.words + 1)
}

test('the source is set smaller than what the writer says of it, also while it is typed in', async () => {
  await writeFile(file(), `/*#excerpt simmel1903*/\n\nMeine Notiz.\n${FIRST}\n\n${SECOND}\n`)
  const { app, page } = await openExcerpt()
  try {
    const sizeOf = (selector: string): Promise<number> =>
      page
        .locator(selector)
        .first()
        .evaluate((one) => parseFloat(getComputedStyle(one).fontSize))
    const [note, words] = [await sizeOf('.cm-passage-note'), await sizeOf('.cm-passage p')]
    expect(words).toBeLessThan(note * 0.9)
    expect(words).toBeGreaterThan(note * 0.8)
    await passages(page).nth(0).locator('p').click()
    await page.getByRole('button', { name: 'Wortlaut berichtigen' }).click()
    await expect(page.getByRole('textbox', { name: 'Wortlaut' })).toBeFocused()
    expect(await sizeOf('.cm-excerpt-field .cm-line')).toBeCloseTo(words, 1)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('what a chosen passage asks lies over nothing else', async () => {
  // Under the line for the whole work, and under words that belong to no passage.
  await writeFile(file(), `/*#excerpt simmel1903*/\n\n${FIRST}\n\nEin Gedanke.\n\n${SECOND}\n`)
  const { app, page } = await openExcerpt()
  try {
    for (const n of [0, 1]) {
      const words = passages(page).nth(n).locator('p').first()
      const { y } = (await words.boundingBox())!
      await words.click()
      await expect(passages(page).nth(n)).toHaveClass(/chosen/)
      await expect(page.locator('.cm-passage-hint')).toHaveText('Worum geht es hier?')
      await expectApart(page, n)
      expect((await words.boundingBox())!.y).toBeCloseTo(y, 0)
    }
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage that is pressed stays where it is, also where it is cut by the window', async () => {
  await mkdir(join(sandbox.projectDir, 'assets'), { recursive: true })
  await writeFile(join(sandbox.projectDir, 'assets/simmel.png'), makePng(600, 300))
  const source = '/*#marked blue MARK0007*/#image("/assets/simmel.png")/*#end*/'
  const picture = `#quote(block: true, attribution: [@simmel1903[S. 200]])[${source}]`
  await writeFile(
    file(),
    `/*#excerpt simmel1903*/\n\n${FIRST}\n\n${picture}\n\n${'Ein Absatz.\n\n'.repeat(30)}`,
  )
  const { app, page } = await openExcerpt()
  try {
    const scroller = page.locator('.cm-scroller').first()
    const second = passages(page).nth(1)
    const view = (await scroller.boundingBox())!
    await expect
      .poll(async () => (await second.locator('img').boundingBox())?.height)
      .toBeGreaterThan(200)
    // Its upper part is over the edge of the window. The heights over it are still being measured
    // when the picture has just come, which moves it: until it is cut by the edge and stays there.
    const place = async (): Promise<number> =>
      Math.round((await second.locator('img').boundingBox({ timeout: 2000 }))!.y - view.y)
    const seen: number[] = []
    await expect(async () => {
      const at = await place()
      if (at < -200 || at > -40)
        await scroller.evaluate((one, by) => (one.scrollTop += by), at + 60)
      const moved = await place()
      await quietFor(page, 200)
      const rests = await place()
      seen.push(at, moved, rests)
      expect(rests, `it stood at ${seen.join(', ')}`).toBe(moved)
      expect(rests, `it stood at ${seen.join(', ')}`).toBeGreaterThan(-200)
      expect(rests, `it stood at ${seen.join(', ')}`).toBeLessThan(-40)
    }).toPass({ timeout: 20_000 })
    const top = (): Promise<number> => scroller.evaluate((one) => one.scrollTop)
    const before = await top()
    const shown = (await second.locator('img').boundingBox())!
    expect(shown.y).toBeLessThan(view.y - 30)
    await page.mouse.click(shown.x + 40, shown.y + shown.height - 40)
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await quietFor(page, 200)
    expect(await top()).toBeCloseTo(before, 0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('it shows whether a note is written or the passage is chosen', async () => {
  await writeFile(file(), `/*#excerpt simmel1903*/\n\n${FIRST}\n\nMeine Notiz.\n${SECOND}\n`)
  const { app, page } = await openExcerpt()
  try {
    const [first, second] = [passages(page).nth(0), passages(page).nth(1)]
    const writing = page.locator('.cm-passage-note.writing')
    await page.getByText('Meine Notiz.').click()
    await expect(writing).toHaveText('Meine Notiz.')
    await expect(second).not.toHaveClass(/chosen/)
    await second.locator('p').click()
    await expect(second).toHaveClass(/chosen/)
    await expect(writing).toHaveCount(0)

    // The prompt over a passage is a field once it is pressed.
    await first.locator('p').click()
    const prompt = first.locator('.cm-passage-hint')
    await expect(prompt).not.toHaveClass(/writing/)
    await prompt.click()
    await expect(prompt).toHaveClass(/writing/)
    await expect(first.locator('.cm-passage-rail')).toHaveCount(0)
    // An empty field has nothing to take out, least of all the passage.
    const now = await readFile(file(), 'utf8')
    await page.keyboard.press('Backspace')
    await expect(prompt).not.toHaveClass(/writing/)
    await expect(first).toHaveClass(/chosen/)
    expect(await readFile(file(), 'utf8')).toBe(now)
    await prompt.click()
    await page.keyboard.type('Neu')
    await expect(writing).toHaveText('Neu')
    await expect.poll(text()).toContain(`Neu\n${FIRST}`)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the words of a passage stay, and its description is written over it', async () => {
  const { app, page } = await openExcerpt()
  try {
    // Typed at a chosen passage, it is its description, right over it.
    await passages(page).nth(1).click()
    await expect(page.getByText('Worum geht es hier?')).toBeVisible()
    await page.keyboard.type('Dagegen Weber.')
    await expect.poll(text()).toBe(EXCERPT.replace(SECOND, `Dagegen Weber.\n${SECOND}`))
    // Enter goes on to the passage, and typing there to the end of the description.
    await page.keyboard.press('Enter')
    await expect(page.locator('.cm-at-passage')).toHaveCount(1)
    await page.keyboard.type(' Und Marx.')
    await expect.poll(text()).toBe(EXCERPT.replace(SECOND, `Dagegen Weber. Und Marx.\n${SECOND}`))
    for (let i = 0; i < 4 && (await readFile(file(), 'utf8')) !== EXCERPT; i += 1) {
      await page.keyboard.press(`${MOD}+z`)
      await page.waitForFunction(() => document.body.innerText.includes('Gespeichert'))
    }
    await expect.poll(text()).toBe(EXCERPT)

    // The arrow keys go from note to passage to note.
    await page.getByText('Der Kern des Arguments.').click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.cm-passage.chosen')).toHaveCount(1)
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.cm-passage.chosen')).toHaveCount(0)
    await page.keyboard.type('Unten.')
    await expect.poll(text()).toBe(EXCERPT.replace(`${SECOND}\n`, `${SECOND}\nUnten.`))

    // Everything chosen and typed over: only the notes go.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press('Backspace')
    await expect.poll(text()).not.toContain('Kern')
    const left = await readFile(file(), 'utf8')
    expect(left).toContain(FIRST)
    expect(left).toContain(SECOND)
    expect(left).not.toContain('Unten')
    // A format does nothing at a passage.
    await passages(page).nth(0).click()
    await page.keyboard.press(`${MOD}+b`)
    await expect(passages(page)).toHaveCount(2)
    expect(await page.locator('.cm-content').innerText()).not.toContain('*')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage is taken out, remembered as such, and comes back with undo', async () => {
  const { app, page } = await openExcerpt()
  try {
    await passages(page).nth(0).click()
    await page.keyboard.press('Backspace')
    await expect(passages(page)).toHaveCount(1)
    await expect.poll(text()).toBe(EXCERPT.replace(FIRST, `${FIRST} /*#out*/`))
    await expect(page.getByText('Der Kern des Arguments.')).toBeVisible()
    expect(await page.locator('.cm-content').innerText()).not.toContain('#')
    await page.keyboard.press(`${MOD}+z`)
    await expect(passages(page)).toHaveCount(2)
    await expect.poll(text()).toBe(EXCERPT)
  } finally {
    await app.close()
  }
})

test('a replacement over the project leaves the source as it is', async () => {
  await writeFile(file(), EXCERPT.replace('Der Kern', 'Die Blasiertheit, der Kern'))
  const { app, page } = await openExcerpt()
  try {
    await page.keyboard.press(`${MOD}+f`)
    const field = page.getByRole('textbox', { name: 'Suchen', exact: true })
    await field.fill('Blasiertheit')
    await expect(page.locator('.cm-passage .cm-search-match')).toHaveCount(1)
    await expect(page.locator('.cm-search-match')).toHaveCount(2)
    await page.keyboard.press(`${MOD}+Shift+r`)
    await page.getByRole('textbox', { name: 'Ersetzen durch' }).fill('Kälte')
    await page.getByRole('button', { name: 'Alle ersetzen' }).click()
    await expect.poll(text()).toBe(EXCERPT.replace('Der Kern', 'Die Kälte, der Kern'))
  } finally {
    await app.close()
  }
})

test('with the source shown an excerpt is read only', async () => {
  const { app, page } = await openExcerpt()
  try {
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect(page.locator('.cm-content')).toContainText('#marked blue AAAA1111')
    await page.getByText('Der Kern des Arguments.').click()
    await page.keyboard.type('Nichts')
    await expect(page.locator('.cm-content')).not.toContainText('Nichts')
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect(passages(page)).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('an excerpt is moved to the trash, and its list goes with the last one', async () => {
  const { app, page } = await openExcerpt()
  try {
    await page.locator('.row.open').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'In den Papierkorb legen' }).click()
    const question = page.getByRole('alertdialog')
    await expect(question).toContainText('In Zotero ändert sich nichts.')
    await question.getByRole('button', { name: 'In den Papierkorb' }).click()
    await expect(page.getByRole('treeitem', { name: /^Exzerpte/ })).toHaveCount(0)
    expect(await readdir(join(sandbox.projectDir, 'excerpts'))).toEqual([])
  } finally {
    await app.close()
  }
})

test('an excerpt is made from the marks of a work in Zotero', async () => {
  await rm(file())
  const server = await zoteroServer()
  const { zotero } = server
  const book = join(sandbox.base, 'Buch.pdf')
  await writeFile(book, simplePdf(Array.from({ length: 20 }, (_, i) => `${i + 185}   Ein Buch`)))
  zotero.files.set('FILE0001', book)
  zotero.put('WORK0001', { itemType: 'book', title: 'Das Geistesleben', citationKey: 'simmel1903' })
  zotero.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  const words = { annotationText: 'Text der Seite.', annotationComment: 'Meine Notiz' }
  zotero.put('MARK0001', fakeMark('FILE0001', 3, words))
  zotero.put('MARK0002', fakeMark('FILE0001', 5, { annotationType: 'image' }))
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  try {
    await page.evaluate(() => window.api.zotero.setOn({ on: true }))
    const pane = page.getByRole('complementary', { name: 'Seitenleiste' })
    await page
      .locator('.toolbar')
      .getByRole('button', { name: 'Seitenleiste', exact: true })
      .click()
    await pane.getByRole('radio', { name: 'Bibliothek' }).click()
    await pane.locator('.work .head', { hasText: 'Simmel' }).click()
    await expect(pane.locator('[data-mark="MARK0001"]')).toBeVisible()
    await pane.getByRole('button', { name: 'Exzerpt anlegen' }).click()
    // The picture is cut out of the page with Typst; without it, it is said that it is missing.
    await expect(passages(page)).toHaveCount(TYPST ? 2 : 1)
    const first = passages(page).first()
    await expect(first.locator('.cm-passage-mark')).toHaveText('Text der Seite.')
    await expect(first.locator('.cm-passage-page')).toHaveText('188')
    await expect(page.locator('.cm-content')).toContainText('Meine Notiz')
    if (TYPST) await expect(passages(page).last().locator('img')).toBeVisible()
    else await expect(page.getByText('Eine Bildmarkierung ließ sich nicht holen')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Exzerpt öffnen' })).toBeVisible()
  } finally {
    await app.close()
    await server.close().catch(() => {})
  }
})

test('an excerpt refers to nothing in the document, but cites works', async () => {
  const { app, page } = await openExcerpt()
  try {
    const tool = page.locator('.toolbar').getByRole('button', { name: 'Querverweis', exact: true })
    await expect(tool).toBeDisabled()
    await page.locator('.cm-content').getByText('Der Kern des Arguments.').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await page.keyboard.type('/')
    await expect(menu.getByRole('option', { name: /Beleg/ })).toBeVisible()
    await expect(menu.getByRole('option', { name: /Querverweis/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.type('@')
    await expect(menu.locator('.cm-at-row.work').first()).toBeVisible()
    await expect(menu.locator('.cm-at-row.target')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
