import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  createSandbox,
  launch,
  launchAt,
  MOD,
  pastMenuGuard,
  quietFor,
  saved,
  AUTOSAVE_SETTLE_MS,
  openSheet,
  POINTER,
  TO_END,
  TO_START,
} from './helpers'
import {
  blank,
  card,
  checkButton,
  chooseForm,
  chooseItem,
  chosen,
  expectLine,
  formButton,
  kind,
  names,
  removeButton,
  results,
  works,
} from './citeCard'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const BIB = `
@article{smith2020, author = {Smith, John}, title = {Eine Studie}, journal = {Zeitschrift}, year = {2020}}
@book{jones2019, author = {Jones, Mary and M{\\"u}ller, J{\\"o}rg}, title = {Ein Buch}, year = {2019}}
@book{many2018, author = {A, B and C, D and E, F}, title = {Viele}, year = {2018}}
`
const SAMPLE =
  'Wie @smith2020 und @jones2019[S. 14] zeigen, siehe @unknown1 und @fig-a sowie #cite(<many2018>, form: "prose").\n\nSiehe auch @smith2020.\n'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE, 'library.bib': BIB })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')

async function open() {
  return launchAt(sandbox, 'methoden/design.typ')
}

/** What is typed after this long is a step of its own to undo (CodeMirror's half a second). */
const UNDO_STEP_MS = 700
const chips = (page: Page) => page.locator('.cm-content .cm-cite')
const belegButton = (page: Page) =>
  page.locator('.toolbar').getByRole('button', { name: 'Beleg', exact: true })

async function openWith(content: string, library = BIB) {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ [SHEET]: content, 'library.bib': library })
  return open()
}

test('a chip right before a punctuation mark keeps only a hair of space on that side', async () => {
  const { app, page } = await openWith('Wie gezeigt @jones2019[S. 14]. Und @smith2020 dort.\n')
  try {
    const before = chips(page).filter({ hasText: 'Jones' })
    await expect(before).toHaveClass(/punct-after/)
    const side = (el: Element) => {
      const style = getComputedStyle(el)
      return [style.marginRight, style.paddingRight]
    }
    expect(await before.evaluate(side)).toEqual(['0px', '1px'])
    const free = chips(page).filter({ hasText: 'Smith' })
    await expect(free).not.toHaveClass(/punct-after/)
    // Elsewhere the ground reaches into the spaces beside it and takes no room in the line: what
    // the padding adds, the margin takes back.
    const [margin, padding] = await free.evaluate(side)
    expect(parseFloat(padding!)).toBeGreaterThan(0)
    expect(parseFloat(margin!)).toBeCloseTo(-parseFloat(padding!), 3)
  } finally {
    await app.close()
  }
})

test('a chip in brackets the writer typed has no inner space beside them', async () => {
  const { app, page } = await openWith(
    'Nur das Jahr (#cite(<smith2020>, form: "year")) und frei @jones2019 im Satz.\n',
  )
  try {
    const year = chips(page).filter({ hasText: '2020' })
    await expect(year).toHaveClass(/bracket-before/)
    await expect(year).toHaveClass(/bracket-after/)
    const padding = await year.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.paddingLeft, style.paddingRight]
    })
    expect(padding).toEqual(['0px', '0px'])
    const free = chips(page).filter({ hasText: 'Jones' })
    await expect(free).not.toHaveClass(/bracket-/)
  } finally {
    await app.close()
  }
})

test('a chip in a list holds its words as it does in a paragraph', async () => {
  // The first row of an item hangs to the left of the rows after it: that is the line's own, and
  // nothing drawn in the line may take it over.
  const { app, page } = await openWith(
    'Wie @smith2020 zeigt.\n\n- Wie @smith2020 zeigt.\n  - Wie @smith2020 zeigt.\n\n+ Wie @smith2020 zeigt.\n\n/ Begriff: Wie @smith2020 zeigt.\n\n- Offen /*#cite-needed*/ und @fig-a dort.\n',
  )
  try {
    await expect(chips(page)).toHaveCount(5)
    // How far the words of each chip start behind its left edge.
    const insets = await chips(page).evaluateAll((els) =>
      els.map((el) => {
        const words = document.createRange()
        words.selectNodeContents(el)
        return words.getBoundingClientRect().left - el.getBoundingClientRect().left
      }),
    )
    for (const each of insets) expect(each).toBeCloseTo(insets[0]!, 1)
    expect(insets[0]).toBeGreaterThanOrEqual(0)
    for (const other of ['.cm-cite-needed', '.cm-xref'])
      expect(
        await page
          .locator(`.cm-content ${other}`)
          .evaluate((el) => getComputedStyle(el).textIndent),
      ).toBe('0px')
  } finally {
    await app.close()
  }
})

test('draws citations as chips with author and year, and marks works that are not in the library', async () => {
  const { app, page } = await open()
  try {
    await expect(chips(page)).toHaveText([
      '(Smith 2020)',
      '(Jones und Müller 2019, S. 14)',
      '(unknown1)',
      'A et al. (2018)',
      '(Smith 2020)',
    ])
    await expect(chips(page).nth(2)).toHaveClass(/missing/)
    // (What is wrong with it is in the tooltip: see the test of the tooltip.)
    // A cross-reference is not a citation, and the citation syntax never shows.
    const text = await page.locator('.cm-content').innerText()
    expect(text).not.toContain('@fig-a')
    await expect(page.locator('.cm-content .cm-xref')).toHaveText(['fig-a'])
    expect(text).not.toContain('@smith2020')
    expect(text).not.toContain('#cite')
  } finally {
    await app.close()
  }
})

test('@ offers the works of the library while typing', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Und noch @smi')
    const menu = page.locator('.cm-tooltip-autocomplete')
    await expect(menu).toBeVisible()
    // What is being typed stays text: no chip for a key that is not complete yet.
    await expect(chips(page)).toHaveCount(5)
    await expect(menu.getByRole('option')).toHaveCount(1)
    await expect(menu).toContainText('Smith 2020')
    // The menu ignores Enter for a moment after it opens, so a fast typist does not choose by accident.
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Und noch @smith2020')
    // The card opens at once with the caret in the place; a space there goes on with the sentence.
    await expect(card(page)).toBeVisible()
    await page.keyboard.type(' und @viel')
    await expect(card(page)).toHaveCount(0)
    await expect.poll(read).toContain('Und noch @smith2020 und @viel')
    await expect(chips(page).last()).toHaveText('(Smith 2020)')

    // By author or title words too, and not at all inside a word.
    await expect(menu.getByRole('option')).toHaveCount(1)
    await expect(menu).toContainText('2018')
    await page.keyboard.press('Escape')
    await page.keyboard.type(' mail name@smi')
    await expect(menu).toBeHidden()
  } finally {
    await app.close()
  }
})

