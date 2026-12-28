import { chmod, mkdir, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import fs, { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import git from 'isomorphic-git'
import type { Locator, Page } from '@playwright/test'
import { createSandbox, launch, launchAt, MOD, openSheet } from './helpers'
import type { Sandbox } from './helpers'

// Several dialogs and restores in one test: more time than the default when the machine is busy.
test.describe.configure({ timeout: 60_000 })

const SHEET = 'content/methoden/design.typ'
const START = '= Design\n\nDas ist der erste Stand des Textes.\n'

let sandbox: Sandbox
test.beforeEach(async () => {
  sandbox = await createSandbox({ [SHEET]: START })
})
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

const read = () => readFile(join(sandbox.projectDir, SHEET), 'utf8').catch(() => '')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Versionen' })
const versions = (page: Page) => dialog(page).locator('.version')
/** The rows of the list that can be pressed: the present state, a version, a sheet. */
const now = (page: Page) => dialog(page).getByRole('button', { name: /^Jetzt/ })
const pick = (row: Locator) => row.locator('[data-row]').click()
const backups = (page: Page) => dialog(page).locator('.backup')
const restoreSheet = (page: Page) =>
  dialog(page).getByRole('button', { name: 'Dieses Blatt zurückholen' })
async function saveAs(page: Page, name: string) {
  await now(page).click()
  await dialog(page).getByLabel('Name der Version').fill(name)
  await dialog(page).getByRole('button', { name: 'Version speichern' }).click()
  await expect(versions(page).first()).toContainText(name)
}

async function open() {
  return launchAt(sandbox, 'methoden/design.typ')
}

/** Waits for the version the app takes when a project opens: the history starts from it. */
async function firstVersion(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const result = await window.api.history.list({ limit: 5 })
        return result.ok ? result.value.versions.length : 0
      }),
    )
    .toBeGreaterThan(0)
}

async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Projektmenü' }).click()
  await page.getByRole('menuitem', { name: 'Versionen und Sicherung …' }).click()
  await expect(dialog(page)).toBeVisible()
}

test('versions are on by default: a first version is taken soon after the project opens, in a hidden folder', async () => {
  const { app, page } = await open()
  try {
    // The version store is hidden inside the project, and the project's own files are not touched.
    await expect
      .poll(() => existsSync(join(sandbox.projectDir, '.ezetta', 'history.git')))
      .toBe(true)
    await openDialog(page)
    await expect(versions(page)).toHaveCount(1)
    await expect(versions(page).first()).toContainText('Erste Version')
    // Nothing has changed since, so the dialog shows the present state: a name for it, and whether
    // versions are taken.
    await expect(now(page)).toHaveAttribute('aria-current', 'true')
    await expect(dialog(page).getByLabel('Automatisch Versionen speichern')).toBeChecked()
    await pick(versions(page).first())
    await expect(dialog(page).getByText('genauso wie jetzt')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a named version, a change, and a restore that can itself be undone', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    // Name the project as it is now.
    await openDialog(page)
    await saveAs(page, 'Erster Entwurf')
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)

    // Write more: the editor saves, and the dialog flushes before it opens.
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type('Ein ganz neuer Satz.')
    await openDialog(page)
    await saveAs(page, 'Zweiter Entwurf')
    expect(await read()).toContain('Ein ganz neuer Satz.')

    // More text that is in no version yet.
    await page.keyboard.press('Escape')
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${MOD}+End`)
    await page.keyboard.type(' Und noch ein Satz.')
    await openDialog(page)

    // The first named version: the sheet as it was, compared with now.
    await pick(versions(page).filter({ hasText: 'Erster Entwurf' }))
    await pick(dialog(page).locator('.file').first())
    await expect(dialog(page).locator('.text .lost')).toContainText('Ein ganz neuer Satz.')
    await expect(dialog(page).getByText('8 Wörter werden entfernt')).toBeVisible()
    await restoreSheet(page).click()
    await expect.poll(read).toBe(START)
    // The state before the restore is kept as a version (a "Vor einer Wiederherstellung" one, or an
    // automatic one that was taken just before), so the restore can be undone.
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-content')).not.toContainText('Ein ganz neuer Satz.')

    await openDialog(page)
    await pick(versions(page).first())
    await pick(dialog(page).locator('.file').first())
    await expect(dialog(page).locator('.text .back')).toContainText('Und noch ein Satz.')
    await restoreSheet(page).click()
    await expect.poll(read).toContain('Und noch ein Satz.')
  } finally {
    await app.close()
  }
})

test('a sheet is compared as the editor shows it: citations as their chips, a note at its marker, no markup', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    // A change from outside: the comparison reads the file, whoever wrote it.
    await writeFile(
      join(sandbox.projectDir, SHEET),
      `${START}\nSiehe _dazu_ @smith2020[S. 3].#footnote[Eine Notiz.] <sec-x>\n`,
    )
    await expect(page.locator('.cm-content')).toContainText('Siehe')
    await openDialog(page)
    await pick(versions(page).first())
    await pick(dialog(page).locator('.file').first())
    const text = dialog(page).locator('.text')
    await expect(text.locator('.lost')).toContainText(
      'Siehe dazu (smith2020, S. 3). [Fußnote: Eine Notiz.]',
    )
    await expect(text).toContainText('Design')
    await expect(text).not.toContainText('@smith2020')
    await expect(text).not.toContainText('#footnote')
    await expect(text).not.toContainText('<sec-x>')
    await expect(text).not.toContainText('= Design')
  } finally {
    await app.close()
  }
})

