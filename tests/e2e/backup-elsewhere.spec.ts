import { rm } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createSandbox, launchAt } from './helpers'
import type { Sandbox } from './helpers'

// A project in a folder that is synced between two computers. The other one backs it up and says
// so in the project's hidden folder; this one has no backup of its own.

const HOUR = 60 * 60 * 1000
const note = (at: number): Record<string, string> => ({
  '.ezetta/backups/aaaa1111.json': JSON.stringify({ computer: 'Schreibtisch', at }),
})

let sandbox: Sandbox
test.afterEach(() => rm(sandbox.base, { recursive: true, force: true }))

test('a backup the other computer made is said in the status bar and in the dialog', async () => {
  sandbox = await createSandbox(note(Date.now() - 2 * HOUR))
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    const status = page.getByRole('button', { name: 'Gesichert vor 2 Stunden auf Schreibtisch' })
    await expect(status).toBeVisible()
    await expect(page.getByRole('button', { name: 'Keine Sicherung' })).toHaveCount(0)
    // The dialog still offers a backup on this computer.
    await status.click()
    const dialog = page.getByRole('dialog', { name: 'Versionen' })
    await expect(dialog.getByText(/Zuletzt gesichert auf Schreibtisch/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Sicherungsordner wählen/ })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a backup of the other computer that is more than a week old no longer counts', async () => {
  sandbox = await createSandbox(note(Date.now() - 8 * 24 * HOUR))
  const { app, page } = await launchAt(sandbox, 'methoden/design.typ')
  try {
    await expect(page.getByRole('button', { name: 'Keine Sicherung' })).toBeVisible()
  } finally {
    await app.close()
  }
})
