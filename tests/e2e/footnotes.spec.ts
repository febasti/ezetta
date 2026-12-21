import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, uncaughtErrors } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `Die Studie folgt einem qualitativen Design.#footnote[Siehe @smith2020[S. 14] für die Begründung.] Die Stichprobe war zielgerichtet.#footnote[Auswahlkriterien: Erfahrung, Alter.]

Ein zweiter Absatz mit _Betonung_.#footnote[Kurz.]

/* Eine Notiz in einem Kommentar zählt nicht: #footnote[nein] */ Und ein \`Raw #footnote[auch nicht]\`.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  // The sheet before "design" in project order has one note of its own.
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = (path = SHEET) => readFile(join(sandbox.projectDir, path), 'utf8')

async function open(path = 'methoden/design.typ') {
  return launchAt(sandbox, `${path}`)
}

const markers = (page: Page) => page.locator('.cm-content .cm-footnote-marker')
const cards = (page: Page) => page.locator('.cm-note-card')
/** The footnote display is set in the settings window, on the Editor page. */
async function editorSettings(
  page: Page,
  change: (dialog: ReturnType<Page['getByRole']>) => Promise<unknown>,
): Promise<void> {
  await page.keyboard.press(`${MOD}+,`)
  const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
  await dialog.getByRole('tab', { name: 'Text und Ansicht' }).click()
  await change(dialog)
  await dialog.getByRole('button', { name: 'Schließen' }).click()
  await expect(dialog).toHaveCount(0)
}

/** The three ways to show and write footnotes: margin notes (the default), a list, floating cards. */
async function setMode(
  page: Page,
  name: 'Am Rand' | 'Liste unter dem Text' | 'Karte beim Anklicken',
) {
  await editorSettings(page, (dialog) =>
    dialog.getByRole('radiogroup', { name: 'Fußnoten' }).getByRole('radio', { name }).click(),
  )
}
/** The margin card of the note that is open: it holds the small editor. */
const editing = (page: Page) => page.locator('.cm-note-card.editing')

const tool = (page: Page, name: string) =>
  page.locator('.toolbar').getByRole('button', { name, exact: true })

test('shows each footnote as a superscript number with a card in the margin, level with it', async () => {
  const { app, page } = await open()
  try {
    await expect(markers(page)).toHaveText(['2', '3', '4']) // the earlier sheet has note 1
    await expect(cards(page)).toHaveCount(3)
    await expect(cards(page).nth(0)).toContainText('Siehe (smith2020, S. 14) für die Begründung.')
    await expect(cards(page).nth(1)).toContainText('Auswahlkriterien')

    const text = await page.locator('.cm-content').innerText()
    expect(text).not.toContain('#footnote[Siehe')
    expect(text).not.toContain('#footnote[Auswahl')
    expect(text).not.toContain('nein') // notes in comments and raw text are not notes, and stay as written
    expect(text).toContain('#footnote[auch nicht]')

    // The cards are to the right of the text, in order, and do not overlap.
    const boxes = await cards(page).evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()),
    )
    const lineRight = await page
      .locator('.cm-content .cm-line')
      .first()
      .evaluate((el) => el.getBoundingClientRect().right)
    for (const box of boxes) expect(box.left).toBeGreaterThan(lineRight)
    for (let i = 1; i < boxes.length; i += 1)
      expect(boxes[i]!.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom)
    // Each card is level with its marker (or pushed down by the one above it).
    const markerTop = await markers(page)
      .first()
      .evaluate((el) => el.getBoundingClientRect().top)
    expect(Math.abs(boxes[0]!.top - markerTop)).toBeLessThan(30)
  } finally {
    await app.close()
  }
})

test('many colliding notes all get a card, and a card stays put while the sheet scrolls', async () => {
  // Twelve paragraphs with four notes each, so the cards stand in a column far longer than the text
  // they belong to, then a long stretch of text to scroll through.
  const dense = Array.from(
    { length: 12 },
    (_, p) =>
      `Absatz ${p + 1}. ` +
      Array.from(
        { length: 4 },
        (_, i) => `Satz ${i + 1}.#footnote[Anmerkung ${p * 4 + i + 1}.]`,
      ).join(' '),
  ).join('\n\n')
  const filler = Array.from({ length: 60 }, (_, i) => `Füllabsatz ${i + 1}.`).join('\n\n')
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ [SHEET]: `${dense}\n\n${filler}\n` })
  const { app, page } = await open()
  try {
    const scroller = page.locator('.cm-scroller')
    const numbers = (): Promise<number[]> =>
      cards(page).evaluateAll((els) =>
        els.map((el) => Number(el.querySelector('.cm-note-number')?.textContent)),
      )
    const tops = (): Promise<Record<number, number>> =>
      cards(page).evaluateAll((els) =>
        Object.fromEntries(
          els.map((el) => [
            Number(el.querySelector('.cm-note-number')?.textContent),
            parseFloat((el as HTMLElement).style.top),
          ]),
        ),
      )
    const scrollTo = async (y: number): Promise<void> => {
      await scroller.evaluate((el, top) => (el.scrollTop = top), y)
      await page.waitForTimeout(300)
    }
    /** The numbers of the cards that are in the visible part of the sheet. */
    const inView = (): Promise<number[]> =>
      cards(page).evaluateAll((els) => {
        const sc = document.querySelector('.cm-scroller') as HTMLElement
        return els
          .filter((el) => {
            const top = parseFloat((el as HTMLElement).style.top)
            return top + el.clientHeight > sc.scrollTop && top < sc.scrollTop + sc.clientHeight
          })
          .map((el) => Number(el.querySelector('.cm-note-number')?.textContent))
      })

    await expect(cards(page).first()).toBeVisible()
    // The notes of the first sheet's own note come first: the sheet's notes are 2 to 49.
    expect(await inView()).toContain(2)

    // Scrolling down past the text of the notes, the column goes on: every card is reached, in order.
    const seen = new Set<number>()
    for (let y = 0; y <= 2200; y += 150) {
      await scrollTo(y)
      for (const n of await inView()) seen.add(n)
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: 48 }, (_, i) => i + 2))

    // A card does not move when the notes above it leave the drawn part of the text.
    await scrollTo(0)
    let before = await tops()
    for (let y = 100; y <= 1800; y += 100) {
      await scrollTo(y)
      const now = await tops()
      for (const [n, top] of Object.entries(now))
        if (before[Number(n)] !== undefined)
          expect(top, `card ${n} at ${y}`).toBe(before[Number(n)])
      before = { ...before, ...now }
    }
    expect((await numbers()).length).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

