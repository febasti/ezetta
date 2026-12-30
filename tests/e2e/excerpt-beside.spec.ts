import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { fakeMark } from '../../src/core/testing/fakeZotero'
import {
  createSandbox,
  fileText,
  launchAt,
  makePng,
  MOD,
  POINTER,
  TYPST,
  uncaughtErrors,
} from './helpers'
import type { Sandbox } from './helpers'
import { simplePdf, zoteroServer } from './zoteroServer'
import type { ZoteroServer } from './zoteroServer'

/** An excerpt beside the sheet that is written in: its passages go into the text at the caret. */

const quote = (place: string | null, words: string): string =>
  `#quote(block: true, attribution: [@simmel1903${place === null ? '' : `[${place}]`}])[${words}]`
const FIRST = quote(
  'S. 188',
  '/*#around*/Eins davor. /*#end*//*#marked blue MARK0001*/Die Steigerung des ' +
    'Nervenlebens/*#end*/, die aus dem /*#marked blue MARK0002*/raschen Wechsel/*#end*/ kommt.',
)
const SECOND = quote('S. 191', '/*#marked yellow MARK0003*/Die Blasiertheit ist seelisch./*#end*/')
const THIRD = quote('S. 195', '/*#marked blue MARK0004*/Diese Reserve ist äußerlich./*#end*/')
const EXCERPT =
  `/*#excerpt simmel1903*/\n\nWas ich im Ganzen denke.\n\n${FIRST}\n\nDer Kern des Arguments.\n\n` +
  `${SECOND}\n\n${THIRD}\n`
const OTHER = `/*#excerpt weber1904*/\n\n#quote(block: true, attribution: [@weber1904[S. 5]])[/*#marked red MARK0009*/Der Geist des Kapitalismus./*#end*/]\n`
const BIB = `@book{simmel1903, title = {Das Geistesleben}, author = {Simmel, Georg}, year = {1903}}
@book{weber1904, title = {Die Ethik}, author = {Weber, Max}, year = {1904}}
`
const DESIGN = '= Design\n\nDas Tempo der Stadt.\n\nZweiter Absatz.\n'

let sandbox: Sandbox
let server: ZoteroServer
test.beforeEach(async () => {
  sandbox = await createSandbox({
    'library.bib': BIB,
    'content/methoden/design.typ': DESIGN,
    'excerpts/simmel1903.typ': EXCERPT,
    'excerpts/weber1904.typ': OTHER,
  })
  server = await zoteroServer()
  const { zotero } = server
  zotero.put('WORK0001', { itemType: 'book', title: 'Das Geistesleben', citationKey: 'simmel1903' })
  zotero.put('FILE0001', {
    itemType: 'attachment',
    contentType: 'application/pdf',
    parentItem: 'WORK0001',
  })
  zotero.put('MARK0001', fakeMark('FILE0001', 3, { annotationText: 'Text der Seite.' }))
  zotero.put('MARK0003', fakeMark('FILE0001', 6, { annotationText: 'Text der Seite.' }))
})
test.afterEach(async () => {
  await server.close().catch(() => {})
  await rm(sandbox.base, { recursive: true, force: true })
})

/** The pages 185 to 204; without the numbers printed on them when `named` is false. */
async function putBook(named = true): Promise<void> {
  const book = join(sandbox.base, 'Buch.pdf')
  const heads = Array.from({ length: 20 }, (_, i) => (named ? `${i + 185}   Ein Buch` : 'Ein Buch'))
  await writeFile(book, simplePdf(heads))
  server.zotero.files.set('FILE0001', book)
}

const design = () => fileText(join(sandbox.projectDir, 'content/methoden/design.typ'))()
const excerptFile = () => fileText(join(sandbox.projectDir, 'excerpts/simmel1903.typ'))()
const pane = (page: Page) => page.getByRole('region', { name: 'Exzerpt Simmel 1903' })
const passages = (page: Page) =>
  page.locator('.beside').getByRole('group', { name: /^Stelle(, S\. | ohne Seite)/ })
const tool = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: 'Stelle' }).getByRole('button', { name, exact: true })
const writing = (page: Page) => page.locator('.column:not(.read) .cm-content').first()