test('versions of several days: a day that is closed still shows its named versions', async () => {
  // Three versions from three days ago, one of them named, as the app writes them.
  const dir = sandbox.projectDir
  const gitdir = join(dir, '.ezetta', 'history.git')
  await git.init({ fs, dir, gitdir, defaultBranch: 'main' })
  const earlier = new Date()
  earlier.setDate(earlier.getDate() - 3)
  earlier.setHours(10, 0, 0, 0)
  const messages = [
    'Erste Fassung\n\nEzetta-Kind: named\n',
    '\n\nEzetta-Kind: auto\n',
    '\n\nEzetta-Kind: auto\n',
  ]
  for (const [i, message] of messages.entries()) {
    await writeFile(join(dir, SHEET), `= Design\n\nFassung ${i + 1}.\n`)
    await git.add({ fs, dir, gitdir, filepath: SHEET })
    const timestamp = Math.floor(earlier.getTime() / 1000) + i * 600
    await git.commit({
      fs,
      dir,
      gitdir,
      message,
      author: { name: 'Ezetta', email: 'versions@ezetta.invalid', timestamp },
    })
  }
  await writeFile(join(dir, SHEET), START)

  const { app, page } = await open()
  try {
    // The version taken when the project opens is today's.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const result = await window.api.history.list({})
          return result.ok ? result.value.versions.length : 0
        }),
      )
      .toBe(4)
    await openDialog(page)
    const days = dialog(page).locator('button.day')
    await expect(days).toHaveCount(2)
    await expect(days.first()).toContainText('Heute')
    await expect(days.first()).toHaveAttribute('aria-expanded', 'true')
    await expect(days.nth(1)).toHaveAttribute('aria-expanded', 'true')
    await expect(versions(page)).toHaveCount(4)
    await days.nth(1).click()
    await expect(days.nth(1)).toHaveAttribute('aria-expanded', 'false')
    await expect(days.nth(1).getByLabel('3 Versionen')).toBeVisible()
    // Closed, the earlier day still shows its named version (and the chosen one, if it is there).
    await now(page).click()
    await expect(versions(page)).toHaveCount(2)
    await expect(versions(page).nth(1)).toContainText('Erste Fassung')
    await days.nth(1).click()
    await expect(days.nth(1)).toHaveAttribute('aria-expanded', 'true')
    await expect(versions(page)).toHaveCount(4)
    // A closed day keeps showing the chosen version: today's is hidden only once another is chosen.
    await pick(versions(page).nth(1))
    await days.first().click()
    await expect(days.first()).toHaveAttribute('aria-expanded', 'false')
    await expect(versions(page)).toHaveCount(3)
  } finally {
    await app.close()
  }
})

