import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  AUTOSAVE_SETTLE_MS,
  createSandbox,
  launch,
  launchAt,
  MOD,
  openSheet,
  quietFor,
  settingsFile,
} from './helpers'
import type { Sandbox } from './helpers'

const SHEET = 'content/methoden/design.typ'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({
    [SHEET]: 'Ein Satz.#footnote[Eine Fußnote.]\n\n#quote(block: true)[Ein Block.]\n',
  })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Einstellungen' })

async function open() {
  return launchAt(sandbox, `methoden/design.typ`)
}

test('Cmd+, and the project menu open the settings, and Escape closes them', async () => {
  const { app, page } = await open()
  try {
    // With the caret in a word, Cmd+, only opens the settings: it is not also a format.
    await page.locator('.cm-content').getByText('Ein Satz.').click()
    await page.keyboard.press(`${MOD}+,`)
    await expect(dialog(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await quietFor(page, AUTOSAVE_SETTLE_MS)
    expect(await readFile(join(sandbox.projectDir, SHEET), 'utf8')).not.toContain('#sub')

    await page.getByRole('button', { name: 'Projektmenü' }).click()
    // The app's own settings are no longer in the project menu.
    await expect(page.getByRole('menuitem', { name: /Design: / })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: /Sprache: / })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Einstellungen …' }).click()
    await expect(dialog(page)).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(dialog(page)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the Info tab names the license and lists the software that ships with the app', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Info' }).click()
    await expect(dialog(page).locator('p.free')).toContainText('GNU General Public License')
    await expect(dialog(page).locator('p.version')).toHaveText(/^Version \d+\.\d+\.\d+/)
    const notices = dialog(page).locator('.notices')
    await expect(notices).toContainText('Typst 0.15.1')
    await expect(notices).toContainText('LanguageTool')
    await expect(notices).toContainText('OpenThesaurus')
    await expect(notices).toContainText('Marginalia')
    await expect(notices).toContainText('SIL OPEN FONT LICENSE')
  } finally {
    await app.close()
  }
})