test('the @ menu shows the title of each work, so two of one author and year can be told apart', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  const long = 'Ein sehr langer Titel, der in keine Zeile eines Menüs passt, '.repeat(4).trim()
  sandbox = await createSandbox({
    [SHEET]: 'Text.\n',
    'library.bib': `
@book{weber1904a, author = {Weber, Max}, title = {Die Objektivität}, year = {1904}}
@book{weber1904b, author = {Weber, Max}, title = {Die protestantische Ethik}, year = {1904}}
@book{weber1904c, author = {Weber, Max}, title = {${long}}, year = {1904}}
`,
  })
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Wie @web')
    const options = page.locator('.cm-tooltip-autocomplete').getByRole('option')
    await expect(options).toHaveCount(3)
    await expect(options.nth(0)).toContainText('Die Objektivität')
    await expect(options.nth(1)).toContainText('Die protestantische Ethik')
    // A title too long for the row is cut.
    const cut = options.nth(2).locator('.cm-at-title')
    expect(await cut.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
    await expect(options.nth(2).locator('.cm-completionLabel')).toHaveText('Weber 1904')
  } finally {
    await app.close()
  }
})

test('a citation card closed with a key leaves the caret right behind the chip', async () => {
  const { app, page } = await openWith(
    'Am Anfang.\n\nWie @smith2020[S. 4] zeigt.\n\n#quote(block: true, attribution: [@jones2019])[Ein Zitat.]\n',
  )
  try {
    // The caret is somewhere else when the chip is clicked.
    await page.locator('.cm-content').getByText('Am Anfang.').click()
    await chips(page).first().click()
    await expect(card(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.type(' (1)')
    await expect.poll(read).toContain('Wie @smith2020[S. 4] (1) zeigt.')
    // Enter the same.
    await chips(page).first().click()
    await page.keyboard.press('Enter')
    await page.keyboard.type(',')
    await expect.poll(read).toContain('Wie @smith2020[S. 4], (1) zeigt.')
    // The source of a block quote stands in what the editor hides: the caret goes to where the
    // chip is drawn, the end of the quoted text.
    await page.locator('.cm-quote-source .cm-cite').click()
    await expect(card(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.type(' Mehr.')
    await expect.poll(read).toContain('[@jones2019])[Ein Zitat. Mehr.]')
    // A new citation: the writing goes on behind it.
    await page.locator('.cm-content').getByText('Am Anfang.').click()
    await page.keyboard.press('End')
    await belegButton(page).click()
    await page.keyboard.type('many')
    await page.keyboard.press('Enter')
    await expect(works(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.keyboard.type(' Dann.')
    await expect.poll(read).toMatch(/^Am Anfang\. @many2018 Dann\./)
  } finally {
    await app.close()
  }
})

test('the @ menu searches again with every key, and marks the works with a book', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' @')
    const menu = page.locator('.cm-tooltip-autocomplete')
    const works = menu.locator('li.work').filter({ has: page.locator('.pic svg') })
    await expect(menu).toContainText('Smith 2020')
    await expect(menu).toContainText('Jones und Müller 2019')
    // The list is open before the next keys come, so it must narrow itself.
    await page.keyboard.type('j')
    await page.keyboard.type('o')
    await page.keyboard.type('n')
    await expect(menu.getByRole('option')).toHaveCount(1)
    await expect(menu).toContainText('Jones und Müller 2019')
    await expect(works).toHaveCount(1)
    // And widens again when a letter is taken back.
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(menu).toContainText('Smith 2020')
  } finally {
    await app.close()
  }
})

test('a work of the @ menu is cited with its page in one go', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    const menu = page.locator('.cm-tooltip-autocomplete')
    await page.keyboard.type('Laut @smi')
    await expect(menu).toBeVisible()
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect(card(page)).toBeVisible()
    await page.keyboard.type('128')
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.type(' gilt')
    await expect.poll(read).toContain('Laut @smith2020[S. 128] gilt')

    // Without a page, Enter or a full stop ends the citation.
    await page.keyboard.type(', wie @jon')
    await expect(menu).toBeVisible()
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await expect(card(page)).toBeVisible()
    await page.keyboard.type('.')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.type(' Neu')
    await expect.poll(read).toContain('wie @jones2019. Neu')
  } finally {
    await app.close()
  }
})

test('the @ menu searches over several words, with a slip, and opens the card for the rest', async () => {
  const webers = Array.from(
    { length: 9 },
    (_, i) =>
      `@book{weber${i}, author = {Weber, Max}, title = {Band ${'abcdefghi'[i]!}}, year = {190${i}}}`,
  )
  const koselleck =
    '@book{koselleck1979, author = {Koselleck, Reinhart}, title = {Vergangene Zukunft}, year = {1979}}'
  const { app, page } = await openWith('Text.\n', [koselleck, ...webers].join('\n'))
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    const menu = page.locator('.cm-tooltip-autocomplete')
    const options = menu.getByRole('option')
    const near = menu.locator('li.work, li.more').filter({ hasNotText: 'Querverweis' })
    await page.keyboard.type('Vgl. @')
    await expect(near).toHaveCount(5)
    await page.keyboard.type('koseleck')
    await expect(options).toHaveCount(1)
    await expect(options).toContainText('Koselleck 1979')
    for (let i = 0; i < 'koseleck'.length; i += 1) await page.keyboard.press('Backspace')

    // With nothing typed no row is marked, so Enter is a new line.
    await expect(near).toHaveCount(5)
    await expect(menu.locator('li[aria-selected]')).toHaveCount(0)
    await page.keyboard.type('zukunft kosel')
    await expect(options).toHaveCount(1)
    // The first word is no citation of its own meanwhile.
    await expect(chips(page)).toHaveCount(0)
    await expect(menu.locator('li[aria-selected]')).toHaveCount(1)
    for (let i = 0; i < 'zukunft kosel'.length; i += 1) await page.keyboard.press('Backspace')

    // Four rows, and one that leads into the card with what was typed.
    await page.keyboard.type('weber')
    await expect(options).toHaveCount(5)
    await expect(menu).toContainText('Werke9')
    await expect(options.last()).toHaveText('5 weitere Werke im Beleg …')
    await pastMenuGuard(page)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(card(page)).toBeVisible()
    await expect(results(page)).toHaveCount(10)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Vgl. @weber1')
  } finally {
    await app.close()
  }
})

