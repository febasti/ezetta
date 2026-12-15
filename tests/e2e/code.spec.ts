import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt, MOD, pastMenuGuard } from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'
const SAMPLE = `Die Funktion \`mean\` bildet den Mittelwert.

\`\`\`python
def mean(xs):
    return sum(xs) / len(xs)

print(mean([1, 2, 3]))
\`\`\`

Danach geht der Text weiter.
`

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: SAMPLE })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const open = () => launchAt(sandbox, 'methoden/design.typ')
const line = (page: Page, text: string) => page.locator('.cm-content .cm-line', { hasText: text })
const boxLines = (page: Page) => page.locator('.cm-content .cm-line.cm-code-block')
/** Puts the caret at the end of the line with `text`. */
async function clickEnd(page: Page, text: string): Promise<void> {
  const box = (await line(page, text).boundingBox())!
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
}
const shot = async (page: Page, name: string): Promise<void> => {
  const dir = process.env['EZETTA_SHOTS']
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
}

test('a code block is a box of lines without its fences, and code in the text hides its backticks', async () => {
  const { app, page } = await open()
  try {
    // The fences are not drawn: the box starts with the first line of the code.
    await expect(boxLines(page)).toHaveText([
      'def mean(xs):',
      '    return sum(xs) / len(xs)',
      '',
      'print(mean([1, 2, 3]))',
    ])
    const content = await page.locator('.cm-content').innerText()
    expect(content).not.toContain('```')
    await expect(line(page, 'Die Funktion')).toHaveText('Die Funktion mean bildet den Mittelwert.')
    // The lines of the box are in the mono face, and all as tall as each other (an empty line of
    // the code is no gap between paragraphs).
    const lines = await boxLines(page).evaluateAll((els) =>
      els.map((el) => ({
        font: getComputedStyle(el).fontFamily,
        height: el.getBoundingClientRect().height,
        top: parseFloat(getComputedStyle(el).paddingTop),
        bottom: parseFloat(getComputedStyle(el).paddingBottom),
      })),
    )
    for (const l of lines) expect(l.font).toContain('mono')
    const inner = lines.map((l) => l.height - l.top - l.bottom)
    for (const h of inner) expect(Math.abs(h - inner[0]!)).toBeLessThan(0.5)
    await shot(page, 'block')

    // The caret in the code in the text shows its backticks.
    await clickEnd(page, 'Die Funktion')
    for (let i = 0; i < 'n bildet den Mittelwert.'.length; i += 1)
      await page.keyboard.press('ArrowLeft')
    await expect(line(page, 'Die Funktion')).toHaveText(
      'Die Funktion `mean` bildet den Mittelwert.',
    )
    // Quelltext shows the block as it is written, still as a box.
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect(boxLines(page)).toHaveText([
      '```python',
      'def mean(xs):',
      '    return sum(xs) / len(xs)',
      '',
      'print(mean([1, 2, 3]))',
      '```',
    ])
  } finally {
    await app.close()
  }
})

test('typing in a code block: Enter is a line of the code, Tab indents, and nothing is markup', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'print(mean')
    await page.keyboard.press('Enter')
    await page.keyboard.type('if x == y:')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    // What makes a quote, a comment or a menu in the text is just typed here.
    await page.keyboard.type('s = "a" # ==b== @c /d')
    await expect
      .poll(read)
      .toContain('print(mean([1, 2, 3]))\nif x == y:\n  s = "a" # ==b== @c /d\n```')
    await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0)
    // Enter keeps the indent; Shift+Tab takes it off.
    await page.keyboard.press('Enter')
    await page.keyboard.type('t')
    await page.keyboard.press('Shift+Tab')
    await expect.poll(read).toContain('  s = "a" # ==b== @c /d\nt\n```')
    // Enter on the empty last line leaves the block: a paragraph of the text follows.
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Wieder Text.')
    await expect.poll(read).toContain('\nt\n```\n\nWieder Text.\n\nDanach geht der Text weiter.')
    await expect(boxLines(page)).toHaveCount(7)
    await shot(page, 'typed')
  } finally {
    await app.close()
  }
})