test('each version says what it changed, and the dialog opens on the newest that is not the same as now', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    const save = (name: string) =>
      page.evaluate(async (name) => void (await window.api.history.save({ name })), name)
    const other = join(sandbox.projectDir, 'content', 'methoden', 'neu.typ')
    const paragraphs = Array.from({ length: 6 }, (_, n) => `Absatz Nummer ${n + 1} bleibt.`)
    await writeFile(join(sandbox.projectDir, SHEET), [START, ...paragraphs].join('\n\n') + '\n')
    await save('Lang')
    await writeFile(other, '= Neu\n\nZwei Wörter.\n')
    await save('Neues Blatt')
    const changed = [START.replace('erste', 'zweite'), ...paragraphs.slice(0, 5), 'Ein Ende.']
    await writeFile(join(sandbox.projectDir, SHEET), changed.join('\n\n') + '\n')
    await save('Jetzt')

    await openDialog(page)
    // The newest version is the text of now, so the one before it is open, on the changed sheet.
    const chosen = dialog(page).locator('.version [aria-current="true"]')
    await expect(chosen).toContainText('Neues Blatt')
    await expect(dialog(page).getByRole('heading', { name: 'Design' })).toBeVisible()
    // What each changed stands under its name.
    await expect(versions(page).filter({ hasText: 'Lang' })).toContainText('Design')
    await expect(chosen.locator('.sub')).toHaveText('Neu')

    // The paragraphs that did not change are folded away, and the arrows lead to what did.
    const text = dialog(page).locator('.text')
    await expect(text.locator('.back').first()).toHaveText('erste ')
    await expect(text.getByText('Absatz Nummer 3 bleibt.')).toHaveCount(0)
    await text.getByRole('button', { name: '3 Absätze unverändert' }).click()
    await expect(text.getByText('Absatz Nummer 3 bleibt.')).toBeVisible()
    await expect(dialog(page).getByText('2 Stellen')).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Nächste Stelle' }).click()
    await expect(dialog(page).getByText('1 von 2')).toBeVisible()

    // Only the versions in which the sheet in the editor changed, with its words.
    await dialog(page).getByRole('button', { name: 'Welche Versionen gezeigt werden' }).click()
    await page.getByRole('menuitem', { name: 'Nur „Design“' }).click()
    await expect(versions(page)).toHaveCount(3)
    await expect(versions(page).nth(1)).toContainText('+24 Wörter')
    await expect(dialog(page).locator('.file')).toHaveCount(0)
    await expect(versions(page).nth(1).locator('[aria-current="true"]')).toHaveCount(1)
    await restoreSheet(page).click()
    await expect.poll(read).toContain('Absatz Nummer 6 bleibt.')
    expect(await readFile(other, 'utf8')).toContain('Zwei Wörter.')
  } finally {
    await app.close()
  }
})

test('a deleted sheet can be brought back', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    await rm(join(sandbox.projectDir, SHEET))
    await openDialog(page)
    await saveAs(page, 'Ohne Design')
    // The version before the deletion has the sheet.
    await pick(versions(page).filter({ hasText: 'Erste Version' }))
    await expect(dialog(page).getByText('Seitdem gelöscht')).toHaveCount(1)
    await restoreSheet(page).click()
    await expect.poll(read).toBe(START)
  } finally {
    await app.close()
  }
})

test('a sheet of the material is in the versions too, marked as material, and can be brought back', async () => {
  const MATERIAL_SHEET = 'material/Recherche/notiz.typ'
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({
    [SHEET]: START,
    [MATERIAL_SHEET]: '= Notiz\n\nEine Notiz im Material.\n',
    'project.toml': '[project]\nversion = 1\ntitle = "Dissertation"\nlanguage = "de"\n',
  })
  const { app, page } = await open()
  try {
    await firstVersion(page)
    await rm(join(sandbox.projectDir, MATERIAL_SHEET))
    await openDialog(page)
    await saveAs(page, 'Ohne Notiz')
    await pick(versions(page).filter({ hasText: 'Erste Version' }))
    // The sheet is listed by its first line, with the word for where it is.
    const file = dialog(page).locator('.file').filter({ hasText: 'Notiz' })
    await expect(file).toContainText('Material')
    await pick(file)
    await restoreSheet(page).click()
    await expect
      .poll(() => readFile(join(sandbox.projectDir, MATERIAL_SHEET), 'utf8').catch(() => ''))
      .toContain('Eine Notiz im Material.')
  } finally {
    await app.close()
  }
})