/** Opens the chapter, with the excerpt beside it and the caret behind its first paragraph. */
async function openBeside(withZotero = false) {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  // What is copied is kept here, and the clipboard of whoever runs the tests stays as it is.
  await app.evaluate(({ clipboard }) => {
    const kept = globalThis as unknown as { copied: string }
    kept.copied = ''
    clipboard.writeText = ((text: string) => {
      kept.copied = text
      return Promise.resolve()
    }) as typeof clipboard.writeText
  })
  if (withZotero) await page.evaluate(() => window.api.zotero.setOn({ on: true }))
  await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
  await page.locator('[role=option][data-path=":excerpts/simmel1903.typ"]').click()
  await expect(page.getByRole('heading', { name: 'Das Geistesleben' })).toBeVisible()
  // Beside itself it cannot stand: it goes beside the sheet that was written in last.
  await page.keyboard.press(`${MOD}+4`)
  await expect(passages(page)).toHaveCount(3)
  await expect(writing(page)).toContainText('Das Tempo der Stadt.')
  await writing(page).getByText('Das Tempo der Stadt.').click()
  await page.keyboard.press('End')
  return { app, page }
}
const copied = (app: ElectronApplication) => () =>
  app.evaluate(() => (globalThis as unknown as { copied: string }).copied)

/** Pastes where the focus is, as the system would. */
const paste = (page: Page, text: string) =>
  page.evaluate((plain) => {
    const data = new DataTransfer()
    data.setData('text/plain', plain)
    document.activeElement!.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, text)

/** Pulls the pointer over the words of the first passage in sight that has them. */
async function pull(page: Page, first: string, last: string): Promise<void> {
  const edge = (words: string, atEnd: boolean) =>
    page.evaluate(
      ([text, isEnd]) => {
        for (const root of Array.from(document.querySelectorAll('.cm-passage'))) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const at = node.textContent!.indexOf(text)
            if (at < 0) continue
            const range = document.createRange()
            range.setStart(node, at)
            range.setEnd(node, at + text.length)
            const rect = range.getBoundingClientRect()
            return { x: isEnd ? rect.right - 2 : rect.left + 2, y: rect.top + rect.height / 2 }
          }
        }
        throw new Error('words not found')
      },
      [words, atEnd] as const,
    )
  const from = await edge(first, false)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  const to = await edge(last, true)
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
}