test('the caret goes into a code block and out of it, never onto its fences', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'Die Funktion')
    // Right from the end of the paragraph: over the empty line into the first line of the code.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('# ')
    await expect.poll(read).toContain('```python\n# def mean(xs):')
    // Left from the start of the code: back to the text above.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.type('!')
    await expect.poll(read).toContain('Mittelwert.!\n\n```python')
    // Right from the end of the code: out of the block, onto the line behind it.
    await clickEnd(page, 'print(mean')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('?')
    // What is typed there is a paragraph of its own, apart from the text below.
    await expect.poll(read).toContain('print(mean([1, 2, 3]))\n```\n?\n\nDanach')
  } finally {
    await app.close()
  }
})

test('Backspace at the start of a code block selects it, and the next press deletes it', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'def mean')
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    // Nothing is gone yet: the block is chosen, on the selection's ground.
    await expect(page.locator('.cm-line.cm-code-selected')).toHaveCount(4)
    expect(await read()).toContain('```python\ndef mean')
    await page.keyboard.press('Backspace')
    await expect.poll(read).not.toContain('```')
    await expect(boxLines(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the code tool writes code in the text and a code block', async () => {
  const { app, page } = await open()
  try {
    const tool = page.locator('.toolbar').getByRole('button', { name: 'Code', exact: true })
    // A word becomes code in the text, and the tool takes it off again.
    await clickEnd(page, 'Danach geht')
    await page.keyboard.press('Home')
    for (let i = 0; i < 'Danach'.length; i += 1) await page.keyboard.press('Shift+ArrowRight')
    await tool.click()
    await page.getByRole('menuitem', { name: 'Code im Text' }).click()
    await expect.poll(read).toContain('`Danach` geht der Text weiter.')
    await pastMenuGuard(page)
    await page.keyboard.press(`${MOD}+e`)
    await expect.poll(read).toContain('\nDanach geht der Text weiter.')

    // A code block after the paragraph, with the caret in it.
    await clickEnd(page, 'Danach geht')
    await tool.click()
    await page.getByRole('menuitem', { name: 'Codeblock' }).click()
    await page.keyboard.type('x = 1')
    await expect.poll(read).toContain('Danach geht der Text weiter.\n\n```\nx = 1\n```')
    await expect(tool).toHaveAttribute('aria-pressed', 'true')

    // The slash menu offers it too.
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/codeb')
    await expect(page.locator('.cm-tooltip-autocomplete li')).toHaveText(['Codeblock'])
    await pastMenuGuard(page)
    await page.keyboard.press('Enter')
    await page.keyboard.type('y = 2')
    await expect.poll(read).toContain('```\nx = 1\n```\n\n```\ny = 2\n```')
  } finally {
    await app.close()
  }
})

test('a paste into a code block stays as it is', async () => {
  const { app, page } = await open()
  try {
    await clickEnd(page, 'print(mean')
    await page.keyboard.press('Enter')
    await app.evaluate(({ clipboard }) => clipboard.writeText('a = [1]\n\n#b _c_ @d'))
    await page.keyboard.press(`${MOD}+v`)
    await expect.poll(read).toContain('print(mean([1, 2, 3]))\na = [1]\n\n#b _c_ @d\n```')
  } finally {
    await app.close()
  }
})