test('versions can be turned off in the dialog, and the choice is kept in the project file', async () => {
  const { app, page } = await open()
  try {
    await openDialog(page)
    const auto = dialog(page).getByLabel('Automatisch Versionen speichern')
    await now(page).click()
    await auto.uncheck()
    await expect(now(page)).toContainText('Ausgeschaltet')
    await expect(dialog(page).getByRole('button', { name: 'Version speichern' })).toHaveCount(0)
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .toContain('enabled = false')
    await auto.check()
    await expect(now(page)).toContainText('Benennen …')
    await expect
      .poll(() => readFile(join(sandbox.projectDir, 'project.toml'), 'utf8'))
      .not.toContain('enabled = false')
  } finally {
    await app.close()
  }
})

test('the backup: not set up at first (the status bar says so), then a folder is chosen and a zip is made', async () => {
  const backupDir = join(sandbox.base, 'Sicherung')
  await mkdir(backupDir)
  const { app, page } = await launch(sandbox, { env: { EZETTA_TEST_BACKUP: backupDir } })
  try {
    await openSheet(page, 'methoden/design.typ')
    const indicator = page.locator('footer').getByRole('button', { name: /Keine Sicherung/ })
    await expect(indicator).toBeVisible()

    // The indicator opens the backup tab, which explains and offers the one step.
    await indicator.click()
    await expect(dialog(page)).toBeVisible()
    await expect(dialog(page).getByRole('radio', { name: 'Sicherung' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await expect(dialog(page).getByRole('heading', { name: 'Noch keine Sicherung' })).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Ordner wählen …' }).click()

    // The first backup is made at once, and shown.
    await expect(dialog(page).getByText(backupDir)).toBeVisible()
    await expect(dialog(page).getByRole('heading', { name: 'Gerade eben gesichert' })).toBeVisible()
    await expect(backups(page)).toHaveCount(1)
    await expect(backups(page)).toContainText('Heute')
    const [name] = await readdir(backupDir)
    // The title, the time, and the computer that made it.
    expect(name).toMatch(/^Dissertation \d{4}-\d{2}-\d{2} \d{2}\.\d{2} \([^()]+\)\.zip$/)
    await expect(page.locator('footer').getByRole('button', { name: /Gesichert/ })).toBeVisible()
    await expect(indicator).toHaveCount(0)

    // "Jetzt sichern" makes another, even though nothing changed.
    await dialog(page).getByRole('button', { name: 'Jetzt sichern' }).click()
    await expect(page.getByText('Sicherung gemacht.')).toBeVisible()

    // Turning it off keeps the files and brings the nudge back.
    await dialog(page).getByRole('button', { name: 'Ausschalten' }).click()
    await expect(dialog(page).getByRole('heading', { name: 'Noch keine Sicherung' })).toBeVisible()
    expect((await readdir(backupDir)).length).toBeGreaterThanOrEqual(1)
    await page.keyboard.press('Escape')
    await expect(
      page.locator('footer').getByRole('button', { name: /Keine Sicherung/ }),
    ).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a version pressed while the dialog still looks for one to show stays chosen', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    await openDialog(page)
    await saveAs(page, 'Stand A')
    await page.keyboard.press('Escape')
    await writeFile(join(sandbox.projectDir, SHEET), '= Design\n\nGanz anderer Text.\n')

    // One press on its row, in the moment its files are listed and their texts are still read.
    await page.evaluate(() => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector('[role="dialog"] .file')) return
        seen.disconnect()
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>('[role="dialog"] [data-row]'),
        )
        rows.find((row) => row.textContent.includes('Stand A'))?.click()
        document.body.dataset['pressed'] = 'yes'
      })
      seen.observe(document.body, { childList: true, subtree: true })
    })
    await openDialog(page)
    await expect(page.locator('body[data-pressed]')).toHaveCount(1)
    await expect(dialog(page).locator('.file')).toHaveCount(1)
    await expect(
      dialog(page).locator('[aria-current="true"]').filter({ hasText: 'Stand A' }),
    ).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('other files than sheets can be brought back, and so can the whole project at once', async () => {
  const { app, page } = await open()
  try {
    await firstVersion(page)
    await openDialog(page)
    await saveAs(page, 'Stand A')
    await page.keyboard.press('Escape')

    // Behind the app's back: a changed bibliography, a changed sheet and a new one.
    const bib = join(sandbox.projectDir, 'library.bib')
    await writeFile(bib, '@book{neu2026, author = {Neu, Anna}, title = {Neu}, year = {2026}}\n')
    await writeFile(join(sandbox.projectDir, SHEET), '= Design\n\nGanz anderer Text.\n')
    const fresh = join(sandbox.projectDir, 'content', 'methoden', 'neu.typ')
    await writeFile(fresh, '= Neu\n')

    await openDialog(page)
    await pick(versions(page).filter({ hasText: 'Stand A' }))
    // The sheet and the bibliography are listed; the file path stands for a file that is not a sheet.
    await expect(dialog(page).locator('.file')).toHaveCount(2)
    await pick(dialog(page).locator('.file', { hasText: 'library.bib' }))
    await expect(dialog(page).locator('.text .lost')).toContainText('@book{neu2026')

    // One file: the bibliography is back, the sheet is not.
    await dialog(page).getByRole('button', { name: 'Diese Datei zurückholen' }).click()
    await expect.poll(() => readFile(bib, 'utf8')).toBe('')
    expect(await read()).toContain('Ganz anderer Text.')
    await expect(dialog(page).locator('.file')).toHaveCount(1)

    // Everything: the sheet is back too, and the new sheet stays (nothing is removed by default).
    const question = page.getByRole('alertdialog', {
      name: 'Alles aus dieser Version zurückholen?',
    })
    await dialog(page).getByRole('button', { name: 'Alle zurückholen …' }).click()
    await expect(question.getByLabel(/die es damals noch nicht gab/)).not.toBeChecked()
    await question.getByRole('button', { name: 'Zurückholen', exact: true }).click()
    await expect.poll(read).toBe(START)
    expect(await readFile(fresh, 'utf8')).toBe('= Neu\n')
    // The new sheet is counted as new since, and can be taken away with a question of its own.
    await expect(dialog(page).getByText('1 Datei ist seitdem dazugekommen.')).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Neue Dateien entfernen …' }).click()
    const removing = page.getByRole('alertdialog', { name: /Neue Dateien in den Papierkorb/ })
    await removing.getByRole('button', { name: 'Abbrechen' }).click()
    expect(existsSync(fresh)).toBe(true)
  } finally {
    await app.close()
  }
})

test('a folder that cannot be read is left out of the comparison and named, and the rest can be brought back', async () => {
  test.skip(process.platform === 'win32', 'the folder is locked by its mode')
  await rm(sandbox.base, { recursive: true, force: true })
  sandbox = await createSandbox({ [SHEET]: START, 'content/anhang/tabellen.typ': '= Tabellen\n' })
  const locked = join(sandbox.projectDir, 'content', 'anhang')
  const { app, page } = await open()
  try {
    await firstVersion(page)
    await openDialog(page)
    await saveAs(page, 'Stand A')
    await page.keyboard.press('Escape')

    await writeFile(join(sandbox.projectDir, SHEET), '= Design\n\nGanz anderer Text.\n')
    await chmod(locked, 0o000)
    await openDialog(page)
    await pick(versions(page).filter({ hasText: 'Stand A' }))
    // The sheet that changed is listed; the folder is named, and nothing in it is called gone.
    await expect(dialog(page).locator('.file')).toHaveCount(1)
    await expect(dialog(page).getByRole('note')).toContainText(
      'Gerade nicht zu lesen und darum nicht verglichen: content/anhang.',
    )
    // Not the whole project while a part of it cannot be compared, but the sheet by itself.
    await expect(dialog(page).getByRole('button', { name: 'Alle zurückholen …' })).toBeDisabled()
    await restoreSheet(page).click()
    await expect.poll(read).toBe(START)
  } finally {
    await chmod(locked, 0o755)
    await app.close()
  }
})

test('a backup is restored with one click into a new folder, and opened', async () => {
  const backupDir = join(sandbox.base, 'Sicherung')
  const restoreDir = join(sandbox.base, 'Neuer Ort')
  await mkdir(backupDir)
  await mkdir(restoreDir)
  const { app, page } = await launch(sandbox, {
    env: { EZETTA_TEST_BACKUP: backupDir, EZETTA_TEST_RESTORE_TO: restoreDir },
  })
  try {
    await openSheet(page, 'methoden/design.typ')
    await page.getByRole('button', { name: 'Projektmenü' }).click()
    await page.getByRole('menuitem', { name: 'Versionen und Sicherung …' }).click()
    await dialog(page).getByRole('radio', { name: 'Sicherung' }).click()
    await dialog(page).getByRole('button', { name: 'Ordner wählen …' }).click()
    await expect(backups(page)).toHaveCount(1)
    await pick(backups(page))

    await dialog(page).getByRole('button', { name: 'Als Projekt öffnen …' }).click()
    // The writer is told first what will happen to the project that is open, and can say no.
    const confirm = page.getByRole('alertdialog', { name: 'Sicherung als neues Projekt öffnen?' })
    await expect(confirm).toContainText('bleibt unverändert')
    await confirm.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog(page)).toBeVisible()
    expect(await readdir(restoreDir)).toEqual([])
    await dialog(page).getByRole('button', { name: 'Als Projekt öffnen …' }).click()
    await confirm.getByRole('button', { name: 'Weiter' }).click()
    await expect(dialog(page)).toHaveCount(0)
    // And after: where it is, that the other project is as it was, and that the backup is set up anew.
    const notice = page.getByText(/Wiederhergestellt als neues Projekt in/)
    await expect(notice).toContainText(restoreDir)
    await expect(notice).toContainText('Dein bisheriges Projekt ist unverändert')
    await expect(notice).toContainText('eine eigene Sicherung einrichten')
    // The project is unpacked next to nothing else, under the name it had, with its sheets and its history.
    await expect.poll(() => readdir(restoreDir)).toEqual(['Dissertation'])
    const restored = join(restoreDir, 'Dissertation')
    expect(await readFile(join(restored, SHEET), 'utf8')).toBe(START)
    expect(existsSync(join(restored, '.ezetta'))).toBe(true)
    // It is the open project now, and the original is as it was.
    await openSheet(page, 'methoden/design.typ')
    await expect(page.locator('.cm-content')).toContainText('Das ist der erste Stand des Textes.')
    expect(await read()).toBe(START)
  } finally {
    await app.close()
  }
})