test('a passage goes into the text at the caret, and says where it is cited', async () => {
  const { app, page } = await openBeside()
  try {
    const first = passages(page).first()
    const ground = () =>
      first
        .locator('.cm-passage-mark')
        .first()
        .evaluate((mark) => getComputedStyle(mark).backgroundColor)
    const bright = await ground()
    await first.locator('p').click()
    await expect(first).toHaveClass(/chosen/)
    // The editor and its caret stay with the chapter, and what is typed goes there.
    await expect(writing(page)).toBeFocused()
    await page.keyboard.type(' Neu.')
    await tool(page, 'Zitat einfügen').click()
    await expect(writing(page)).toBeFocused()
    await expect
      .poll(design)
      .toContain(
        'Stadt. Neu. "Die Steigerung des Nervenlebens \\[…\\] raschen Wechsel" @simmel1903[S. 188]\n',
      )
    await expect(first.locator('.cm-passage-use')).toHaveText('Zitiert in diesem Blatt')
    // It is marked and nothing more: the colour stays, and nothing counts it as done.
    expect(await ground()).toBe(bright)
    await expect(pane(page)).not.toContainText('offen')
    // One step back takes it out, and the passage is free again.
    await page.keyboard.press(`${MOD}+z`)
    await expect(first.locator('.cm-passage-use')).toHaveCount(0)
    await expect.poll(design).toContain('Stadt. Neu.\n')

    // The citation alone stands for the page, the block quote for its words.
    await tool(page, 'Nur den Beleg einfügen').click()
    await expect(first.locator('.cm-passage-use')).toHaveText('Seite belegt in diesem Blatt')
    await passages(page).nth(1).locator('p').click()
    await tool(page, 'Als Blockzitat einfügen').click()
    await expect
      .poll(design)
      .toContain('attribution: [@simmel1903[S. 191]])[Die Blasiertheit ist seelisch.]')
    // The word about it leads to the place.
    await page.keyboard.press(`${MOD}+z`)
    await first.getByRole('button', { name: 'diesem Blatt' }).click()
    await page.keyboard.type('X')
    await expect.poll(design).toContain('Neu. X@simmel1903[S. 188]')
    expect(await excerptFile()).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('only the words that are pulled over go into the text', POINTER, async () => {
  const { app, page } = await openBeside()
  try {
    const first = passages(page).first()
    await pull(page, 'Nervenlebens', 'die aus')
    await expect(first.locator('.cm-passage-picked')).toHaveText(['Nervenlebens', ', die aus'])
    await tool(page, 'Zitat einfügen').click()
    await expect.poll(design).toContain('"Nervenlebens, die aus" @simmel1903[S. 188]')
    // A press on the passage gives all of its marks again.
    await first.locator('p').click()
    await expect(first.locator('.cm-passage-picked')).toHaveCount(0)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('in the excerpt itself only the words that are pulled over are copied', POINTER, async () => {
  const { app, page } = await openBeside()
  try {
    // By itself: the excerpt is in the editor, and what is chosen there is its selection.
    await pane(page).getByRole('button', { name: 'Bearbeiten' }).click()
    await expect(page.locator('.beside')).toHaveCount(0)
    const own = page.getByRole('group', { name: 'Stelle, S. 188' }).first()
    const picked = own.locator('.cm-passage-picked')
    const copy = () =>
      page.evaluate(() => {
        const event = new ClipboardEvent('copy', {
          clipboardData: new DataTransfer(),
          bubbles: true,
          cancelable: true,
        })
        document.activeElement!.dispatchEvent(event)
      })
    await pull(page, 'Nervenlebens', 'die aus')
    await expect(picked).toHaveText(['Nervenlebens', ', die aus'])
    await copy()
    await expect.poll(copied(app)).toBe('„Nervenlebens, die aus“ (Simmel 1903, S. 188)')
    // Another pull is of other words, also when it goes backwards; the tool copies them too.
    await pull(page, 'kommt', 'raschen')
    await expect(picked).not.toHaveText(['Nervenlebens', ', die aus'])
    await tool(page, 'Zitat mit Beleg kopieren').click()
    await expect.poll(copied(app)).toBe('„Wechsel“ (Simmel 1903, S. 188)')
    // With less shown around the marks these are no longer the same words: the passage is whole.
    await page.getByRole('radio', { name: 'Markiertes' }).click()
    await expect(picked).toHaveCount(0)
    await page.getByRole('radio', { name: 'Satz', exact: true }).click()
    // Escape gives the whole passage again, and so does a press.
    await pull(page, 'Nervenlebens', 'die aus')
    await expect(picked).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(picked).toHaveCount(0)
    await expect(own).toHaveClass(/chosen/)
    await copy()
    const whole = '„Die Steigerung des Nervenlebens […] raschen Wechsel“ (Simmel 1903, S. 188)'
    await expect.poll(copied(app)).toBe(whole)
    // Nothing of it changes the excerpt.
    expect(await excerptFile()).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a note takes a passage too', async () => {
  const { app, page } = await openBeside()
  try {
    await page.keyboard.press(`${MOD}+Alt+f`)
    const note = page.locator('.column:not(.read) .cm-content').nth(1)
    await expect(note).toBeFocused()
    await page.keyboard.type('Siehe')
    await passages(page).nth(1).locator('p').click()
    await expect(note).toBeFocused()
    await tool(page, 'Zitat einfügen').click()
    await expect
      .poll(design)
      .toContain('#footnote[Siehe "Die Blasiertheit ist seelisch." @simmel1903[S. 191]]')
    await expect(passages(page).nth(1).locator('.cm-passage-use')).toHaveText(
      'Zitiert in diesem Blatt',
    )
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('what is cited can be hidden, and a colour shown alone', async () => {
  const { app, page } = await openBeside()
  try {
    await passages(page).nth(1).locator('p').click()
    await tool(page, 'Zitat einfügen').click()
    await expect(passages(page).nth(1).locator('.cm-passage-use')).toBeVisible()
    await page.getByRole('button', { name: 'Noch nicht zitiert' }).click()
    // What was just used stays in sight until another passage is chosen.
    await expect(passages(page)).toHaveCount(3)
    await passages(page).first().locator('p').click()
    await expect(passages(page)).toHaveCount(2)
    await expect(pane(page)).toContainText('Eine Stelle ist ausgeblendet.')
    await expect(pane(page)).not.toContainText('Was ich im Ganzen denke.')
    // The note belongs to the first passage, which is there.
    await expect(pane(page)).toContainText('Der Kern des Arguments.')
    await pane(page).getByRole('button', { name: 'Alle zeigen' }).click()
    await expect(passages(page)).toHaveCount(3)

    await page.getByRole('button', { name: 'Nur Gelb zeigen' }).click()
    await expect(passages(page)).toHaveCount(1)
    await expect(pane(page)).toContainText('2 Stellen sind ausgeblendet.')
    await expect(pane(page)).not.toContainText('Der Kern des Arguments.')
    await page.getByRole('button', { name: 'Nur Gelb zeigen' }).click()
    await expect(passages(page)).toHaveCount(3)
    await expect(pane(page)).toContainText('Was ich im Ganzen denke.')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a passage is copied as plain text and pasted with its citation', async () => {
  const { app, page } = await openBeside()
  try {
    await passages(page).nth(1).locator('p').click()
    await tool(page, 'Zitat mit Beleg kopieren').click()
    await expect(tool(page, 'Kopiert')).toBeVisible()
    const plain = '„Die Blasiertheit ist seelisch.“ (Simmel 1903, S. 191)'
    await expect.poll(copied(app)).toBe(plain)
    await writing(page).getByText('Zweiter Absatz.').click()
    await page.keyboard.press('End')
    await paste(page, plain)
    await expect
      .poll(design)
      .toContain('Zweiter Absatz. "Die Blasiertheit ist seelisch." @simmel1903[S. 191]')
    // Text of another program that only looks like it is text.
    await paste(page, ' „Anderes“ (Simmel 1903, S. 1)')
    await expect.poll(design).toContain('„Anderes“ (Simmel 1903, S. 1)')

    // By itself an excerpt offers only to copy, also with the keys.
    await pane(page).getByRole('button', { name: 'Bearbeiten' }).click()
    await expect(page.locator('.beside')).toHaveCount(0)
    const alone = page.locator('.column:not(.read)').getByRole('group', { name: 'Stelle, S. 195' })
    await alone.locator('p').click()
    await expect(tool(page, 'Zitat mit Beleg kopieren')).toBeVisible()
    await expect(tool(page, 'Zitat einfügen')).toHaveCount(0)
    await page.evaluate(() => {
      document.activeElement!.dispatchEvent(
        new ClipboardEvent('copy', {
          clipboardData: new DataTransfer(),
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await expect.poll(copied(app)).toBe('„Diese Reserve ist äußerlich.“ (Simmel 1903, S. 195)')
    expect(await excerptFile()).toBe(EXCERPT)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the name leads to another excerpt, and the wording is put right in the editor', async () => {
  const { app, page } = await openBeside()
  try {
    await pane(page).getByRole('button', { name: 'Simmel 1903' }).click()
    await expect(page.getByRole('menuitem', { name: /Simmel 1903/ })).toContainText('3 Stellen')
    const weber = page.getByRole('menuitem', { name: /Weber 1904/ })
    await expect(weber).toContainText('1 Stelle')
    await weber.click()
    await expect(page.getByRole('region', { name: 'Exzerpt Weber 1904' })).toBeVisible()
    await expect(passages(page)).toHaveCount(1)
    await page.getByRole('button', { name: 'Weber 1904', exact: true }).click()
    await page.getByRole('menuitem', { name: /Simmel 1903/ }).click()
    await expect(passages(page)).toHaveCount(3)

    await passages(page).nth(1).locator('p').click()
    await tool(page, 'Wortlaut berichtigen').click()
    const field = page.getByRole('textbox', { name: 'Wortlaut' })
    await expect(field).toBeFocused()
    await page.keyboard.type(' Ja.')
    await page.keyboard.press('Enter')
    await expect.poll(excerptFile).toContain('Die Blasiertheit ist seelisch. Ja./*#end*/')
    // The chapter stands beside now; a press into it brings the editor and the excerpt back.
    await page
      .getByRole('region', { name: /nur zum Lesen/ })
      .getByText('Zweiter Absatz.')
      .click()
    await expect(passages(page)).toHaveCount(3)
    await expect(passages(page).nth(1).locator('p')).toHaveText(
      'Die Blasiertheit ist seelisch. Ja.',
    )
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('with the keys a passage is chosen and inserted, and Escape leads back', async () => {
  const { app, page } = await openBeside()
  try {
    await page.locator('.beside .cm-content').focus()
    await page.keyboard.press('ArrowDown')
    await expect(passages(page).first()).toHaveClass(/chosen/)
    await page.keyboard.press('ArrowDown')
    await expect(passages(page).nth(1)).toHaveClass(/chosen/)
    await page.keyboard.press('Escape')
    await expect(page.locator('.beside .cm-passage.chosen')).toHaveCount(0)
    await page.keyboard.press('ArrowUp')
    await expect(passages(page).nth(2)).toHaveClass(/chosen/)
    await page.keyboard.press('Enter')
    await expect(writing(page)).toBeFocused()
    await expect.poll(design).toContain('"Diese Reserve ist äußerlich." @simmel1903[S. 195]')
    await page.locator('.beside .cm-content').focus()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(writing(page)).toBeFocused()
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a page that is not known is asked for before the citation is written', async () => {
  await putBook(false)
  const bare = EXCERPT.replace('@simmel1903[S. 191]', '@simmel1903')
  await writeFile(join(sandbox.projectDir, 'excerpts/simmel1903.typ'), bare)
  const { app, page } = await openBeside(true)
  try {
    const second = passages(page).nth(1)
    await second.locator('p').click()
    // The marks of Zotero are there.
    await expect(tool(page, 'Seite aufschlagen')).toBeVisible()
    await tool(page, 'Zitat einfügen').click()
    const field = page.locator('.beside .cm-excerpt-form').getByRole('textbox')
    await expect(field).toBeFocused()
    await page.keyboard.press('Escape')
    await expect.poll(design).toBe(DESIGN)
    await tool(page, 'Zitat einfügen').click()
    await field.fill('191')
    await page.keyboard.press('Enter')
    await expect
      .poll(design)
      .toContain('Stadt. "Die Blasiertheit ist seelisch." @simmel1903[S. 191]\n')
    expect(await excerptFile()).toBe(bare)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a picture goes into the text as a figure', async () => {
  await mkdir(join(sandbox.projectDir, 'assets'), { recursive: true })
  await writeFile(join(sandbox.projectDir, 'assets/simmel.png'), makePng(40, 30))
  const picture = quote('S. 196', '/*#marked green MARK0005*/#image("/assets/simmel.png")/*#end*/')
  await writeFile(join(sandbox.projectDir, 'excerpts/simmel1903.typ'), `${EXCERPT}\n${picture}\n`)
  const { app, page } = await launchAt(sandbox)
  try {
    await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
    await page
      .locator('[role=option][data-path=":excerpts/simmel1903.typ"]')
      .click({ modifiers: ['Alt'] })
    await expect(passages(page)).toHaveCount(4)
    await writing(page).getByText('Zweiter Absatz.').click()
    await passages(page).nth(3).locator('img').click()
    await expect(tool(page, 'Zitat einfügen')).toHaveCount(0)
    await tool(page, 'Abbildung einfügen').click()
    await expect.poll(design).toContain('image("assets/simmel.png"')
    await expect.poll(design).toContain('@simmel1903[S. 196]')
    await expect(passages(page).nth(3).locator('.cm-passage-use')).toHaveText(
      'Zitiert in diesem Blatt',
    )
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a small picture of an excerpt is made anew for the text, or goes in as it is', async () => {
  test.skip(!TYPST, 'the picture is cut out of the PDF with Typst')
  await putBook()
  const annotationPosition = JSON.stringify({ pageIndex: 4, rects: [[60, 500, 260, 600]] })
  const area = { annotationType: 'image', annotationText: '', annotationPosition }
  server.zotero.put('MARK0005', fakeMark('FILE0001', 4, area))
  const small = 'excerpts/pictures/simmel1903-189-MARK0005.png'
  await mkdir(join(sandbox.projectDir, 'excerpts/pictures'), { recursive: true })
  await writeFile(join(sandbox.projectDir, small), makePng(40, 30))
  const picture = quote('S. 189', `/*#marked green MARK0005*/#image("/${small}")/*#end*/`)
  const text = EXCERPT.replace(SECOND, `${picture}\n\n${SECOND}`)
  await writeFile(join(sandbox.projectDir, 'excerpts/simmel1903.typ'), text)
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_ZOTERO_PORT: String(server.port), EZETTA_ZOTERO_LOOK_MS: '200' },
  })
  const assets = async () =>
    (await readdir(join(sandbox.projectDir, 'assets')).catch(() => [])).filter((name) =>
      name.includes('MARK0005'),
    )
  const size = async (name: string) =>
    (await readFile(join(sandbox.projectDir, 'assets', name))).readUInt32BE(16)
  try {
    await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
    await page
      .locator('[role=option][data-path=":excerpts/simmel1903.typ"]')
      .click({ modifiers: ['Alt'] })
    const passage = passages(page).nth(1)
    await expect(passage.locator('img')).toBeVisible()
    expect(await passage.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(
      40,
    )
    await writing(page).getByText('Zweiter Absatz.').click()
    await passage.locator('img').click()

    // Without Zotero there is only the small one, and that is said.
    await tool(page, 'Abbildung einfügen').click()
    await expect(page.getByText('Zotero war nicht erreichbar.')).toBeVisible()
    await expect.poll(design).toContain('image("assets/simmel1903-189-MARK0005.png"')
    expect(await size('simmel1903-189-MARK0005.png')).toBe(40)
    await expect(passage.locator('.cm-passage-use')).toHaveText('Zitiert in diesem Blatt')

    // With it the picture is cut out of the page, at the size it is printed with.
    await page.evaluate(() => window.api.zotero.setOn({ on: true }))
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const answer = await window.api.zotero.picture({ key: 'MARK0005' })
          return answer.ok && answer.value.url !== null
        }),
      )
      .toBe(true)
    await writing(page).getByText('Das Tempo der Stadt.').click()
    await passage.locator('img').click()
    await tool(page, 'Abbildung einfügen').click()
    await expect.poll(design).toContain('image("assets/simmel1903-189-MARK0005-2.png"')
    expect(await size('simmel1903-189-MARK0005-2.png')).toBe(1500)
    // The same picture again is the same file.
    await writing(page).getByText('Zweiter Absatz.').click()
    await passage.locator('img').click()
    await tool(page, 'Abbildung einfügen').click()
    await expect.poll(async () => (await design()).split('MARK0005-2.png').length).toBe(3)
    expect((await assets()).length).toBe(2)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('the search over the project leaves the excerpts out, the list of them does not', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const bar = page.getByRole('search')
    const lookIn = async (scope: string) => {
      await bar.getByRole('button', { name: /^Suche:/ }).click()
      await page.getByRole('menu').getByRole('menuitem', { name: scope, exact: true }).click()
    }
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    await bar.getByRole('textbox', { name: 'Suchen', exact: true }).fill('Kern des Arguments')
    await lookIn('Im Projekt')
    await expect(bar.locator('.status')).toHaveText('Keine Treffer')
    await page.getByRole('treeitem', { name: /^Exzerpte/ }).click()
    await lookIn('In der Gruppe')
    await expect(bar.locator('.status')).toHaveText('1 von 1')
    await expect(bar.locator('.list section')).toHaveCount(1)
  } finally {
    await app.close()
  }
})