test('a caption typed under a code block makes it a listing with its number, which a reference can point at', async () => {
  const { app, page } = await open()
  try {
    // Under the box stands the caption's field, empty, behind the word alone: a plain block.
    const caption = page.locator('.cm-code-caption')
    await expect(caption).toHaveCount(1)
    await expect(caption.locator('input')).toHaveValue('')
    await expect(caption.locator('input')).toHaveAttribute('placeholder', 'Beschriftung')
    await expect(caption.locator('.cm-code-caption-number')).toHaveText('Listing')
    expect(await read()).not.toContain('#figure')
    // What is typed there makes the block a listing, with its number; the field keeps the focus.
    await caption.locator('input').click()
    await page.keyboard.type('D')
    await expect(caption.locator('.cm-code-caption-number')).toHaveText('Listing 1:')
    await expect(caption.locator('input')).toBeFocused()
    await page.keyboard.press('Backspace')
    await page.keyboard.type('Der Mittelwert')
    await expect
      .poll(read)
      .toMatch(
        /#figure\(caption: \[Der Mittelwert\]\)\[\n```python\ndef mean[^]*\n```\n\] <lst-[a-z0-9]{6}>\n\nDanach/,
      )
    // The figure around the block is not drawn: the box is as before, with its caption under it.
    await expect(boxLines(page)).toHaveText([
      'def mean(xs):',
      '    return sum(xs) / len(xs)',
      '',
      'print(mean([1, 2, 3]))',
    ])
    expect(await page.locator('.cm-content').innerText()).not.toContain('#figure')
    await shot(page, 'listing')

    // Enter leaves the caption: the caret is behind the listing.
    await page.keyboard.press('Enter')
    await clickEnd(page, 'Danach geht')
    await page.keyboard.type(' Siehe ')
    // A cross-reference finds the listing and reads as the PDF will.
    await page.locator('.toolbar').getByRole('button', { name: 'Querverweis' }).click()
    await page.getByRole('option', { name: /Listing 1/ }).click()
    await expect(line(page, 'Danach geht')).toContainText('Siehe Listing 1')
    await expect.poll(read).toMatch(/Siehe @lst-[a-z0-9]{6}/)
    await shot(page, 'listing-ref')

    // Backspace in the emptied caption takes it away: a plain code block again, its field empty.
    const input = caption.locator('input')
    await input.click()
    await input.fill('')
    await page.keyboard.press('Backspace')
    await expect.poll(read).toContain('Mittelwert.\n\n```python\ndef mean')
    expect(await read()).not.toContain('#figure')
    await expect(caption.locator('.cm-code-caption-number')).toHaveText('Listing')

    // A caption that is emptied and left goes too; one that is typed again in the field stays.
    await input.click()
    await page.keyboard.type('Neu')
    await expect.poll(read).toContain('#figure(caption: [Neu])[')
    await input.fill('')
    await expect.poll(read).toContain('#figure(caption: [])[')
    await page.keyboard.type('Anders')
    await expect.poll(read).toContain('#figure(caption: [Anders])[')
    await input.fill('')
    await clickEnd(page, 'Danach geht')
    await expect.poll(read).not.toContain('#figure')
    await expect(caption).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('a listing written in the file is read: its caption, and its code is edited as in any block', async () => {
  await rm(join(sandbox.projectDir, SHEET))
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Text davor.\n\n#figure(caption: [Eins])[\n```\na = 1\n```\n] <lst-eins>\n\n#figure(caption: [Zwei _betont_])[\n```r\nb <- 2\n```\n]\n\nSiehe @lst-eins.\n',
  )
  const { app, page } = await open()
  try {
    await expect(page.locator('.cm-code-caption-number')).toHaveText(['Listing 1:', 'Listing 2:'])
    await expect(page.locator('.cm-code-caption-input').nth(1)).toHaveValue('Zwei _betont_')
    await expect(line(page, 'Siehe')).toHaveText('Siehe Listing 1.')
    await clickEnd(page, 'a = 1')
    await page.keyboard.press('Enter')
    await page.keyboard.type('c = 3')
    await expect.poll(read).toContain('[\n```\na = 1\nc = 3\n```\n] <lst-eins>')
    // Backspace at the start of the code selects the listing whole, the next press deletes it.
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect.poll(read).not.toContain('lst-eins>')
    await expect(page.locator('.cm-code-caption-number')).toHaveText(['Listing 1:'])
  } finally {
    await app.close()
  }
})

test('a code block has a language, chosen from a list, and its code is coloured by it', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Text davor.\n\n```\ndef mean(xs):\n    return 1  # eins\n```\n',
  )
  const { app, page } = await open()
  try {
    // Without a language the code has one colour, and the button is shown only in the block.
    await expect(page.locator('.cm-code-keyword')).toHaveCount(0)
    await expect(page.locator('.cm-code-language')).toHaveCount(0)
    await clickEnd(page, 'def mean')
    const button = page.locator('.cm-code-language')
    await expect(button).toHaveText('Sprache')
    await button.click()
    await expect(page.getByRole('menuitem', { name: 'Keine Sprache' })).toBeVisible()
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Python', exact: true }).click()
    await expect.poll(read).toContain('```python\ndef mean(xs):')
    await expect(button).toHaveText('Python')
    // The words of the code are coloured by their kind; the box holds the same lines.
    await expect(page.locator('.cm-code-keyword')).toHaveText(['def', 'return'])
    await expect(page.locator('.cm-code-comment')).toHaveText('# eins')
    await expect(page.locator('.cm-code-number')).toHaveText('1')
    await expect(boxLines(page).first()).toHaveText('Pythondef mean(xs):')
    // The button stands in the top right corner of the box, and takes no room in the line.
    const corner = await page.evaluate(() => {
      const box = document.querySelector('.cm-line.cm-code-first')!.getBoundingClientRect()
      const at = document.querySelector('.cm-code-language')!.getBoundingClientRect()
      const word = document.querySelector('.cm-code-keyword')!.getBoundingClientRect()
      return { right: box.right - at.right, top: at.top - box.top, word: word.left - box.left }
    })
    expect(corner.right).toBeGreaterThanOrEqual(0)
    expect(corner.right).toBeLessThan(12)
    expect(corner.top).toBeLessThan(12)
    expect(corner.word).toBeLessThan(80)
    const colours = await page.evaluate(() => {
      const of = (sel: string) => getComputedStyle(document.querySelector(sel)!).color
      return [of('.cm-code-keyword'), of('.cm-code-comment'), of('.cm-line.cm-code-block')]
    })
    expect(new Set(colours).size).toBe(3)
    await shot(page, 'language')
    // The caret is still in the code: typing goes on there.
    await page.keyboard.type('!')
    await expect.poll(read).toContain('def mean(xs):!')

    // Taking the language away takes the colours.
    await button.click()
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Keine Sprache' }).click()
    await expect.poll(read).toContain('davor.\n\n```\ndef mean')
    await expect(page.locator('.cm-code-keyword')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('listings are numbered on across the sheets, in the editor and in the continuous view', async () => {
  const { writeFile } = await import('node:fs/promises')
  const listing = (caption: string) =>
    `#figure(caption: [${caption}])[\n\`\`\`r\nx <- 1\n\`\`\`\n]\n`
  await writeFile(join(sandbox.projectDir, SHEET), `Erstes.\n\n${listing('Eins')}`)
  await writeFile(
    join(sandbox.projectDir, 'content/methoden/auswertung.typ'),
    `Zweites.\n\n${listing('Zwei')}\n${listing('Drei')}`,
  )
  const { app, page } = await launchAt(sandbox, 'methoden/auswertung.typ')
  try {
    await expect(page.locator('.cm-code-caption-number')).toHaveText(['Listing 2:', 'Listing 3:'])
    await page.locator('[role=treeitem][data-path="methoden"]').click()
    const flow = page.locator('[data-testid=flow]')
    await expect(flow.locator('.cm-code-caption-number')).toHaveText([
      'Listing 1:',
      'Listing 2:',
      'Listing 3:',
    ])
    await expect(flow.locator('.cm-code-keyword, .cm-code-number').first()).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the lines of a code block are numbered, and a selection in it shows', async () => {
  const { app, page } = await open()
  try {
    const numbers = () =>
      boxLines(page).evaluateAll((els) =>
        els.map((el) => getComputedStyle(el, '::before').content.replace(/"/g, '')),
      )
    expect(await numbers()).toEqual(['1', '2', '3', '4'])
    // The numbers are not text: the lines read as before, and a new line is counted at once.
    await expect(boxLines(page).nth(1)).toHaveText('    return sum(xs) / len(xs)')
    await clickEnd(page, 'def mean')
    await page.keyboard.press('Enter')
    await expect.poll(numbers).toEqual(['1', '2', '3', '4', '5'])
    // With Quelltext on the fences are lines of their own, and have no number.
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect.poll(numbers).toEqual(['none', '1', '2', '3', '4', '5', 'none'])
    await page.getByRole('button', { name: 'Quelltext' }).click()
    await expect.poll(numbers).toEqual(['1', '2', '3', '4', '5'])

    // The ground of the box would hide the selection the editor draws behind the text: in the
    // box the selection has a ground of its own, the same colour.
    await clickEnd(page, 'print(mean')
    await page.keyboard.press('Shift+Home')
    const grounds = await page.evaluate(() => {
      const line = Array.from(document.querySelectorAll('.cm-line.cm-code-block')).at(-1)!
      const text = document.querySelector('.cm-content .cm-line:not(.cm-code-block)')!
      const probe = document.createElement('i')
      probe.style.background = 'var(--color-selection)'
      document.body.append(probe)
      const wanted = getComputedStyle(probe).backgroundColor
      probe.remove()
      return {
        code: getComputedStyle(line, '::selection').backgroundColor,
        text: getComputedStyle(text, '::selection').backgroundColor,
        wanted,
      }
    })
    expect(grounds.code).toBe(grounds.wanted)
    expect(grounds.text).not.toBe(grounds.wanted)
    await shot(page, 'selection')
  } finally {
    await app.close()
  }
})

test('a code block with one line is a whole box: the space inside it above and below the line', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Davor.\n\n```\nx = 1\n```\n\n#figure(caption: [Eins])[\n```\ny = 2\n```\n]\n\nDanach.\n',
  )
  const { app, page } = await open()
  try {
    const boxes = () =>
      boxLines(page).evaluateAll((els) =>
        els.map((el) => {
          const style = getComputedStyle(el)
          return {
            top: parseFloat(style.paddingTop),
            bottom: parseFloat(style.paddingBottom),
            radius: parseFloat(style.borderBottomLeftRadius),
          }
        }),
      )
    await expect(boxLines(page)).toHaveText(['x = 1', 'y = 2'])
    for (const box of await boxes()) {
      expect(box.top).toBeGreaterThan(0)
      expect(box.bottom).toBe(box.top)
      expect(box.radius).toBeGreaterThan(0)
    }
    // A new, empty block is one too.
    await clickEnd(page, 'Danach.')
    await page.keyboard.press('Enter')
    await page.locator('.toolbar').getByRole('button', { name: 'Code' }).click()
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Codeblock' }).click()
    await expect(boxLines(page)).toHaveCount(3)
    const fresh = (await boxes())[2]!
    expect(fresh.bottom).toBe(fresh.top)
    expect(fresh.bottom).toBeGreaterThan(0)
    await shot(page, 'one-line')
  } finally {
    await app.close()
  }
})

test('code in the text and a highlight stay one box where a mark follows them or the search finds a part', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Das Wort ::ezetta::. Der Befehl `ezetta`. Dann (`ezetta`) und der Wert `a`.\n',
  )
  const { app, page } = await open()
  try {
    // The last letter is kept on the line of the full stop, in an element of its own; the pieces
    // of the ground meet, with no rounding and no space between them.
    const grounds = () =>
      page.locator('.cm-content :is(.cm-raw, .cm-highlight)').evaluateAll((els) =>
        els.map((el) => {
          const rect = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          return {
            text: el.textContent,
            left: rect.left,
            right: rect.right,
            padding: [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)],
            radius: [parseFloat(style.borderTopLeftRadius), parseFloat(style.borderTopRightRadius)],
          }
        }),
      )
    await expect(page.locator('.cm-content .cm-highlight')).toHaveText(['ezett', 'a'])
    await expect(page.locator('.cm-content .cm-raw')).toHaveText([
      'ezett',
      'a',
      'e',
      'zett',
      'a',
      'a',
    ])
    const drawn = await grounds()
    const joined = (first: number, last: number): void => {
      for (let i = first; i < last; i += 1) {
        expect(Math.abs(drawn[i + 1]!.left - drawn[i]!.right)).toBeLessThan(0.5)
        expect(drawn[i]!.padding[1]).toBe(0)
        expect(drawn[i]!.radius[1]).toBe(0)
        expect(drawn[i + 1]!.padding[0]).toBe(0)
        expect(drawn[i + 1]!.radius[0]).toBe(0)
      }
      // The ends of the box are the ground's own.
      expect(drawn[first]!.radius[0]).toBeGreaterThan(0)
      expect(drawn[last]!.radius[1]).toBeGreaterThan(0)
    }
    joined(0, 1)
    joined(2, 3)
    joined(4, 6)
    // Code of one letter is a whole box, with its space at both ends.
    expect(drawn[7]!.padding[0]).toBeGreaterThan(0)
    expect(drawn[7]!.padding[1]).toBe(drawn[7]!.padding[0])
    expect(drawn[4]!.padding[0]).toBe(drawn[7]!.padding[0])

    // What the search finds in a word is marked inside the ground, which stays whole.
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+f`)
    await page
      .getByRole('search')
      .getByRole('textbox', { name: 'Suchen', exact: true })
      .fill('zett')
    await expect(page.locator('.cm-search-match')).toHaveCount(3)
    await expect(page.locator('.cm-highlight .cm-search-match')).toHaveCount(1)
    await expect(page.locator('.cm-raw .cm-search-match')).toHaveCount(2)
    await expect(page.locator('.cm-content .cm-highlight')).toHaveText(['ezett', 'a'])
  } finally {
    await app.close()
  }
})

test('a listing takes two roles from the corner of its box: the role is written behind it, and named there while the caret is elsewhere', async () => {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Text davor.\n\n#figure(caption: [Der Mittelwert])[\n```python\ndef mean(xs):\n    return 1\n```\n] <lst-mean>\n\nText danach.\n\n```\nplain = 1\n```\n',
  )
  const { app, page } = await open()
  try {
    // Nothing in the corner of a standard listing while the caret is elsewhere.
    await expect(page.locator('.cm-code-corner')).toHaveCount(0)
    await clickEnd(page, 'def mean')
    const role = page.locator('.cm-code-role')
    await expect(role).toHaveText('Platzierung')
    await expect(page.locator('.cm-code-lang')).toHaveText('Python')
    await role.click()
    await expect(page.getByRole('menuitem')).toHaveText([
      'Standard',
      'Text und Rand',
      'Eigene Seite',
    ])
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Text und Rand' }).click()
    await expect.poll(read).toContain('] <lst-mean> /* #layout: text-and-margin */\n\nText danach.')
    await expect(role).toHaveText('Text und Rand')
    // The caption and the code are changed without a loss of the role.
    await page.keyboard.type(' + 0')
    await expect.poll(read).toContain('def mean(xs): + 0')
    await page.locator('.cm-code-caption-input').first().fill('Ein Mittelwert')
    await expect.poll(read).toContain('#figure(caption: [Ein Mittelwert])[')
    expect(await read()).toContain('] <lst-mean> /* #layout: text-and-margin */')
    // With the caret elsewhere the role is a quiet word in the corner, and no source shows.
    await line(page, 'Text davor.').click()
    await expect(page.locator('.cm-code-role')).toHaveCount(0)
    await expect(page.locator('.cm-code-role-tag')).toHaveText('Text und Rand')
    expect(await page.locator('.cm-content').innerText()).not.toMatch(/layout|text-and-margin/)
    // A block without a caption is no figure: it has its language in the corner, and no role.
    await clickEnd(page, 'plain = 1')
    await expect(page.locator('.cm-code-lang')).toHaveText('Sprache')
    await expect(page.locator('.cm-code-role')).toHaveCount(0)
    // Back in the listing: its role has the check mark, and "Standard" takes the comment away.
    await clickEnd(page, 'return 1')
    await page.locator('.cm-code-role').click()
    await expect(page.getByRole('menuitem', { name: 'Text und Rand' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    await pastMenuGuard(page)
    await page.getByRole('menuitem', { name: 'Standard' }).click()
    await expect.poll(read).toContain('] <lst-mean>\n\nText danach.')
    expect(await read()).not.toContain('layout')
  } finally {
    await app.close()
  }
})