test('the app keeps a log, with the errors of the page, and the Info tab shows it', async () => {
  const { app, page } = await open()
  try {
    const logPath = join(sandbox.userData, 'logs', 'ezetta.log')
    await page.evaluate(() => console.error('a problem the page reported'))
    await expect
      .poll(() => readFile(logPath, 'utf8').catch(() => ''))
      .toContain('[page] a problem the page reported')
    expect(await readFile(logPath, 'utf8')).toMatch(/ start \d+\.\d+\.\d+ \(/)

    await app.evaluate(({ shell }) => {
      const shown: string[] = []
      ;(globalThis as { shown?: string[] }).shown = shown
      shell.showItemInFolder = (path: string) => void shown.push(path)
    })
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Info' }).click()
    await dialog(page).getByRole('button', { name: 'Protokolldatei zeigen' }).click()
    // Both sides resolved: on Windows the temporary folder may come in its short 8.3 form.
    await expect
      .poll(async () => {
        const shown = await app.evaluate(() => (globalThis as { shown?: string[] }).shown ?? [])
        return Promise.all(shown.map((path) => realpath(path)))
      })
      .toEqual([await realpath(logPath)])
  } finally {
    await app.close()
  }
})

test('theme and language change at once and are stored', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    // The theme is with the rest of the look: light, dark, or as the system is (the default).
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    await expect(dialog(page).getByRole('radio', { name: 'Wie das System' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await dialog(page).getByRole('radio', { name: 'Dunkel' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    // What is chosen is in the app's settings file, so the next start has it.
    await expect.poll(async () => (await settingsFile(sandbox)).theme).toBe('dark')
    // Back to the system's: the window follows the system again, which is light in the tests.
    await dialog(page).getByRole('radio', { name: 'Wie das System' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect.poll(async () => (await settingsFile(sandbox)).theme).toBe('system')
    // The first field of the general tab, found by place: its label changes with the language.
    await dialog(page).getByRole('tab', { name: 'Allgemein' }).click()
    await dialog(page).locator('select').first().selectOption('en')
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('the words the editor draws in the text follow a switch of the language at once', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Ein Satz.#footnote[]\n\n#figure(image("fehlt.png"))\n\n#figure(\n  table(\n    columns: 2,\n    [a], [b],\n    [c], [d],\n  ),\n) <tbl-x>\n\nNach der Tabelle.\n',
  )
  const { app, page } = await open()
  try {
    const note = page.locator('.cm-note-card').first()
    const figureCaption = page.locator('.cm-content .cm-figure-caption-input')
    const tableCaption = page.locator('.cm-content .cm-table-block .cm-table-caption-input')
    await expect(note).toContainText('(leer)')
    await expect(figureCaption).toHaveAttribute('placeholder', 'Beschriftung')
    await expect(tableCaption).toHaveAttribute('placeholder', 'Beschriftung')
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).locator('select').first().selectOption('en')
    const english = page.getByRole('dialog', { name: 'Settings' })
    await expect(english).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(english).toHaveCount(0)
    // Without another sheet or a new start.
    await expect(note).toContainText('(empty)')
    await expect(figureCaption).toHaveAttribute('placeholder', 'Caption')
    await expect(tableCaption).toHaveAttribute('placeholder', 'Caption')
    await page.locator('.cm-content .cm-table-block [data-row="0"][data-column="0"]').click()
    await expect(page.locator('.cm-table-toolbar')).toHaveAttribute('aria-label', 'Edit table')
  } finally {
    await app.close()
  }
})

test('what the writer chose is in the settings file, and there at the next start', async () => {
  const first = await open()
  try {
    await first.page.keyboard.press(`${MOD}+,`)
    await dialog(first.page).locator('select').first().selectOption('en')
    await expect(first.page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    // Closed at once: the choice of the last moment is written with the closing.
  } finally {
    await first.app.close()
  }
  expect((await settingsFile(sandbox)).view).toMatchObject({ locale: 'en' })

  const second = await open()
  try {
    // In English from the first moment, not after a look at the settings.
    await expect(second.page.locator('html')).toHaveAttribute('lang', 'en')
    await second.page.keyboard.press(`${MOD}+,`)
    await expect(second.page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    // The page keeps nothing of its own beside the file.
    const own = await second.page.evaluate(() =>
      ['locale', 'theme', 'keybindings', 'font-size'].filter(
        (name) => localStorage.getItem(name) !== null,
      ),
    )
    expect(own).toEqual([])
  } finally {
    await second.app.close()
  }
})

test('settings an earlier version kept in the browser storage are carried over, also into a settings file that has some', async () => {
  const first = await launch(sandbox)
  try {
    // The settings file may have values already: it is one for the app, and a development build
    // that ran this version before has left its own there.
    await first.page.evaluate(() =>
      window.api.app.setViewSettings({ values: { locale: 'de', 'ui.sheetsWidth': 300 } }),
    )
    // What a version before this one left in the page's own storage.
    await first.page.evaluate(() => {
      localStorage.setItem('locale', 'en')
      localStorage.setItem('theme', 'dark')
      localStorage.setItem('font-size', '21')
      localStorage.setItem('ui.rightSidebarVisible', 'true')
      localStorage.setItem('ui.rightTab', '"stats"')
      localStorage.setItem('keybindings', '{"editor-strong":{"key":"j","alt":true}}')
      localStorage.setItem('not-the-apps', 'stays')
    })
    await first.app.evaluate(({ session }) => session.defaultSession.flushStorageData())
  } finally {
    await first.app.close()
  }

  const second = await launch(sandbox)
  try {
    // The start has them already: the language, the size of the writing, the sidebar and its tab.
    await expect(second.page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(second.page.locator('aside.right')).toBeVisible()
    await expect(
      second.page.locator('aside.right').getByRole('tab', { selected: true }),
    ).toHaveText(/Statistics/)
    // The theme was the main process's to keep all along; the storage's copy is not asked.
    await expect(second.page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect
      .poll(async () => (await settingsFile(sandbox)).view)
      .toMatchObject({
        // The storage's word counts where both had one; what only the file had stays.
        locale: 'en',
        'ui.sheetsWidth': 300,
        'font-size': '21',
        'ui.rightSidebarVisible': true,
        'ui.rightTab': 'stats',
        keybindings: { 'editor-strong': { key: 'j', alt: true } },
      })
    // They are moved, not copied: the storage keeps only what was never the app's.
    await expect
      .poll(() => second.page.evaluate(() => Object.keys(localStorage).sort()))
      .toEqual(['not-the-apps'])
  } finally {
    await second.app.close()
  }

  // The next start has them from the file; the storage has nothing more to say.
  const third = await launch(sandbox)
  try {
    await expect(third.page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(third.page.locator('aside.right')).toBeVisible()
  } finally {
    await third.app.close()
  }
})

test('footnotes can be shown as floating cards, and the pages are reachable with the arrow keys', async () => {
  const { app, page } = await open()
  try {
    await expect(page.locator('.cm-note-card').first()).toBeVisible()
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Allgemein' }).focus()
    // The pages stand under one another: the arrow down goes on.
    await page.keyboard.press('ArrowDown')
    await expect(dialog(page).getByRole('tab', { name: 'Text und Ansicht' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await dialog(page).getByRole('radio', { name: 'Karte beim Anklicken' }).click()
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await expect(page.locator('.cm-note-card')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('the quotation marks of block quotes are a project setting kept in the project file', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    // What belongs to the project has pages of its own, under the project's title.
    const own = dialog(page).getByRole('tablist', { name: 'Dissertation' })
    await expect(own.getByRole('tab')).toHaveText([
      'Bibliografie',
      'Versionen und Sicherung',
      'Sprache des Textes',
    ])
    await own.getByRole('tab', { name: 'Sprache des Textes' }).click()
    await expect(dialog(page).getByRole('heading', { name: 'Sprache des Textes' })).toBeVisible()
    await dialog(page).getByRole('checkbox', { name: 'Blockzitate mit Anführungszeichen' }).click()
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toContain('block_marks = true')
  } finally {
    await app.close()
  }
})

test('the kind of quotation marks is a project setting kept in the project file', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Sprache des Textes' }).click()
    await dialog(page)
      .getByRole('combobox', { name: 'Anführungszeichen', exact: true })
      .selectOption('de-guillemets')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toContain('style = "de-guillemets"')
  } finally {
    await app.close()
  }
})

test('the language of the text is a project setting, and what follows it changes with it', async () => {
  const { app, page } = await open()
  const toml = () => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Sprache des Textes' }).click()
    const language = dialog(page).getByRole('combobox', { name: 'Sprache', exact: true })
    const marks = dialog(page).getByRole('combobox', { name: 'Anführungszeichen', exact: true })
    await expect(language).toHaveValue('de')
    await expect(marks.locator('option:checked')).toHaveText('Wie im Deutschen: „…“')
    await expect(dialog(page).locator('.sample')).toContainText('„selbstverschuldete')
    await language.selectOption({ label: 'Englisch' })
    await expect(marks.locator('option:checked')).toHaveText('Wie im Englischen: “…”')
    await expect(dialog(page).locator('.sample')).toContainText('“selbstverschuldete')
    await expect.poll(toml).toContain('language = "en"')
    // The interface stays in its own language.
    await expect(dialog(page).getByRole('heading', { name: 'Sprache des Textes' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('typewriter scrolling keeps the line being written in the middle of the window', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    await dialog(page)
      .getByRole('checkbox', { name: /in der Mitte/ })
      .click()
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await page.locator('.cm-line').first().click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(`\n\n${'Eine Zeile.\n\n'.repeat(40)}Hier wird geschrieben`)
    const offset = () =>
      page.evaluate(() => {
        const scroller = document.querySelector('.cm-scroller')!.getBoundingClientRect()
        const caret = document.querySelector('.cm-cursor')!.getBoundingClientRect()
        return (
          (caret.top + caret.height / 2 - (scroller.top + scroller.height / 2)) / scroller.height
        )
      })
    await expect.poll(async () => Math.abs(await offset())).toBeLessThan(0.08)
  } finally {
    await app.close()
  }
})

test('the font of the editor is chosen in the settings: serif, sans-serif or monospace, with size and spacing', async () => {
  const { app, page } = await open()
  try {
    const writing = () =>
      page.locator('.cm-scroller').evaluate((el) => {
        const css = getComputedStyle(el)
        return { family: css.fontFamily, size: parseFloat(css.fontSize), line: css.lineHeight }
      })
    expect((await writing()).family).toContain('Libertinus Serif')
    expect((await writing()).size).toBeCloseTo(18.4, 1)

    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    await expect
      .poll(() => page.evaluate(() => document.fonts.check('1em "Libertinus Serif"')))
      .toBe(true)

    // Each style has its one face.
    await dialog(page).getByRole('radio', { name: 'Serifenlos' }).check()
    await expect.poll(async () => (await writing()).family).toContain('Libertinus Sans')
    await dialog(page).getByRole('radio', { name: 'Monospace' }).check()
    await expect.poll(async () => (await writing()).family).toContain('IBM Plex Mono')
    await dialog(page).getByRole('radio', { name: 'Serifen', exact: true }).check()
    await expect.poll(async () => (await writing()).family).toContain('Libertinus Serif')

    // Size and line spacing.
    const number = async (name: string, text: string) => {
      const field = dialog(page).getByRole('textbox', { name })
      await field.fill(text)
      await field.press('Enter')
    }
    await number('Schriftgröße', '19')
    await number('Zeilenabstand', '1,85')
    await expect.poll(async () => (await writing()).size).toBeCloseTo(19.95, 1)
    const wide = await writing()
    expect(parseFloat(wide.line) / wide.size).toBeCloseTo(1.85, 1)
    // A value outside the range is brought into it, and the arrow keys step.
    await number('Schriftgröße', '99')
    await expect(dialog(page).getByRole('textbox', { name: 'Schriftgröße' })).toHaveValue('32,0')
    await number('Textbreite', '900')
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--measure-writing'),
        ),
      )
      .toBe('900px')
    await number('Schriftgröße', '19')
    await dialog(page).getByRole('textbox', { name: 'Schriftgröße' }).press('ArrowUp')
    await expect(dialog(page).getByRole('textbox', { name: 'Schriftgröße' })).toHaveValue('19,5')

    // The choice is kept when the app is opened again.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await page.reload()
    await openSheet(page, 'methoden/design.typ')
    await expect(page.locator('.cm-scroller').first()).toBeVisible()
    await expect.poll(async () => (await writing()).family).toContain('Libertinus Serif')
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--font-writing'),
        ),
      )
      .toContain('Libertinus Serif')
  } finally {
    await app.close()
  }
})

test('a new text width applies at once, also beside notes in the margin', async () => {
  // A sheet with a note: the margin narrows the text, and works out its width itself.
  const { app, page } = await open()
  try {
    const column = () =>
      page.evaluate(() => {
        const box = document.querySelector('.cm-content')!.getBoundingClientRect()
        return { left: Math.round(box.left), width: Math.round(box.width) }
      })
    await expect(page.locator('.cm-notes-margin .cm-note-card')).toHaveCount(1)
    const before = await column()
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    const width = dialog(page).getByRole('textbox', { name: 'Textbreite' })
    await width.fill('560')
    await width.press('Enter')
    // Without anything else changed (before, only a new font or size moved the text).
    await expect.poll(column).not.toEqual(before)
    const changed = await column()
    // It is where the sheet puts it when opened afresh with that width.
    await dialog(page).getByRole('button', { name: 'Schließen' }).click()
    await page.reload()
    await openSheet(page, 'methoden/design.typ')
    await expect(page.locator('.cm-notes-margin .cm-note-card')).toHaveCount(1)
    await expect.poll(column).toEqual(changed)
  } finally {
    await app.close()
  }
})

test('what stands in the text (citations, footnotes, a quote’s source) follows the font of the editor', async () => {
  await writeFile(
    join(sandbox.projectDir, SHEET),
    'Ein Satz @smith2020[S. 14].#footnote[Eine Fußnote.]\n\n#quote(block: true, attribution: [Müller])[Ein Block.]\n',
  )
  const { app, page } = await open()
  try {
    const families = () =>
      page.evaluate(() => {
        const of = (selector: string) => {
          const el = document.querySelector(selector)
          return el ? getComputedStyle(el).fontFamily : null
        }
        return {
          text: of('.cm-scroller'),
          citation: of('.cm-cite'),
          marker: of('.cm-footnote-marker'),
          note: of('.cm-note-card'),
          source: of('.cm-quote-source-text'),
        }
      })
    const allLikeTheText = async () => {
      const f = await families()
      return [f.citation, f.marker, f.note, f.source].every((family) => family === f.text)
    }
    await expect(page.locator('.cm-cite')).toBeVisible()
    await expect(page.locator('.cm-quote-source-text')).toBeVisible()
    await expect.poll(allLikeTheText).toBe(true)

    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    await dialog(page).getByRole('radio', { name: 'Serifenlos' }).check()
    await expect.poll(async () => (await families()).citation).toContain('Libertinus Sans')
    expect(await allLikeTheText()).toBe(true)
  } finally {
    await app.close()
  }
})

test('the monospace face is used for the writing, and for code and formulas too', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    await dialog(page).getByRole('radio', { name: 'Monospace' }).check()
    const vars = () =>
      page.evaluate(() => {
        const css = getComputedStyle(document.documentElement)
        return [css.getPropertyValue('--font-writing'), css.getPropertyValue('--font-mono')]
      })
    await expect
      .poll(vars)
      .toEqual([expect.stringContaining('IBM Plex Mono'), expect.stringContaining('IBM Plex Mono')])
    await expect
      .poll(() => page.locator('.cm-scroller').evaluate((el) => getComputedStyle(el).fontFamily))
      .toContain('IBM Plex Mono')
  } finally {
    await app.close()
  }
})

test('the page of the versions sets whether versions are kept and where the project is backed up to, and leads to both', async () => {
  const backupDir = join(sandbox.base, 'Sicherungen')
  await mkdir(backupDir)
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ', {
    env: { EZETTA_TEST_BACKUP: backupDir },
  })
  try {
    const toml = () => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8')
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Versionen und Sicherung' }).click()
    const section = dialog(page).getByRole('tabpanel', { name: 'Versionen und Sicherung' })

    // Versions are kept unless the writer says otherwise; the choice is the project file's.
    const auto = section.getByRole('switch', { name: 'Automatisch Versionen speichern' })
    await expect(auto).toBeChecked()
    await auto.uncheck()
    await expect.poll(toml).toMatch(/\[history\]\s+enabled = false/)
    await auto.check()
    await expect.poll(toml).not.toContain('enabled = false')

    // No backup folder yet: said so, and chosen here. It is this project's, kept with the app.
    await expect(section).toContainText('Keiner: Das Projekt wird nicht gesichert.')
    await section.getByRole('button', { name: 'Wählen …' }).click()
    await expect(section).toContainText('Sicherungen')
    await expect(section).toContainText(/Zuletzt gesichert: /, { timeout: 15_000 })
    expect(await toml()).not.toContain('Sicherungen')
    await expect(section.getByRole('button', { name: 'Anderer Ordner …' })).toBeVisible()

    // The links lead to the dialog where versions and backups are looked at.
    await section.getByRole('button', { name: 'Sicherungen ansehen …' }).click()
    await expect(dialog(page)).toHaveCount(0)
    const versions = page.getByRole('dialog', { name: 'Versionen und Sicherung' })
    await expect(versions.getByRole('radio', { name: 'Sicherung' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await versions.getByRole('button', { name: 'Schließen' }).click()

    // Switched off here, the project is not backed up any more.
    await page.keyboard.press(`${MOD}+,`)
    await section.getByRole('button', { name: 'Ausschalten' }).click()
    await expect(section).toContainText('Keiner: Das Projekt wird nicht gesichert.')
  } finally {
    await app.close()
  }
})

test('the sample over the settings shows what they do: the face, the notes, the comments and the colour', async () => {
  const { app, page } = await open()
  try {
    await page.keyboard.press(`${MOD}+,`)
    await dialog(page).getByRole('tab', { name: 'Text und Ansicht' }).click()
    const sample = dialog(page).getByRole('img', { name: 'Textprobe' })
    const choose = (group: string, name: string) =>
      dialog(page)
        .getByRole('radiogroup', { name: group })
        .getByRole('radio', { name, exact: true })
        .click()
    const top = (selector: string) =>
      sample.locator(selector).evaluate((node) => node.getBoundingClientRect().top)

    // As they come: the note in a card beside its line, the comment in the text.
    const note = sample.locator('.cm-note-card')
    await expect(note).toHaveCount(1)
    await expect(sample.locator('.pill')).toHaveText('Beleg suchen')
    await expect
      .poll(async () => Math.abs((await top('.cm-note-card')) - (await top('.cm-footnote-marker'))))
      .toBeLessThan(24)

    // Both at the margin: two cards, neither over the other.
    await choose('Kommentare', 'Am Rand')
    await expect(sample.locator('.pill')).toHaveCount(0)
    await expect(note).toHaveCount(2)
    await expect
      .poll(() =>
        note.evaluateAll(([one, two]) =>
          Math.round(two!.getBoundingClientRect().top - one!.getBoundingClientRect().bottom),
        ),
      )
      .toBeGreaterThanOrEqual(8)

    await choose('Fußnoten', 'Liste unter dem Text')
    await expect(sample.locator('.list')).toContainText('Das Wort steht im ersten Satz')
    await expect(note).toHaveCount(1)

    const quoted = sample.locator('.cm-quoted')
    const color = () => quoted.evaluate((node) => getComputedStyle(node).color)
    const plain = await color()
    await dialog(page)
      .getByRole('checkbox', { name: /Anführungszeichen farbig/ })
      .check()
    await expect.poll(color).not.toBe(plain)

    await choose('Schriftgattung', 'Monospace')
    await expect
      .poll(() => quoted.evaluate((node) => getComputedStyle(node).fontFamily))
      .toContain('IBM Plex Mono')
  } finally {
    await app.close()
  }
})

test('without a project the settings have the app’s own pages, and the launcher is larger while they are open', async () => {
  const { app, page } = await launch(sandbox, { project: false })
  try {
    const size = () =>
      app.evaluate(({ BrowserWindow }) => {
        const { width, height } = BrowserWindow.getAllWindows()[0]!.getContentBounds()
        return { width, height }
      })
    await expect.poll(size).toEqual({ width: 720, height: 440 })
    await page.getByRole('button', { name: 'Einstellungen …' }).click()
    await expect(dialog(page).getByRole('tab')).toHaveText([
      'Allgemein',
      'Text und Ansicht',
      'Symbolleiste',
      'Tastenkürzel',
      'Suche in PDFs',
      'Info',
    ])
    await expect.poll(async () => (await size()).width).toBeGreaterThan(900)
    await page.keyboard.press('Escape')
    await expect.poll(size).toEqual({ width: 720, height: 440 })
  } finally {
    await app.close()
  }
})