test('a long note runs to its end, and is cut short only where the next card follows close', async () => {
  const long = (n: number) =>
    Array.from({ length: 14 }, (_, i) => `Anmerkung ${n}, Satz ${i + 1} mit etwas Text.`).join(' ')
  const filler = Array.from({ length: 30 }, (_, i) => `Füllabsatz ${i + 1}.`).join('\n\n')
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: `Allein.#footnote[${long(1)}]\n\n${filler}\n\nGedrängt.#footnote[${long(2)}] Gleich danach.#footnote[Kurz.]\n`,
  })
  const { app, page } = await open()
  try {
    // (The sheet before this one has note 1.)
    const card = (n: number) =>
      cards(page).filter({
        has: page.locator('.cm-note-number', { hasText: new RegExp(`^${n}$`) }),
      })
    /** A card's words: how many lines show, and whether some are hidden. */
    const words = (n: number) =>
      card(n)
        .locator('.cm-note-text')
        .evaluate((text) => ({
          lines: Math.round(text.clientHeight / parseFloat(getComputedStyle(text).lineHeight)),
          cut: text.scrollHeight > text.clientHeight + 1,
        }))
    // The first note has the margin to itself down to the next: it shows all its lines.
    await expect(card(2)).toBeVisible()
    await expect.poll(() => words(2)).toMatchObject({ cut: false })
    expect((await words(2)).lines).toBeGreaterThan(6)

    await page.locator('.cm-scroller').evaluate((el) => (el.scrollTop = el.scrollHeight))
    // The second is followed by a note in the same line: it is cut to what fits above that one.
    await expect(card(4)).toBeVisible()
    await expect.poll(async () => (await words(3)).cut).toBe(true)
    const second = (await card(3).boundingBox())!
    const third = (await card(4).boundingBox())!
    expect(third.y).toBeGreaterThanOrEqual(second.y + second.height)
    // The layout settles: the cut does not flip back and forth.
    const settled = await cards(page).evaluateAll((els) => els.map((el) => el.outerHTML))
    await page.waitForTimeout(500)
    expect(await cards(page).evaluateAll((els) => els.map((el) => el.outerHTML))).toEqual(settled)

    // Opened, the note is written whole in its card.
    await card(3).click()
    await expect(editing(page)).toContainText('Anmerkung 2, Satz 14')
  } finally {
    await app.close()
  }
})