test.describe('the way back on a new computer', () => {
  test.skip(!existsSync('/usr/bin/zip'), 'needs the zip program to make an archive to restore')

  test('the welcome screen restores a backup file that is picked', async () => {
    const restoreDir = join(sandbox.base, 'Neuer Ort')
    await mkdir(restoreDir)
    // A backup as the app makes it: a zip of the project folder, in a folder named like the project.
    const zip = join(sandbox.base, 'Dissertation 2026-10-12 14.30.zip')
    await promisify(execFile)('/usr/bin/zip', ['-qr', zip, 'Dissertation'], { cwd: sandbox.base })
    const { app, page } = await launch(sandbox, {
      project: false,
      env: { EZETTA_TEST_RESTORE_ZIP: zip, EZETTA_TEST_RESTORE_TO: restoreDir },
    })
    try {
      await page.getByRole('button', { name: 'Sicherung öffnen …' }).click()
      await expect(page.getByText(/Wiederhergestellt in .*Neuer Ort/)).toBeVisible()
      await expect.poll(() => readdir(restoreDir)).toEqual(['Dissertation'])
      await openSheet(page, 'methoden/design.typ')
      await expect(page.locator('.cm-content')).toContainText('Das ist der erste Stand des Textes.')
    } finally {
      await app.close()
    }
  })
})

test('versions that can no longer be read are set aside, a notice says so, and new ones are taken', async () => {
  const store = join(sandbox.projectDir, '.ezetta', 'history.git')
  const first = await open()
  try {
    await firstVersion(first.page)
  } finally {
    await first.app.close()
  }
  // What a crash of the computer can leave: the files of the store are there, and empty.
  const objects = join(store, 'objects')
  for (const dir of await readdir(objects))
    if (dir.length === 2)
      for (const file of await readdir(join(objects, dir)))
        await truncate(join(objects, dir, file), 0)
  await writeFile(join(sandbox.projectDir, SHEET), `${START}\nMehr.\n`)

  const { app, page } = await open()
  try {
    await expect(page.getByRole('alert')).toContainText('ließen sich nicht mehr lesen', {
      timeout: 15_000,
    })
    const names = await readdir(join(sandbox.projectDir, '.ezetta'))
    const aside = names.filter((name) => name.startsWith('history-damaged-'))
    expect(aside).toHaveLength(1)
    await expect(page.getByRole('alert')).toContainText(aside[0]!)
    await firstVersion(page)
  } finally {
    await app.close()
  }
})