test('an @ typed right before a word finds works, and does not take the word along', async () => {
  const { app, page } = await openWith('Wie gezeigt.\n')
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+Home`)
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight')
    await page.keyboard.type('@smi')
    await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('Smith 2020')
    await expect(chips(page)).toHaveCount(0)
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Wie @smith2020 gezeigt.')
  } finally {
    await app.close()
  }
})

test('a key written by hand is a citation once a space follows, and no menu stays', async () => {
  const { app, page } = await openWith('Wie\n')
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press('End')
    await page.keyboard.type(' @smith2020')
    await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible()
    await page.keyboard.type(' zeigt.')
    await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0)
    await expect(chips(page)).toHaveText(['(Smith 2020)'])
    await expect(card(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('Tab goes from work to work, then round the controls, and does not leave the card', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019[S. 4] zeigen.\n')
  try {
    await chips(page).first().click()
    await expect(chosen(page)).toContainText('Smith 2020')
    // Out of the place of one work Tab leads on, in the line.
    await page.keyboard.type('12')
    await page.keyboard.press('Tab')
    await page.keyboard.type('und')
    await expectLine(page, '[Smith 2020, S. 12] und [Jones und Müller 2019, S. 4]')
    const inside = () =>
      page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null)
    const seen = new Set<string>()
    for (let n = 0; n < 12; n += 1) {
      await page.keyboard.press('Tab')
      expect(await inside()).toBe(true)
      seen.add(
        await page.evaluate(() => {
          const at = document.activeElement
          return `${at?.tagName}.${at?.className}:${at?.getAttribute('aria-label') ?? ''}`
        }),
      )
    }
    // It went round: more presses than there are controls, and the line among them.
    expect(seen.size).toBeGreaterThan(1)
    expect(seen.size).toBeLessThan(10)
    expect([...seen].some((name) => name.includes('cm-content'))).toBe(true)
    for (let n = 0; n < 12; n += 1) {
      await page.keyboard.press('Shift+Tab')
      expect(await inside()).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(page.locator('.cm-content').first()).toBeFocused()
  } finally {
    await app.close()
  }
})

test('a citation is atomic: Backspace selects it, a second press removes it whole', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Siehe auch').click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowLeft') // before the full stop
    await page.keyboard.press('Backspace')
    await expect(chips(page).last()).toHaveClass(/selected/)
    expect(await read()).toContain('Siehe auch @smith2020.')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('Siehe auch .')
    expect(await read()).not.toMatch(/Siehe auch @|smith2020\.$/)
  } finally {
    await app.close()
  }
})

test('reads the library again when the file changes, and shows works that appear', async () => {
  const { app, page } = await open()
  try {
    await expect(chips(page).nth(2)).toHaveClass(/missing/)
    await writeFile(
      join(sandbox.projectDir, 'library.bib'),
      `${BIB}\n@book{unknown1, author = {Neu, Nora}, title = {Neu}, year = {2024}}\n`,
    )
    await expect(chips(page).nth(2)).toHaveText('(Neu 2024)')
    await expect(chips(page).nth(2)).not.toHaveClass(/missing/)
  } finally {
    await app.close()
  }
})

test('citations show in the continuous view and in a note, and Quelltext shows the syntax', async () => {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: 'Text.#footnote[Siehe @smith2020[S. 2].] Und @jones2019.\n',
    'library.bib': BIB,
  })
  const { app, page } = await launch(sandbox)
  try {
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    await expect(chips(page).filter({ hasText: 'Jones und Müller 2019' })).toHaveCount(1)
    await page.locator('[role=option][data-path="methoden/design.typ"]').click()
    await page.locator('.cm-footnote-marker').first().click()
    // The note is written in its margin card.
    const nested = page.locator('.cm-note-card.editing .cm-note-edit .cm-cite')
    await expect(nested).toHaveText('(Smith 2020, S. 2)')
    await page.keyboard.press('Escape')
    await page.locator('footer').getByRole('button', { name: 'Quelltext' }).click()
    await expect(page.locator('.cm-content')).toContainText('@jones2019')
    await expect(chips(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a citation typed next to a group takes its form once the caret has moved on', async () => {
  const { app, page } = await openWith('Wie #cite(<smith2020>, form: "prose")')
  try {
    await expect(chips(page)).toHaveText(['Smith (2020)'])
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' @jones2019')
    await page.keyboard.press('Escape') // close the @ menu
    // Still typing here: nothing is rewritten under the caret.
    await expect.poll(read).toContain('form: "prose") @jones2019')

    await page.keyboard.type(' und')
    await expect
      .poll(read)
      .toContain('Wie #cite(<smith2020>, form: "prose") #cite(<jones2019>, form: "prose") und')
    await expect(chips(page)).toHaveText(['Smith (2020); Jones und Müller (2019)'])

    // Undo goes back step by step: first the typed word, then the conversion. The conversion is
    // not made again behind the writer's back.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).not.toContain('und')
    expect(await read()).toContain('#cite(<jones2019>, form: "prose")')
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('form: "prose") @jones2019')
    // Nothing is made again behind the writer's back once the undo is saved.
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    await saved(page)
    expect(await read()).toContain('form: "prose") @jones2019')
    expect(await read()).not.toContain('<jones2019>')
  } finally {
    await app.close()
  }
})

test('a group is one atomic chip: Backspace selects all of it, a second press removes it', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019 zeigen.\n')
  try {
    await expect(chips(page)).toHaveText(['(Smith 2020; Jones und Müller 2019)']) // drawn before keys
    await page.locator('.cm-content').getByText('zeigen').click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight') // after "Wie "
    await page.keyboard.press('ArrowRight') // over the chip
    await page.keyboard.press('Backspace')
    await expect(chips(page).first()).toHaveClass(/selected/)
    expect(await read()).toContain('@smith2020 @jones2019')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('Wie  zeigen.')
    expect(await read()).not.toMatch(/@|cite/)
  } finally {
    await app.close()
  }
})

test('a key that is still being typed does not join the chip of the group before it', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019')
  try {
    await expect(chips(page)).toHaveText(['(Smith 2020; Jones und Müller 2019)'])
    await page.locator('.cm-content').focus()
    await expect(page.locator('.cm-content')).toBeFocused()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' @man')
    await page.keyboard.press('Escape') // close the @ menu
    // Plain text while typed: the chip is still the two works.
    await expect(chips(page)).toHaveText(['(Smith 2020; Jones und Müller 2019)'])
    await expect(page.locator('.cm-content')).toContainText('@man')
    await page.keyboard.type('y2018')
    // The key is complete and known: it is part of the chip.
    await expect(chips(page)).toHaveText(['(Smith 2020; Jones und Müller 2019; A et al. 2018)'])
  } finally {
    await app.close()
  }
})

test('composes a citation as a line: words, works taken with Enter, the place in the chip', async () => {
  const { app, page } = await open()
  try {
    await chips(page).nth(1).click()
    await expectLine(page, '[Jones und Müller 2019, S. 14]')
    await expect(chosen(page)).toHaveCount(1)

    // Words typed before the work are its words. They are in the sheet as they are typed.
    await page.keyboard.press('Home')
    await page.keyboard.type('vgl.')
    await expectLine(page, 'vgl. [Jones und Müller 2019, S. 14]')
    await expect.poll(read).toContain('und #[vgl. @jones2019[S. 14]] zeigen')

    // What is typed looks for a work by its last words. Enter takes it; the words before it stay.
    await page.keyboard.press('End')
    await page.keyboard.type('anders many')
    await expect(results(page)).toHaveCount(1)
    await expect(results(page).first()).toContainText('A et al. 2018')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('#[vgl. @jones2019[S. 14]; anders @many2018] zeigen')

    // The caret is in the place of the new work. The kind's word before the number chooses the kind.
    await page.keyboard.type('V. 3')
    await expectLine(page, 'vgl. [Jones und Müller 2019, S. 14] anders [A et al. 2018, V. 3]')
    await expect.poll(read).toContain('anders @many2018[V. 3]] zeigen')
    // The kind is a menu in the chip.
    await kind(page, 1).click()
    await chooseItem(page, 'Zeile (Z.)')
    await expect.poll(read).toContain('anders @many2018[Z. 3]] zeigen')

    // Words that find no work stay words: behind the last work they follow its place.
    await page.keyboard.press('End')
    await page.keyboard.type('dort mehr')
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await expect
      .poll(read)
      .toContain('#[vgl. @jones2019[S. 14]; anders @many2018[Z. 3, dort mehr]] zeigen')
    // In the text a semicolon parts the works, with words between them or not.
    await expect(chips(page).nth(1)).toHaveText(
      '(vgl. Jones und Müller 2019, S. 14; anders A et al. 2018, Z. 3, dort mehr)',
    )
    await expect(page.locator('.cm-content')).not.toContainText('#[')
  } finally {
    await app.close()
  }
})

test('after an @ everything typed is the search, however many words', async () => {
  const { app, page } = await openWith('Wie @jones2019 zeigt.\n')
  try {
    await chips(page).first().click()
    await page.keyboard.press('End')
    await page.keyboard.type('auch @smith studie')
    await expect(results(page).first()).toContainText('Smith 2020')
    // What is looked for is no word of the citation's yet, and its @ never is.
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('#[@jones2019; auch @smith2020] zeigt')
  } finally {
    await app.close()
  }
})

test('a press between two works puts the caret there: words and works go in between', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019[S. 4] zeigen.\n')
  try {
    await chips(page).first().click()
    const between = card(page).locator('.cm-cite-gap.between')
    await expect(between).toHaveCount(1)
    await between.click()
    await page.keyboard.type('und')
    await expectLine(page, '[Smith 2020] und [Jones und Müller 2019, S. 4]')
    await expect.poll(read).toContain('#[@smith2020; und @jones2019[S. 4]] zeigen')
    // A word between two works looks for a work as any other does.
    await page.keyboard.type(' many')
    await expect(results(page).first()).toContainText('A et al. 2018')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('#[@smith2020; und @many2018 @jones2019[S. 4]] zeigen')
  } finally {
    await app.close()
  }
})

test('everything typed as a place stays in the chip, commas and spaces too', async () => {
  const { app, page } = await openWith('Wie @smith2020 zeigt.\n')
  try {
    await chips(page).first().click()
    // A work without a place has a blank and no word for a kind of place.
    await expect(blank(page)).toBeVisible()
    await expect(kind(page)).toHaveCount(0)
    await blank(page).click()
    await expect(kind(page)).toHaveText('S.')
    await page.keyboard.type('349, 352-353 ff.')
    await expectLine(page, '[Smith 2020, S. 349, 352–353 ff.]')
    await expect.poll(read).toContain('Wie @smith2020[S. 349, 352–353 ff.] zeigt.')
    // Tab goes out of it, behind the work.
    await page.keyboard.press('Tab')
    await page.keyboard.type('passim')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Wie @smith2020[S. 349, 352–353 ff., passim] zeigt.')
    await expect(card(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('edits the page reference and the form in the card, and removes a citation', async () => {
  const { app, page } = await open()
  try {
    await chips(page).first().click()
    await expect(names(page)).toHaveText(['Smith 2020'])
    // The row under the line says which work is meant.
    await expect(card(page).locator('.cm-cite-reference')).toContainText('Eine Studie')

    // A number typed on the chosen work is its place, and a page without its word gets the word.
    await page.keyboard.type('5')
    await expectLine(page, '[Smith 2020, S. 5]')
    await expect.poll(read).toContain('Wie @smith2020[S. 5] und')

    await chooseForm(page, 'Nur Jahr')
    await expect(formButton(page)).toHaveText('Nur Jahr')
    await expect.poll(read).toContain('#cite(<smith2020>, supplement: [S. 5], form: "year")')
    await chooseForm(page, 'Als Beleg')
    await expect.poll(read).toContain('Wie @smith2020[S. 5] und')

    // A bracket without its partner is a character like any other, and nothing is lost.
    await works(page).first().locator('.cm-cite-place').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' [5')
    await expect.poll(read).toContain('@smith2020[S. 5, \\[5]')
    await page.keyboard.press('Escape')
    await expect(chips(page).first()).toHaveText('(Smith 2020, S. 5, [5)')

    // Without its only work the citation is gone, and so is the card.
    await chips(page).first().click()
    await removeButton(page).click()
    await expect(chips(page)).toHaveCount(4)
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.press(`${MOD}+z`)
    await expect(chips(page)).toHaveCount(5)
  } finally {
    await app.close()
  }
})

test('the Beleg button opens the card empty: look for a work, take it, then more, in one line', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Noch ein Satz')
    await belegButton(page).click()
    await expect(card(page)).toBeVisible()
    // The works cited last, then the row for a place that still needs a citation.
    await expect(card(page)).toContainText('Zuletzt belegt')
    await expect(results(page)).toHaveCount(4)
    await page.keyboard.type('müller 2019')
    await expect(results(page)).toHaveCount(2)
    await expect(results(page).first()).toContainText('Jones und Müller 2019')
    await page.keyboard.press('Enter')
    // The citation is in the sheet at once, and the caret is in its place.
    await expect.poll(read).toContain('Noch ein Satz @jones2019')
    await expectLine(page, '[Jones und Müller 2019, S.]')
    await page.keyboard.type('3')
    await expect.poll(read).toContain('Noch ein Satz @jones2019[S. 3]')

    await page.keyboard.press('Tab')
    await page.keyboard.type('viele')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Noch ein Satz @jones2019[S. 3] @many2018')
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(chips(page).last()).toHaveText('(Jones und Müller 2019, S. 3; A et al. 2018)')
  } finally {
    await app.close()
  }
})

test('a misspelled name finds its work, and accents need not be typed', async () => {
  const { app, page } = await openWith('Text.\n')
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press('End')
    await belegButton(page).click()
    await page.keyboard.type('smiht')
    await expect(results(page).first()).toContainText('Smith 2020')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.type('muller')
    await expect(results(page).first()).toContainText('Jones und Müller 2019')
  } finally {
    await app.close()
  }
})

test("a form chosen before the first work is the new citation's", async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Wie')
    await belegButton(page).click()
    await expect(formButton(page)).toHaveText('Als Beleg')
    await chooseForm(page, 'Im Satz')
    // The line has the focus again.
    await page.keyboard.type('müller')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Wie #cite(<jones2019>, form: "prose")')
    await expect(formButton(page)).toHaveText('Im Satz')
    await page.keyboard.type('kap 2')
    await expect.poll(read).toContain('Wie #cite(<jones2019>, supplement: [Kap. 2], form: "prose")')
    // In a sentence the place stands in the brackets of the year, as it is printed.
    await expectLine(page, '[Jones und Müller (2019, Kap. 2)]')
  } finally {
    await app.close()
  }
})

test('the card stands under the line of the citation, and no word of the text moves sideways', async () => {
  const text =
    'Hier steht ein Beleg @smith2020 mitten im Satz, und dahinter geht es über mehrere Zeilen weiter, damit man sieht, ob ein Wort wandert.'
  const { app, page } = await openWith(`${text}\n\nEin zweiter Absatz.\n`)
  try {
    /** Where the words of the text stand from the left, and the paragraph after it from the top. */
    const places = () =>
      page.evaluate(() => {
        const out: number[] = []
        const range = document.createRange()
        for (const text of Array.from(document.querySelectorAll('.cm-content .cm-line')).flatMap(
          (line) => Array.from(line.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE),
        ))
          for (const word of (text as Text).data.matchAll(/\S+/g)) {
            range.setStart(text, word.index)
            range.setEnd(text, word.index + 1)
            out.push(Math.round(range.getBoundingClientRect().left))
          }
        return out
      })
    const second = page.locator('.cm-content').getByText('Ein zweiter Absatz.')
    const before = await places()
    const down = (await second.boundingBox())!.y
    await chips(page).first().click()
    await expect(card(page)).toBeVisible()
    // The lines under it have made room for all of it.
    await expect
      .poll(async () => {
        const box = (await card(page).boundingBox())!
        return (await second.boundingBox())!.y - (box.y + box.height)
      })
      .toBeGreaterThan(0)
    const box = (await card(page).boundingBox())!
    const chip = (await chips(page).first().boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(chip.y + chip.height)
    expect(box.y - (chip.y + chip.height)).toBeLessThan(24)
    expect(await places()).toEqual(before)
    // Nor does it while the citation grows: in the text it stays as it was until it is done.
    await page.keyboard.press('End')
    await page.keyboard.type('und anders jones')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('und anders @jones2019')
    expect(await places()).toEqual(before)
    await expect(chips(page).first()).toHaveText('(Smith 2020)')
    await expect(chips(page).first()).toHaveClass(/away/)
    await page.keyboard.press('Escape')
    await expect(chips(page).first()).toHaveText('(Smith 2020; und anders Jones und Müller 2019)')
    // Closed without a change, the text is back where it was.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(async () => (await second.boundingBox())!.y).toBeCloseTo(down, 0)
  } finally {
    await app.close()
  }
})

test('the card is in view at the end of a long sheet', async () => {
  const long = Array.from({ length: 40 }, (_, n) => `Absatz ${n} mit etwas Text.`).join('\n\n')
  const { app, page } = await openWith(`${long}\n\nDer letzte Satz`)
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(TO_END)
    await belegButton(page).click()
    const gap = async () => {
      const box = (await card(page).boundingBox())!
      const area = (await page.locator('.cm-scroller').first().boundingBox())!
      return Math.min(box.y - area.y, area.y + area.height - (box.y + box.height))
    }
    await expect.poll(gap).toBeGreaterThanOrEqual(0)
    await quietFor(page, 300)
    expect(await gap()).toBeGreaterThanOrEqual(0)
  } finally {
    await app.close()
  }
})

test('a press in the text closes the card and puts the caret where it was pressed', async () => {
  const { app, page } = await openWith('Wie @smith2020 zeigt.\n\nEin zweiter Absatz.\n')
  try {
    await chips(page).first().click()
    await page.keyboard.type('7')
    await page.locator('.cm-content').getByText('Ein zweiter Absatz.').click()
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.press('End')
    await page.keyboard.type(' Mehr.')
    await expect.poll(read).toBe('Wie @smith2020[S. 7] zeigt.\n\nEin zweiter Absatz. Mehr.\n')
  } finally {
    await app.close()
  }
})

test('undo in the card is the sheet’s: what was composed goes back, and forth again', async () => {
  const { app, page } = await openWith('Wie @smith2020 zeigt.\n')
  try {
    await chips(page).first().click()
    await page.keyboard.type('7')
    await expectLine(page, '[Smith 2020, S. 7]')
    // Two steps, not one: a redo that undid first went unnoticed with nothing left to undo.
    await quietFor(page, UNDO_STEP_MS)
    await page.keyboard.type('8')
    await expectLine(page, '[Smith 2020, S. 78]')
    await page.keyboard.press(`${MOD}+z`)
    await expectLine(page, '[Smith 2020, S. 7]')
    await page.keyboard.press(`${MOD}+Shift+Z`)
    await expectLine(page, '[Smith 2020, S. 78]')
    await page.keyboard.press(`${MOD}+z`)
    await expectLine(page, '[Smith 2020, S. 7]')
    await page.keyboard.press(`${MOD}+z`)
    await expectLine(page, '[Smith 2020]')
    await expect.poll(read).toContain('Wie @smith2020 zeigt.')
    await page.keyboard.press(`${MOD}+Shift+Z`)
    await expectLine(page, '[Smith 2020, S. 7]')
  } finally {
    await app.close()
  }
})

test('with Quelltext on the card is a window over the text, and the text stays as it is', async () => {
  const { app, page } = await openWith('Wie @smith2020 zeigt.\n')
  try {
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await page.locator('.cm-content').focus()
    await page.keyboard.press(TO_START)
    for (let n = 0; n < 8; n += 1) await page.keyboard.press('ArrowRight')
    await belegButton(page).click()
    await expect(card(page)).toHaveClass(/window/)
    await expectLine(page, '[Smith 2020]')
    await page.keyboard.type('3')
    await expect(page.locator('.cm-content').first()).toContainText('@smith2020[S. 3]')
  } finally {
    await app.close()
  }
})

test('closing the card without choosing a work inserts nothing', async () => {
  const { app, page } = await open()
  try {
    const before = await read()
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await belegButton(page).click()
    await expect(card(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card(page)).toBeHidden()
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    expect(await read()).toBe(before)
  } finally {
    await app.close()
  }
})

test('a work is changed later without taking the citation out: choose it, type another, Enter', async () => {
  const { app, page } = await openWith('Wie @smith2020[S. 4]/*#check: prüfen*/ zeigt.\n')
  try {
    await chips(page).first().click()
    await expect(chosen(page)).toHaveCount(1)
    // Letters typed on the chosen work look for another one; until it is taken the old one stays.
    await page.keyboard.type('jones')
    await expect(results(page).first()).toContainText('statt Smith 2020')
    expect(await read()).toContain('@smith2020[S. 4]')
    await page.keyboard.press('Enter')
    // Page reference and check mark stay with the citation.
    await expect.poll(read).toContain('Wie @jones2019[S. 4]/*#check: prüfen*/ zeigt.')
    await expectLine(page, '[Jones und Müller 2019, S. 4]')
    // Given up, the work comes back.
    await names(page).first().click()
    await page.keyboard.type('many')
    await page.keyboard.press('Escape')
    await expectLine(page, '[Jones und Müller 2019, S. 4]')
    await page.keyboard.press('Escape')
    await expect(chips(page).first()).toHaveText('(Jones und Müller 2019, S. 4)')
    await expect.poll(read).toContain('Wie @jones2019[S. 4]/*#check: prüfen*/ zeigt.')
  } finally {
    await app.close()
  }
})

test('a citation can be left out of the text, and marked to check later', async () => {
  const { app, page } = await open()
  try {
    await chips(page).first().click()
    await chooseForm(page, 'Im Satz')
    await expect.poll(read).toContain('Wie #cite(<smith2020>, form: "prose") und')
    await chooseForm(page, 'Nur in der Bibliografie')
    await expect.poll(read).toContain('Wie #cite(<smith2020>, form: none) und')
    await page.keyboard.press('Escape')
    await expect(chips(page).first()).toHaveClass(/unprinted/)
    await chips(page).first().click()
    await chooseForm(page, 'Als Beleg')
    await expect.poll(read).toContain('Wie @smith2020 und')

    // The check mark is a comment right behind the citation, with a note if there is one.
    await expect(page.getByLabel('Notiz zur Prüfung')).toBeHidden()
    await checkButton(page).click()
    await expect(checkButton(page)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(read).toContain('Wie @smith2020/*#check*/ und')
    await expect(page.getByLabel('Notiz zur Prüfung')).toBeFocused()
    await page.keyboard.type('Jahr prüfen')
    await expect.poll(read).toContain('Wie @smith2020/*#check: Jahr prüfen*/ und')
    // Enter goes back to the line, and from there out of the card.
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await expect(chips(page).first()).toHaveClass(/check/)
    await expect(chips(page).first().locator('.cm-cite-flag')).toBeVisible()
    // The comment is part of the chip: no comment pill beside it.
    await expect(page.locator('.cm-content .cm-comment-pill')).toHaveCount(0)
    await expect(chips(page)).toHaveCount(5)

    await chips(page).first().click()
    await checkButton(page).click()
    await expect.poll(read).toContain('Wie @smith2020 und')
    expect(await read()).not.toContain('check')
  } finally {
    await app.close()
  }
})

test('a place that needs a citation is one fixed row, with nothing to type', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Die Zahl stimmt')
    await belegButton(page).click()
    // The last row, always there, also when words are typed and no work matches.
    await expect(results(page).last()).toContainText('Beleg fehlt')
    await page.keyboard.type('keinwerk')
    await expect(results(page).last()).toContainText('Beleg fehlt')
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press('Backspace')
    await expect(results(page)).toHaveCount(4)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Die Zahl stimmt/*#cite-needed*/')
    await expect(card(page)).toHaveCount(0)
    const needed = page.locator('.cm-content .cm-cite-needed')
    await expect(needed).toHaveText('Beleg fehlt')
    // Not a citation: no chip of the five, and nothing the export would show.
    await expect(chips(page)).toHaveCount(5)
  } finally {
    await app.close()
  }
})

test('a place that needs a citation takes works in its place, and can be removed', async () => {
  const { app, page } = await openWith('Das stimmt/*#cite-needed*/. Und das/*#cite-needed*/.\n')
  try {
    const needed = page.locator('.cm-content .cm-cite-needed')
    await expect(needed).toHaveCount(2)
    await needed.first().click()
    await expect(card(page)).toBeVisible()
    await page.keyboard.type('smith')
    await page.keyboard.press('Enter')
    await expect.poll(read).toContain('Das stimmt @smith2020. Und das/*#cite-needed*/.')
    // The card goes on with the citation that took its place.
    await expect(names(page)).toHaveText([/^Smith 2020/])
    await page.keyboard.press('Escape')
    await expect(needed).toHaveCount(1)

    await needed.click()
    await expect(results(page).last()).toContainText('Kein Beleg nötig')
    await results(page).last().click()
    await expect.poll(read).toBe('Das stimmt @smith2020. Und das.\n')
    await expect(card(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('several works are cited one after the other in the same line', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Mehrere Studien')
    await belegButton(page).click()
    for (const name of ['smith', 'viele', 'jones']) {
      await page.keyboard.type(name)
      await page.keyboard.press('Enter')
      // Out of the empty place, to the next work.
      await page.keyboard.press('Tab')
    }
    // Next to each other, with a space: Typst prints them as one group.
    await expect.poll(read).toContain('Mehrere Studien @smith2020 @many2018 @jones2019')
    // A work that is in the citation already is marked so, and choosing it leads to it.
    await page.keyboard.type('smith')
    await expect(results(page).first()).toContainText('steht schon hier')
    await page.keyboard.press('Enter')
    await expect(works(page)).toHaveCount(3)
    await page.keyboard.press('Escape')
    await expect(chips(page)).toHaveCount(6)
    await expect(chips(page).nth(5)).toHaveText(
      '(Smith 2020; A et al. 2018; Jones und Müller 2019)',
    )
  } finally {
    await app.close()
  }
})

test('Enter takes only a work that is marked: with nothing typed it closes the card', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').focus()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Ein Satz')
    await belegButton(page).click()
    // Nothing is typed: the list is a place to begin, none of its works is marked.
    await expect(results(page)).toHaveCount(4)
    await expect(card(page).locator('[aria-selected="true"]')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await saved(page)
    expect(await read()).toMatch(/Ein Satz\n?$/)

    await belegButton(page).click()
    await page.keyboard.type('smith')
    await expect(card(page).locator('[aria-selected="true"]')).toContainText('Smith 2020')
    await page.keyboard.press('Enter')
    // A page is the work's place, although "19" is in the year of another work: no work is
    // offered for it, and Enter is done.
    await page.keyboard.type('S. 19')
    await expect(results(page)).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await expect.poll(read).toContain('Ein Satz @smith2020[S. 19]')

    // Opened again and closed with Enter, nothing more is cited.
    await chips(page).last().click()
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveCount(0)
    await saved(page)
    expect(await read()).toMatch(/Ein Satz @smith2020\[S\. 19\]\n?$/)
  } finally {
    await app.close()
  }
})

test('Backspace behind a work chooses it, a second press removes it', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019 zeigt.\n')
  try {
    await chips(page).first().click()
    await page.keyboard.press('End')
    await expect(chosen(page)).toHaveCount(0)
    await page.keyboard.press('Backspace')
    await expect(chosen(page)).toContainText('Jones und Müller 2019')
    expect(await read()).toContain('@smith2020 @jones2019')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('Wie @smith2020 zeigt.')
    await expectLine(page, '[Smith 2020]')
  } finally {
    await app.close()
  }
})

test('the form belongs to the whole group: one choice in the editor sets it for all', async () => {
  const { app, page } = await openWith('Wie @smith2020 @jones2019[S. 4] zeigen.\n')
  try {
    await expect(chips(page)).toHaveText(['(Smith 2020; Jones und Müller 2019, S. 4)'])
    await chips(page).first().click()
    await expect(formButton(page)).toHaveAttribute('title', /ganzen Belegs/)
    await chooseForm(page, 'Nur Jahr')
    await expect
      .poll(read)
      .toContain(
        'Wie #cite(<smith2020>, form: "year") #cite(<jones2019>, supplement: [S. 4], form: "year") zeigen.',
      )

    // Silencing a group silences all of it, instead of leaving an empty place in the PDF.
    await chooseForm(page, 'Nur in der Bibliografie')
    await expect.poll(read).toContain('form: none) #cite(<jones2019>')

    await chooseForm(page, 'Als Beleg')
    await expect.poll(read).toContain('Wie @smith2020 @jones2019[S. 4] zeigen.')
  } finally {
    await app.close()
  }
})

test('only the group that was edited is made equal, other mixed groups stay as they are', async () => {
  const { app, page } = await openWith(
    '@smith2020 #cite(<jones2019>, form: "prose")\n\nEin Absatz.\n',
  )
  try {
    // Typing elsewhere leaves the old, mixed group alone.
    await page.locator('.cm-content').getByText('Ein Absatz.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Mehr')
    await expect.poll(read).toContain('Ein Absatz. Mehr')
    expect(await read()).toContain('@smith2020 #cite(<jones2019>, form: "prose")')

    // Editing a citation of the group makes the group equal.
    await chips(page).first().click()
    await page.keyboard.type('2')
    await expect
      .poll(read)
      .toContain(
        '#cite(<smith2020>, supplement: [S. 2], form: "prose") #cite(<jones2019>, form: "prose")',
      )
  } finally {
    await app.close()
  }
})

test('works added to a citation take its form', async () => {
  const { app, page } = await openWith('Wie #cite(<smith2020>, form: "prose").\n')
  try {
    await chips(page).first().click()
    await page.keyboard.press('End')
    await page.keyboard.type('jones')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    await page.keyboard.type('viele')
    await page.keyboard.press('Enter')
    await expect
      .poll(read)
      .toContain(
        'Wie #cite(<smith2020>, form: "prose") #cite(<jones2019>, form: "prose") #cite(<many2018>, form: "prose").',
      )
    await page.keyboard.press('Escape')
    await expect(chips(page)).toHaveText(['Smith (2020); Jones und Müller (2019); A et al. (2018)'])
  } finally {
    await app.close()
  }
})

test('a group of citations is one chip, edited together, with the works in one line', async () => {
  const { app, page } = await openWith(
    'Wie @smith2020 @jones2019[S. 4] @many2018 zeigen. Und @smith2020.\n',
  )
  try {
    // One chip for the three that print together, and one for the single citation.
    await expect(chips(page)).toHaveText([
      '(Smith 2020; Jones und Müller 2019, S. 4; A et al. 2018)',
      '(Smith 2020)',
    ])
    await chips(page).first().click()
    await expectLine(page, '[Smith 2020] [Jones und Müller 2019, S. 4] [A et al. 2018]')

    // Each work keeps its own page reference and check mark.
    await blank(page, 2).click()
    await page.keyboard.type('9')
    await names(page).first().click()
    await checkButton(page).click()
    await expect
      .poll(read)
      .toContain('Wie @smith2020/*#check*/ @jones2019[S. 4] @many2018[S. 9] zeigen.')

    // The chosen work is taken out of the group; the white space goes with it.
    await names(page).nth(1).click()
    await removeButton(page).click()
    await expect.poll(read).toContain('Wie @smith2020/*#check*/ @many2018[S. 9] zeigen.')
    await names(page).nth(1).click()
    await removeButton(page).click()
    await expect.poll(read).toContain('Wie @smith2020/*#check*/ zeigen.')
    // The last one is the citation itself.
    await names(page).first().click()
    await removeButton(page).click()
    await expect.poll(read).toContain('Wie  zeigen.')
    await expect(card(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a citation with words is one chip in the continuous view and beside the sheet, and words and keys in the sheet’s card', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Ein Satz mit Worten #[vgl. @smith2020[S. 7]; anders @jones2019] und weiter.\n',
  )
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await expect(chips(page)).toHaveText(['(vgl. Smith 2020, S. 7; anders Jones und Müller 2019)'])
    // The card of the sheet has the words and the keys, and none of the block's brackets.
    const card = page.locator('[role=option][data-path="methoden/design.typ"]')
    await expect(card).toContainText('mit Worten vgl. @smith2020[S. 7]; anders @jones2019 und')
    // Beside the sheet it is read as it is written in the editor.
    await card.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Daneben öffnen' }).click()
    const side = page.getByRole('region', { name: /nur zum Lesen/ })
    await expect(side.locator('.cm-cite')).toHaveText([
      '(vgl. Smith 2020, S. 7; anders Jones und Müller 2019)',
    ])
    await expect(side.locator('.cm-content')).not.toContainText('#[')
    // And in the continuous view of the group.
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const flow = page.locator('[data-testid=flow] .cm-content')
    await expect(flow.locator('.cm-cite').first()).toHaveText(
      '(vgl. Smith 2020, S. 7; anders Jones und Müller 2019)',
    )
    await expect(flow).not.toContainText('#[')
  } finally {
    await app.close()
  }
})

test('a literature file can be CSL data: its works are cited like any other, and the file is followed', async () => {
  // As Zotero writes it: a list of works, the citation key as the id.
  const external = join(sandbox.base, 'zotero-export.json')
  const works = (year: number): string =>
    JSON.stringify([
      {
        id: 'unknown1',
        type: 'book',
        title: 'Briefe',
        author: [{ family: 'Beethoven', given: 'Ludwig', 'non-dropping-particle': 'van' }],
        issued: { 'date-parts': [[year]] },
      },
      { id: 'http://zotero.org/users/1/items/XY', type: 'book', title: 'Ohne Schlüssel' },
    ])
  await writeFile(external, works(1996))
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_BIB: external } })
  try {
    await openSheet(page, 'methoden/design.typ')
    await expect(chips(page).nth(2)).toHaveClass(/missing/)
    await page.keyboard.press(`${MOD}+,`)
    const settings = page.getByRole('dialog', { name: 'Einstellungen' })
    await settings.getByRole('tab', { name: 'Bibliografie' }).click()
    const files = settings.getByRole('list', { name: 'Bibliografiedateien' }).getByRole('listitem')
    await settings.getByRole('button', { name: 'Datei hinzufügen …' }).click()
    await expect(files).toHaveCount(2)
    await expect(files.nth(1)).toContainText('zotero-export.json')
    // The work without a key that can be cited is not one of the file's works.
    await expect(files.nth(1)).toContainText('1 Werk')
    await settings.getByRole('button', { name: 'Schließen' }).click()
    await expect(chips(page).nth(2)).toHaveText('(van Beethoven 1996)')
    expect(await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')).toContain(
      JSON.stringify(external),
    )

    // Another program writes the file: the editor follows.
    await writeFile(external, works(1997))
    await expect(chips(page).nth(2)).toHaveText('(van Beethoven 1997)')

    // The citation editor says that the file has a work that cannot be cited, and which.
    await chips(page).nth(2).click()
    await expect(card(page).locator('.cm-cite-problems')).toHaveAttribute(
      'title',
      /Zeile 1: Mit „http:\/\/zotero\.org\/users\/1\/items\/XY“ lässt sich kein Beleg schreiben/,
    )
  } finally {
    await app.close()
  }
})

test('the literature files are a list in the settings: one from outside the project is added, read where it is, and the first one taken out', async () => {
  const external = join(sandbox.base, 'zotero-export.bib')
  await writeFile(external, '@book{unknown1, author = {Neu, Nora}, title = {Neu}, year = {2024}}\n')
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_BIB: external } })
  try {
    await openSheet(page, 'methoden/design.typ')
    await expect(chips(page).nth(2)).toHaveClass(/missing/)

    // The citation editor does not show the files; their list is on the settings' "Bibliografie" page.
    await belegButton(page).click()
    await expect(card(page)).not.toContainText('library.bib')
    await page.keyboard.press('Escape')
    await page.keyboard.press(`${MOD}+,`)
    const settings = page.getByRole('dialog', { name: 'Einstellungen' })
    await settings.getByRole('tab', { name: 'Bibliografie' }).click()
    const files = settings.getByRole('list', { name: 'Bibliografiedateien' }).getByRole('listitem')
    await expect(files).toHaveCount(1)
    await expect(files.first()).toContainText('library.bib')
    await expect(files.first()).toContainText('Im Projektordner')
    await expect(files.first()).toContainText(/\d+ Werke?/)

    // A second file is added after it: its works come to the ones there.
    await settings.getByRole('button', { name: 'Datei hinzufügen …' }).click()
    await expect(files).toHaveCount(2)
    await expect(files.nth(1)).toContainText('zotero-export.bib')
    await expect(files.nth(1)).toContainText('1 Werk')
    await expect(chips(page).nth(2)).toHaveText('(Neu 2024)')
    await expect(chips(page).first()).not.toHaveClass(/missing/)
    expect(await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')).toMatch(
      /bibliography = \[\s*"library\.bib"/,
    )

    // The project's own file is taken out of the list: its works are no longer there, the file is.
    await settings.getByRole('button', { name: 'library.bib entfernen' }).click()
    await expect(files).toHaveCount(1)
    await expect(chips(page).first()).toHaveClass(/missing/)
    await settings.getByRole('button', { name: 'Schließen' }).click()

    // The project names the file where it is; nothing was copied into the project.
    const toml = await readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
    expect(toml).toContain(`bibliography = ${JSON.stringify(external)}`)
    expect(await readFile(join(sandbox.projectDir, 'library.bib'), 'utf8')).toBe(BIB)

    // Another program writes the file: the editor follows.
    await writeFile(
      external,
      '@book{unknown1, author = {Neu, Nora}, title = {Neu}, year = {2025}}\n@book{smith2020, author = {Smith, John}, year = {1999}}\n',
    )
    await expect(chips(page).nth(2)).toHaveText('(Neu 2025)')
    await expect(chips(page).first()).toHaveText('(Smith 1999)')

    // The Bibliografie tab says which file the works come from, and when it is gone; the line leads
    // to the list, where the file can be pointed to again.
    await page
      .locator('.toolbar')
      .getByRole('button', { name: 'Seitenleiste', exact: true })
      .click()
    const pane = page.getByRole('complementary', { name: 'Seitenleiste' })
    await expect(pane.getByRole('button', { name: 'zotero-export.bib', exact: true })).toBeVisible()
    await rm(external)
    await pane.getByRole('button', { name: 'zotero-export.bib fehlt' }).click()
    await expect(files.first()).toContainText('Datei fehlt')
    await expect(settings.getByRole('button', { name: 'Neu verknüpfen …' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test(
  'a citation is on a pale ground, one to check is yellow, one not in the library has a dashed red outline, and a place that needs one is red',
  POINTER,
  async () => {
    const { app, page } = await openWith(
      'Normal @smith2020, geprüft @jones2019/*#check*/\n\nFehlt @unknown1 und hier/*#cite-needed*/.\n',
    )
    try {
      const style = (selector: string, n: number) =>
        page
          .locator(selector)
          .nth(n)
          .evaluate((el) => {
            const css = getComputedStyle(el)
            return { ground: css.backgroundColor, line: css.outlineStyle }
          })
      const token = (name: string) =>
        page.evaluate((v) => {
          const probe = document.createElement('span')
          probe.style.backgroundColor = `var(${v})`
          document.body.append(probe)
          const color = getComputedStyle(probe).backgroundColor
          probe.remove()
          return color
        }, name)
      await expect(chips(page)).toHaveCount(3)
      // A normal one is on a pale ground, quieter than the selection's, which it gets on hover.
      const pale = (await style('.cm-content .cm-cite', 0)).ground
      expect(pale).not.toBe('rgba(0, 0, 0, 0)')
      expect(pale).not.toBe(await token('--color-selection'))
      await chips(page).first().hover()
      await expect
        .poll(async () => (await style('.cm-content .cm-cite', 0)).ground)
        .toBe(await token('--color-selection'))
      expect((await style('.cm-content .cm-cite', 1)).ground).toBe(await token('--color-mark'))
      const missing = await style('.cm-content .cm-cite', 2)
      expect(missing.line).toBe('dashed')
      expect(missing.ground).toBe('rgba(0, 0, 0, 0)')
      const needed = await style('.cm-content .cm-cite-needed', 0)
      expect(needed.ground).toBe(await token('--color-danger-ground'))
      // No question mark in front of the text.
      await expect(page.locator('.cm-content .cm-cite-needed')).toHaveText('Beleg fehlt')
      expect(
        await page
          .locator('.cm-content .cm-cite-needed')
          .evaluate((el) => getComputedStyle(el, '::before').content),
      ).toMatch(/^(none|normal)$/)
    } finally {
      await app.close()
    }
  },
)

const tip = (page: Page) => page.locator('.cm-chip-tooltip')

test(
  'hovering a chip shows the whole work: title, authors, year, and where it appeared',
  POINTER,
  async () => {
    const { app, page } = await open()
    try {
      // Nothing shows until the pointer rests on the chip.
      await expect(tip(page)).toHaveCount(0)
      await chips(page).first().hover()
      await expect(tip(page)).toBeVisible()
      await expect(tip(page)).toContainText('Eine Studie')
      await expect(tip(page)).toContainText('Smith, John')
      await expect(tip(page)).toContainText('2020')
      await expect(tip(page)).toContainText('Zeitschrift')
      // A group tells every work, with its full author list.
      await page.mouse.move(0, 0)
      await expect(tip(page)).toHaveCount(0)
      await chips(page).nth(1).hover()
      await expect(tip(page)).toContainText('Ein Buch')
      await expect(tip(page)).toContainText('Jones, Mary; Müller, Jörg')
      // It follows the pointer away, and a click (which opens the editor) ends it.
      await chips(page).first().hover()
      await expect(tip(page)).toBeVisible()
      await chips(page).first().click()
      await expect(tip(page)).toHaveCount(0)
      await expect(card(page)).toBeVisible()
    } finally {
      await app.close()
    }
  },
)

test(
  'the tooltip of a chip says what is wrong with it: a missing work, a mark to check, a citation that prints nothing',
  POINTER,
  async () => {
    const { app, page } = await openWith(
      'Fehlt @unknown1, geprüft @smith2020/*#check: Jahr prüfen*/ und #cite(<jones2019>, form: none).\n',
    )
    try {
      await chips(page).nth(0).hover()
      await expect(tip(page)).toContainText('„unknown1“ steht nicht in der Bibliografie')
      await page.mouse.move(0, 0)
      await chips(page).nth(1).hover()
      await expect(tip(page)).toContainText('Eine Studie')
      await expect(tip(page)).toContainText('Zu prüfen: Jahr prüfen')
      await page.mouse.move(0, 0)
      await chips(page).nth(2).hover()
      await expect(tip(page)).toContainText('Ein Buch')
      await expect(tip(page)).toContainText('nur in der Bibliografie')
    } finally {
      await app.close()
    }
  },
)

test('every citation, and a place without one, is set at the size of the text around it, the pills all as tall', async () => {
  const { app, page } = await openWith(
    'Normal @smith2020[S. 4], im Satz #cite(<jones2019>, form: "prose"), das Jahr ' +
      '#cite(<smith2020>, form: "year"), nicht gedruckt #cite(<smith2020>, form: none), fehlt @unknown1, ohne/*#cite-needed*/.\n' +
      '#quote(block: true, attribution: [vgl. @smith2020[S. 3]])[Ein Zitat.]\n',
  )
  try {
    await expect(chips(page)).toHaveCount(6)
    const sizes = await page
      .locator('.cm-content')
      .evaluate((content) =>
        Array.from(
          content.querySelectorAll('.cm-cite, .cm-cite-needed, .cm-quote-source-text'),
        ).map(
          (el) =>
            getComputedStyle(el).fontSize === getComputedStyle(el.closest('.cm-line')!).fontSize,
        ),
      )
    expect(sizes).toEqual(Array(8).fill(true))
    // The pills are all as tall, the dashed ones (not in the library, not printed) and the place
    // without a citation too.
    const heights = await page
      .locator('.cm-content')
      .evaluate((content) =>
        Array.from(content.querySelectorAll('.cm-cite:not(.prose), .cm-cite-needed')).map((el) =>
          Math.round(el.getBoundingClientRect().height),
        ),
      )
    expect(new Set(heights).size).toBe(1)
    // Only the citation in the sentence is underlined text; the others are pills.
    await expect(page.locator('.cm-content .cm-cite.prose')).toHaveText(['Jones und Müller (2019)'])
  } finally {
    await app.close()
  }
})