test('a click lands on the line clicked after the margin narrowed the text', async () => {
  const { app, page } = await open()
  try {
    await expect(cards(page)).toHaveCount(3)
    // The first paragraph wraps once the text makes room for the cards. Measured at the full
    // width, every line below it would be off by a line.
    await page.locator('.cm-content').getByText('Ein zweiter Absatz').click()
    await page.keyboard.press('Home')
    await page.keyboard.type('X')
    await expect.poll(() => read()).toContain('\nXEin zweiter Absatz')
  } finally {
    await app.close()
  }
})

test('the text keeps its place from a sheet with margin notes to one without', async () => {
  const { app, page } = await open()
  try {
    await expect(cards(page)).toHaveCount(3)
    const textLeft = () =>
      page
        .locator('.cm-content .cm-line')
        .first()
        .evaluate((line) => line.getBoundingClientRect().left)
    const withNotes = await textLeft()
    await page.locator('[role=option][data-path="methoden/auswertung.typ"]').click()
    await expect(page.locator('.cm-content')).toContainText('Die Auswertung folgt später.')
    await expect(cards(page)).toHaveCount(0)
    expect(Math.abs((await textLeft()) - withNotes)).toBeLessThan(1)
  } finally {
    await app.close()
  }
})

test('the source is shown only in Quelltext mode, not where the selection touches a note', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('Ein zweiter Absatz').click({ clickCount: 3 })
    // A selection over the note highlights its marker, and the source stays hidden.
    await expect(page.locator('.cm-footnote-marker.selected')).toHaveCount(1)
    expect(await content.innerText()).not.toContain('#footnote[Kurz.]')
    await page.locator('footer').getByRole('button', { name: 'Quelltext' }).click()
    await expect(content).toContainText('#footnote[Siehe @smith2020[S. 14] für die Begründung.]')
    await expect(markers(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a click on a marker or a card writes the note in its margin card, and edits go into the text', async () => {
  const { app, page } = await open()
  try {
    await markers(page).nth(2).click()
    const card = editing(page)
    await expect(card).toHaveCount(1)
    await expect(card.locator('.cm-content')).toHaveText('Kurz.')
    await expect(page.locator('.cm-note-editor')).toHaveCount(0)
    await expect(markers(page).nth(2)).toHaveClass(/active/)
    await expect(cards(page).nth(2)).toHaveClass(/active/)
    await page.keyboard.type(' Mehr Text.')
    await expect.poll(read).toContain('#footnote[Kurz. Mehr Text.]')

    // One undo history: undo in the card reverts the main text, and the card follows.
    await page.keyboard.press(`${MOD}+z`)
    await expect.poll(read).toContain('#footnote[Kurz.]')
    await expect(card.locator('.cm-content')).toHaveText('Kurz.')

    // Formatting works inside a note, and Escape closes it with the caret after the marker.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press(`${MOD}+i`)
    await expect.poll(read).toContain('#footnote[_Kurz._]')
    await page.keyboard.press('Escape')
    await expect(editing(page)).toHaveCount(0)
    await expect(cards(page).nth(2)).toContainText('Kurz.')

    await cards(page).nth(0).click()
    // The citation in the note is a chip here too (this project has no library, so it shows the key).
    await expect(editing(page).locator('.cm-content')).toContainText('Siehe (smith2020, S. 14)')
    // Another card takes over: only one note is open.
    await cards(page).nth(1).click()
    await expect(editing(page)).toHaveCount(1)
    await expect(editing(page).locator('.cm-content')).toContainText('Auswahlkriterien')
  } finally {
    await app.close()
  }
})

test('a bracket or a backslash at the end is held back in the card until the note fits again', async () => {
  const { app, page } = await open()
  try {
    await markers(page).nth(2).click()
    const host = editing(page).locator('.cm-note-edit')
    await expect(host.locator('.cm-content')).toHaveText('Kurz.')
    await page.keyboard.press('End')
    // A lone `[` would leave the note open to the end of the sheet.
    await page.keyboard.type(' [sic', { delay: 20 })
    await expect(host).toHaveAttribute('aria-invalid', 'true')
    expect(await read()).toContain('#footnote[Kurz.]')
    await page.keyboard.type('] a 5\\', { delay: 20 })
    // A backslash at the end would escape the note's closing bracket.
    await expect(host).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('#footnote[Kurz. [sic] a 5]')
    await page.keyboard.type('\\ b]', { delay: 20 })
    // A lone `]` would end the note there.
    await expect(host).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('#footnote[Kurz. [sic] a 5\\\\ b]')
    await page.keyboard.press('Backspace')
    await expect(host).not.toHaveAttribute('aria-invalid', 'true')
    await expect(editing(page)).toHaveCount(1)
    expect(await read()).toContain('_Betonung_.#footnote[Kurz. [sic] a 5\\\\ b]\n')
  } finally {
    await app.close()
  }
})

test('a note left while its text is held back keeps the words, the lone sign escaped', async () => {
  const { app, page } = await open()
  try {
    // Left with a press in the text: a lone dollar sign would open a formula to the next one.
    await markers(page).nth(2).click()
    const host = editing(page).locator('.cm-note-edit')
    await expect(host.locator('.cm-content')).toHaveText('Kurz.')
    await page.keyboard.press('End')
    await page.keyboard.type(' Es kostet 5 $ je Stück, sagt Meier.', { delay: 10 })
    await expect(host).toHaveAttribute('aria-invalid', 'true')
    await expect.poll(read).toContain('#footnote[Kurz. Es kostet 5 ]')
    await page.locator('.cm-content > .cm-line', { hasText: 'Die Studie folgt' }).click()
    await expect(editing(page)).toHaveCount(0)
    await expect
      .poll(read)
      .toContain('_Betonung_.#footnote[Kurz. Es kostet 5 \\$ je Stück, sagt Meier.]\n')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a note left with Escape while its text is held back keeps the words too', async () => {
  const { app, page } = await open()
  try {
    // A bracket without its partner.
    await markers(page).nth(1).click()
    await expect(editing(page).locator('.cm-note-edit .cm-content')).toContainText(
      'Auswahlkriterien',
    )
    await page.keyboard.press('End')
    await page.keyboard.type(' [sic und mehr', { delay: 10 })
    await expect(editing(page).locator('.cm-note-edit')).toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect
      .poll(read)
      .toContain('#footnote[Auswahlkriterien: Erfahrung, Alter. \\[sic und mehr]\n')
    // Typing goes on behind the note, and nothing else in the sheet changed.
    await page.keyboard.type('X')
    await expect.poll(read).toContain('\\[sic und mehr]X\n')
    expect(await read()).toContain('#footnote[Siehe @smith2020[S. 14] für die Begründung.]')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

/** Sends a copy or a paste event to the open note's editor, as the system does. */
async function clipboard(page: Page, type: 'copy' | 'paste', plain = ''): Promise<void> {
  await page.evaluate(
    ([kind, text]) => {
      const data = new DataTransfer()
      if (kind === 'paste') data.setData('text/plain', text!)
      document
        .querySelector('.cm-note-card.editing .cm-content')!
        .dispatchEvent(
          new ClipboardEvent(kind!, { clipboardData: data, bubbles: true, cancelable: true }),
        )
    },
    [type, plain],
  )
}

test('text pasted into a note from another program is escaped; what the app copied is markup', async () => {
  const { app, page } = await open()
  try {
    await markers(page).nth(2).click()
    const content = editing(page).locator('.cm-note-edit .cm-content')
    await expect(content).toHaveText('Kurz.')
    await page.keyboard.press('End')
    await page.keyboard.type(' *b*', { delay: 20 })
    await expect.poll(read).toContain('#footnote[Kurz. *b*]')
    await page.keyboard.press(`${MOD}+a`)
    await clipboard(page, 'copy')
    await page.keyboard.press('End')
    // A price is no formula, `#tag` no call, `*x*` no emphasis, and `]` does not end the note.
    await clipboard(page, 'paste', ' $1,200 #tag *x*] ')
    await expect.poll(read).toContain('#footnote[Kurz. *b* \\$1,200 \\#tag \\*x\\*\\] ]')
    await clipboard(page, 'paste', 'Kurz. *b*')
    await expect.poll(read).toContain('#footnote[Kurz. *b* \\$1,200 \\#tag \\*x\\*\\] Kurz. *b*]')
  } finally {
    await app.close()
  }
})

test('a link made in an open note is written into the note, and a tool with no place there does nothing', async () => {
  const { app, page } = await open()
  try {
    await markers(page).nth(2).click()
    await expect(editing(page).locator('.cm-content')).toHaveText('Kurz.')
    // The window that asks for the address takes the focus: the link still lands in the note.
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press(`${MOD}+Shift+k`)
    const dialog = page.getByRole('dialog', { name: 'Hyperlink' })
    await dialog.getByRole('textbox').fill('example.org/quelle')
    await dialog.getByRole('textbox').press('Enter')
    await expect.poll(read).toContain('#footnote[#link("https://example.org/quelle")[Kurz.]]')
    // The note is open again, to go on writing.
    await expect(editing(page)).toHaveCount(1)

    // A heading, a figure or a formula has no place in a note: their keys and tools write nothing.
    const before = await read()
    await page.keyboard.press(`${MOD}+Alt+1`)
    await page.keyboard.press(`${MOD}+Alt+b`)
    await tool(page, 'Fußnote').click()
    await page.keyboard.type('!')
    await expect.poll(read).toContain('!]')
    expect((await read()).replace('!]', ']')).toBe(before)
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('a note closed and opened again before the next frame takes what is typed', async () => {
  const { app, page } = await open()
  try {
    await markers(page).nth(2).click()
    await expect(editing(page).locator('.cm-content')).toHaveText('Kurz.')
    // Frames come late, as on a slow or a virtual computer: the window that asks for the address
    // closes the note, and it is opened again before the margin draws its card anew.
    await page.evaluate(() => {
      const draw = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (callback) => window.setTimeout(() => draw(callback), 1000)
    })
    await page.keyboard.press(`${MOD}+a`)
    await page.keyboard.press(`${MOD}+Shift+k`)
    const dialog = page.getByRole('dialog', { name: 'Hyperlink' })
    await dialog.getByRole('textbox').fill('example.org/quelle')
    await dialog.getByRole('textbox').press('Enter')
    // The card does not keep the editor it had: that one lost the focus.
    await expect(editing(page).locator('.cm-content')).toBeFocused()
    await page.keyboard.type('!')
    await expect.poll(read).toContain('#footnote[#link("https://example.org/quelle")[Kurz.]!]')
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})

test('as floating cards a click on a marker opens the note in a card over the text', async () => {
  const { app, page } = await open()
  try {
    await setMode(page, 'Karte beim Anklicken')
    await expect(cards(page)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Fußnoten' })).toHaveCount(0)
    await markers(page).nth(2).click()
    const editor = page.locator('.cm-note-editor')
    await expect(editor).toBeVisible()
    await expect(editor.locator('.cm-content')).toHaveText('Kurz.')
    await expect(editor.locator('.cm-note-editor-title')).toHaveText('Fußnote 4')
    await page.keyboard.type(' Mehr Text.')
    await expect.poll(read).toContain('#footnote[Kurz. Mehr Text.]')
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('clicking elsewhere closes the open note, in a card and over the text', async () => {
  const { app, page } = await open()
  try {
    await markers(page).first().click()
    await expect(editing(page)).toHaveCount(1)
    await page.locator('.cm-content').getByText('Ein zweiter Absatz').click()
    await expect(editing(page)).toHaveCount(0)

    await setMode(page, 'Karte beim Anklicken')
    await markers(page).first().click()
    await expect(page.locator('.cm-note-editor')).toBeVisible()
    // The card covers the lines under its marker: click in the empty space beside the text.
    const box = (await page.locator('.cm-scroller').first().boundingBox())!
    await page.mouse.click(box.x + box.width - 8, box.y + 80)
    await expect(page.locator('.cm-note-editor')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the Fußnote tool inserts a note at the caret and opens it for typing', async () => {
  const { app, page } = await open()
  try {
    await page.locator('.cm-content').getByText('Ein zweiter Absatz').click()
    await page.keyboard.press('End')
    await tool(page, 'Fußnote').click()
    await expect(editing(page)).toHaveCount(1)
    await page.keyboard.type('Eine neue Notiz')
    await expect.poll(read).toContain('Betonung_.#footnote[Kurz.]#footnote[Eine neue Notiz]')
    await expect(markers(page)).toHaveText(['2', '3', '4', '5'])
    await page.keyboard.press('Escape')

    // The keyboard shortcut does the same, and on an existing note it opens that note.
    await page.locator('.cm-content').getByText('Ein zweiter Absatz').click()
    await page.keyboard.press('Home')
    await page.keyboard.press(`${MOD}+Alt+f`)
    await expect(editing(page)).toHaveCount(1)
    await page.keyboard.type('Vorn')
    await expect.poll(read).toContain('#footnote[Vorn]Ein zweiter')
  } finally {
    await app.close()
  }
})

test('numbers continue across sheets, and can restart at each chapter', async () => {
  sandbox = await createSandbox({
    [SHEET]: 'A#footnote[a] B#footnote[b]\n\n= Kapitel\n\nC#footnote[c] D#footnote[d]\n',
    'content/methoden/auswertung.typ': 'E#footnote[e]\n\n= Neu\n\nF#footnote[f]\n',
  })
  const { app, page } = await open('methoden/auswertung.typ')
  try {
    // Order: einleitung (1 note), design (4 notes), then auswertung.
    await expect(markers(page)).toHaveText(['6', '7'])
    // The project menu has it as a switch: turned, the menu stays open and shows it on.
    await page.locator('.project').click()
    const restart = page.getByRole('menuitemcheckbox', { name: /pro Kapitel neu nummerieren/ })
    await expect(restart).not.toBeChecked()
    await restart.click()
    await expect(restart).toBeChecked()
    // Per chapter: E carries on from the chapter that began in design (C, D), then "Neu" restarts at 1.
    await expect(markers(page)).toHaveText(['3', '1'])
    await expect.poll(() => read('project.toml')).toContain('restart = "chapter"')
    await restart.click()
    await expect(restart).not.toBeChecked()
    await page.keyboard.press('Escape')
    await expect(markers(page)).toHaveText(['6', '7'])
  } finally {
    await app.close()
  }
})

test('footnotes are shown and written in one of three places, and only one can be chosen', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    const dialog = page.getByRole('dialog', { name: 'Einstellungen' })
    await dialog.getByRole('tab', { name: 'Text und Ansicht' }).click()
    const group = dialog.getByRole('radiogroup', { name: 'Fußnoten' })
    await expect(group.getByRole('radio')).toHaveCount(3)
    await expect(group.getByRole('radio', { name: 'Am Rand' })).toBeChecked()
    await group.getByRole('radio', { name: 'Liste unter dem Text' }).click()
    await expect(group.getByRole('radio', { name: 'Am Rand' })).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Schließen' }).click()

    // The list: no margin cards, no floating card, every note in the list.
    const panel = page.getByRole('region', { name: 'Fußnoten' })
    await expect(cards(page)).toHaveCount(0)
    await expect(panel.locator('li')).toHaveCount(3)
    await markers(page).nth(2).click()
    await expect(page.locator('.cm-note-editor')).toHaveCount(0)
    await expect(panel.locator('li').nth(2).locator('.cm-content')).toHaveText('Kurz.')

    await setMode(page, 'Am Rand')
    await expect(page.getByRole('region', { name: 'Fußnoten' })).toHaveCount(0)
    await expect(cards(page)).toHaveCount(3)

    await setMode(page, 'Karte beim Anklicken')
    await expect(cards(page)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Fußnoten' })).toHaveCount(0)
    // The text column is back to its normal width and place.
    await expect(page.locator('.cm-content')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the footnote list lists all notes in order and writes them in place, and replaces the margin when narrow', async () => {
  const { app, page } = await open()
  try {
    await expect(page.locator('.panel')).toHaveCount(0)
    await setMode(page, 'Liste unter dem Text')
    const panel = page.getByRole('region', { name: 'Fußnoten' })
    await expect(panel.locator('li')).toHaveCount(3)
    await expect(panel.locator('li').nth(2)).toContainText('Kurz.')
    await panel.locator('li').nth(1).getByRole('button').click()
    const row = panel.locator('li').nth(1)
    await expect(row.locator('.cm-content')).toContainText('Auswahlkriterien')
    await page.keyboard.type(' Mehr.')
    await expect.poll(read).toContain('Alter. Mehr.]')
    // Another row takes over, and leaving the list closes the note.
    await panel.locator('li').nth(2).getByRole('button').click()
    await expect(panel.locator('.cm-content')).toHaveCount(1)
    await page.locator('.cm-content').getByText('Ein zweiter Absatz').click()
    await expect(panel.locator('.cm-content')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await setMode(page, 'Am Rand')
    await expect(page.getByRole('region', { name: 'Fußnoten' })).toHaveCount(0)

    // With too little room the margin gives way to the list on its own.
    await page.locator('[role=separator][aria-label]').first().focus()
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowRight')
    await expect(cards(page)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Fußnoten' })).toBeVisible()
    await expect(markers(page)).toHaveCount(3)
  } finally {
    await app.close()
  }
})

test('the continuous view shows numbered markers, and a click goes to that note in its sheet', async () => {
  const { app, page } = await launch(sandbox)
  try {
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const flow = page.locator('[data-testid=flow] .cm-content')
    await expect(flow.locator('.cm-footnote-marker')).toHaveText(['2', '3', '4'])
    await flow.locator('.cm-footnote-marker').nth(1).click()
    await expect(page.locator('[data-testid=flow]')).toHaveCount(0)
    await expect(page.locator('.cm-content')).toContainText('Die Studie folgt')
    await expect(markers(page)).toHaveCount(3)
  } finally {
    await app.close()
  }
})

test('a marker is atomic: arrows jump over it, Backspace selects it, a second press deletes it', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('Ein zweiter Absatz').click()
    await page.keyboard.press('End') // right after the marker of note 4
    const before = await markers(page).count()

    // The arrow key steps over the whole marker, and its source never shows.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowRight')
    await expect(content).not.toContainText('#footnote[Kurz.]')
    await expect(markers(page)).toHaveCount(before)

    // Backspace highlights the marker first and leaves the text alone.
    await page.keyboard.press('Backspace')
    await expect(page.locator('.cm-footnote-marker.selected')).toHaveCount(1)
    await expect(markers(page)).toHaveCount(before)
    await page.keyboard.press('Backspace')
    await expect(markers(page)).toHaveCount(before - 1)
    await expect.poll(() => read()).not.toContain('#footnote[Kurz.]')
    expect(await read()).toContain('Ein zweiter Absatz mit _Betonung_.')
    expect(await read()).not.toMatch(/footnote\[Kurz|#footnote\[$|Kurz\.\]/)
  } finally {
    await app.close()
  }
})

test('Delete in front of a marker selects it too, and undo brings the note back', async () => {
  const { app, page } = await open()
  try {
    const content = page.locator('.cm-content')
    await content.getByText('Ein zweiter Absatz').click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowLeft') // in front of the marker
    const before = await markers(page).count()
    await page.keyboard.press('Delete')
    await expect(page.locator('.cm-footnote-marker.selected')).toHaveCount(1)
    await page.keyboard.press('Delete')
    await expect(markers(page)).toHaveCount(before - 1)
    await page.keyboard.press(`${MOD}+z`)
    await expect(markers(page)).toHaveCount(before)
    await expect.poll(() => read()).toContain('#footnote[Kurz.]')
  } finally {
    await app.close()
  }
})

test('a selection in a note shows in the margin card, in the list and in the floating card', async () => {
  const { app, page } = await open()
  try {
    // The selection must differ from what is behind it: the card and the row are tinted themselves.
    const selected = async (editorRoot: ReturnType<Page['locator']>) => {
      await expect(editorRoot.locator('.cm-content')).toBeFocused()
      await page.keyboard.press(`${MOD}+a`)
      const layer = editorRoot.locator('.cm-selectionBackground').first()
      await expect(layer).toBeVisible()
      const [selection, host] = await Promise.all([
        layer.evaluate((el) => getComputedStyle(el).backgroundColor),
        editorRoot.evaluate((el) => {
          let node: Element | null = el
          while (node) {
            const color = getComputedStyle(node).backgroundColor
            if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') return color
            node = node.parentElement
          }
          return ''
        }),
      ])
      expect(selection).not.toBe('rgba(0, 0, 0, 0)')
      expect(selection).not.toBe(host)
    }

    await markers(page).nth(2).click()
    await selected(editing(page).locator('.cm-editor'))
    await page.keyboard.press('Escape')

    await setMode(page, 'Liste unter dem Text')
    await markers(page).nth(2).click()
    const row = page.getByRole('region', { name: 'Fußnoten' }).locator('li').nth(2)
    await selected(row.locator('.cm-editor'))
    await page.keyboard.press('Escape')

    await setMode(page, 'Karte beim Anklicken')
    await markers(page).nth(2).click()
    await selected(page.locator('.cm-note-editor .cm-editor'))
  } finally {
    await app.close()
  }
})

const BIB = `
@article{smith2020, author = {Smith, John}, title = {Eine Studie}, journal = {Zeitschrift}, year = {2020}}
`
async function openWithNote(note: string) {
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: `Ein Satz.#footnote[${note}] Mehr Text hier.\n`,
    'library.bib': BIB,
  })
  return open()
}

test('a note shows its words like the text: highlights, emphasis and citations', async () => {
  const { app, page } = await openWithNote(
    'Siehe @smith2020[S. 4] und ::wichtig:: sowie *fett* und _kursiv_.',
  )
  try {
    const words = cards(page).first().locator('.cm-note-text')
    await expect(words.locator('.cm-cite')).toHaveText('(Smith 2020, S. 4)')
    await expect(words.locator('.cm-highlight')).toHaveText('wichtig')
    await expect(words.locator('strong')).toHaveText('fett')
    await expect(words.locator('em')).toHaveText('kursiv')
    // The syntax is not shown.
    await expect(words).not.toContainText('::')
    await expect(words).not.toContainText('@smith2020')
    // The same in the list below the text.
    await editorSettings(page, (dialog) =>
      dialog.getByRole('radio', { name: 'Liste unter dem Text' }).click(),
    )
    const row = page.getByRole('region', { name: 'Fußnoten' }).locator('.note-words')
    await expect(row.locator('.cm-cite')).toHaveText('(Smith 2020, S. 4)')
    await expect(row.locator('.cm-highlight')).toHaveText('wichtig')
  } finally {
    await app.close()
  }
})

test('the citation editor opens from a note, by the tool and by a chip, and the work lands in the note', async () => {
  const { app, page } = await openWithNote('Siehe')
  try {
    await cards(page).first().click()
    const field = page.locator('.cm-note-edit .cm-content')
    await field.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' hier ')
    await page.locator('.toolbar').getByRole('button', { name: 'Beleg', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Beleg bearbeiten' })
    await expect(dialog).toBeVisible()
    // It lies in the note, under its line.
    await expect(page.locator('.cm-note-edit .cm-cite-card')).toHaveCount(1)
    await page.keyboard.type('smith')
    await dialog.getByRole('listbox').getByRole('option', { name: /Smith/ }).click()
    await expect.poll(() => read()).toContain('#footnote[Siehe hier @smith2020')
    // A chip in the open note opens the editor for it.
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await field.locator('.cm-cite').click()
    await expect(dialog).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the card of a citation is whole in a note, wherever and however the note is shown', async () => {
  test.setTimeout(60_000)
  await rm(sandbox.base, { recursive: true, force: true })
  const works = Array.from(
    { length: 9 },
    (_, i) =>
      `@article{smith201${i}, author = {Smith, John}, title = {Eine Studie ${i}}, journal = {Zeitschrift}, year = {201${i}}}`,
  )
  const words =
    'Ein Satz im Text, der etwas länger ist als eine Zeile, damit die Note tiefer steht. '
  const note = (n: number) => `Ein Satz.#footnote[Siehe @smith201${n}[S. 4] und mehr.]`
  sandbox = await createSandbox({
    [SHEET]: `${note(1)} ${words.repeat(9)}${note(2)} ${words.repeat(5)}${note(3)}\n`,
    'library.bib': works.join('\n'),
  })
  const { app, page } = await open()
  /** What of the card, with its hairline, lies outside of what shows it; and rows over each other. */
  const cut = () =>
    page.locator('.cm-cite-card').evaluate((card) => {
      const box = card.getBoundingClientRect()
      const out: string[] = []
      for (let host = card.parentElement; host; host = host.parentElement) {
        if (getComputedStyle(host).overflowX === 'visible') continue
        const view = host.getBoundingClientRect()
        if (box.left - 1 < view.left || box.right + 1 > view.right) out.push(`${host.className} x`)
        if (box.top < view.top - 0.5 || box.bottom > view.bottom + 0.5)
          out.push(`${host.className} y`)
      }
      if (box.top < 0 || box.bottom > innerHeight) out.push('window')
      const rows = Array.from(card.querySelectorAll('.cm-cite-results .k-row'))
      if (rows.some((row) => row.scrollHeight > row.clientHeight + 1)) out.push('row')
      return out
    })
  try {
    for (const mode of ['Karte beim Anklicken', 'Am Rand', 'Liste unter dem Text'] as const) {
      await setMode(page, mode)
      for (const index of [0, 1, 2]) {
        await markers(page).nth(index).click()
        const chip = page.locator('.cm-note-host .cm-content .cm-cite').first()
        await chip.click()
        await expect(page.locator('.cm-cite-card')).toBeVisible()
        await expect.poll(cut, `${mode}, note ${index + 1}`).toEqual([])
        await page.locator('.cm-cite-card .cm-cite-name').first().click()
        await page.keyboard.type('smi')
        await expect(page.locator('.cm-cite-results .k-row')).not.toHaveCount(0)
        await expect.poll(cut, `${mode}, note ${index + 1}, searching`).toEqual([])
        if (mode === 'Karte beim Anklicken') {
          const box = (await page.locator('.cm-note-editor').boundingBox())!
          expect(box.y).toBeGreaterThanOrEqual(0)
          expect(box.y + box.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight))
        }
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await expect(page.locator('.cm-cite-card')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(page.locator('.cm-note-host')).toHaveCount(0)
      }
    }
    expect(uncaughtErrors(page)).toEqual([])
  } finally {
    await app.close()
  }
})
