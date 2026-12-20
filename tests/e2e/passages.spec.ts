import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createSandbox, launchAt } from './helpers'
import { expectLine, formButton, kind, names, results, works } from './citeCard'
import type { Sandbox } from './helpers'

/**
 * Passages: a work that has a short form in the literature file is cited by it. The chip says what
 * the PDF prints ("Hdt. 1,5"), and the card of the citation takes all of the brackets as the place.
 */

const SHEET = 'content/methoden/design.typ'
const PROJECT = `[project]
version = 1
title = "Dissertation"
language = "de"
bibliography = "library.json"

[order]
"" = ["einleitung", "methoden", "notizen"]
"methoden" = ["design.typ", "daten", "auswertung.typ"]
"methoden/daten" = ["interviews.typ", "dokumente.typ"]
`
const WORKS = JSON.stringify([
  { id: 'hdt', type: 'classic', author: [{ literal: 'Herodot' }], 'citation-label': 'Hdt.' },
  // As an export of Zotero's leaves it: the line of the Extra field in the note.
  { id: 'bibel', type: 'book', title: 'Die Bibel', note: 'Citation Label: * (LUT)' },
  {
    id: 'smith2020',
    type: 'article-journal',
    author: [{ family: 'Smith', given: 'John' }],
    title: 'Eine Studie',
    issued: { 'date-parts': [[2020]] },
  },
])
const SAMPLE =
  'Wie @hdt[1,5] zeigt und @smith2020[S. 14], auch #[vgl. @bibel[Joh 3,16]; anders @smith2020].\n'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: SAMPLE,
    'project.toml': PROJECT,
    'library.json': WORKS,
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8')
const chips = (page: Page) => page.locator('.cm-content .cm-cite')

test('a passage’s chip says what the PDF prints: the short form and the place', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await expect(chips(page)).toHaveText([
      '(Hdt. 1,5)',
      '(Smith 2020, S. 14)',
      // The place stands where the short form's mark is; the other work is as it ever was.
      '(vgl. Joh 3,16 (LUT); anders Smith 2020)',
    ])
  } finally {
    await app.close()
  }
})

test('the card takes all a passage’s brackets hold as its place, with no kind', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await chips(page).first().click()
    await expectLine(page, '[Hdt. 1,5]')
    // No kind of place to choose, also while the place is worked on. A place that is no number
    // stays as it is typed: an ordinary citation would get "S." before it.
    const place = works(page).first().locator('.cm-cite-place')
    const { width, height } = (await place.boundingBox())!
    await place.click({ position: { x: width - 1, y: height / 2 } })
    for (let n = 0; n < 3; n += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('A 51/B 75, dort mehr')
    await expect(kind(page)).toHaveCount(0)
    await expectLine(page, '[Hdt. A 51/B 75, dort mehr]')
    await expect.poll(read).toContain('Wie @hdt[A 51/B 75, dort mehr] zeigt')
    // A passage has no author and no year to name alone.
    await formButton(page).click()
    const forms = page.getByRole('menu').getByRole('menuitem')
    await expect(forms).toHaveText([/Als Beleg/, /Im Satz/, /Nur in der Bibliografie/])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(chips(page).first()).toHaveText('(Hdt. A 51/B 75, dort mehr)')

    // An ordinary work beside it keeps its kind of place, and all five forms.
    await chips(page).nth(1).click()
    await expectLine(page, '[Smith 2020, S. 14]')
    await expect(kind(page)).toHaveText('S.')
    await formButton(page).click()
    await expect(forms).toHaveCount(5)
  } finally {
    await app.close()
  }
})

test('a work is found by its short form', async () => {
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await chips(page).nth(1).click()
    await page.keyboard.press('End')
    await page.keyboard.type('lut')
    await expect(results(page)).toHaveCount(1)
    await expect(results(page).first()).toContainText('Die Bibel')
    await page.keyboard.press('Enter')
    await expect(names(page)).toHaveText([/Smith 2020/, /\(LUT\)/])
    await expect.poll(read).toContain('@smith2020[S. 14] @bibel')
  } finally {
    await app.close()
  }
})
