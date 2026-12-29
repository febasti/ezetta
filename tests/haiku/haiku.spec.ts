import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let host: ChildProcess
let shell: ElectronApplication
let page: Page
let base: string
const errors: string[] = []

/** Starts the host; it prints the address of its page. */
function startHost(): Promise<string> {
  const env = { ...process.env, EZETTA_USER_DATA: join(base, 'userdata'), LANG: 'de' }
  host = spawn(process.execPath, [resolve('out-haiku/main/index.js')], { env })
  return new Promise((found, failed) => {
    let said = ''
    host.stderr?.on('data', (part: Buffer) => {
      said += part.toString()
      const address = /\[haiku\] open (\S+)/.exec(said)?.[1]
      if (address) found(address)
    })
    host.on('exit', () => failed(new Error(`the host ended: ${said}`)))
  })
}

test.beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'ezetta-haiku-'))
  const address = await startHost()
  shell = await electron.launch({
    args: [resolve('tests/haiku/shell.mjs')],
    env: { ...process.env, HAIKU_PAGE: address } as Record<string, string>,
  })
  page = await shell.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.setViewportSize({ width: 1280, height: 800 })
})
test.afterAll(async () => {
  await shell?.close()
  if (host.exitCode === null) {
    const ended = once(host, 'exit')
    host.kill()
    await ended
  }
  await rm(base, { recursive: true, force: true })
})

test('the example opens, in the look of Haiku', async () => {
  await page.getByRole('button', { name: 'Ansehen' }).click()
  await page.getByRole('option').first().click()
  await expect(page.locator('.cm-content').first()).toContainText('Ezetta')
  // The drawings in place of the line icons, and the stylesheet the server adds.
  await expect(page.locator('.toolbar img[data-drawing]').first()).toBeVisible()
  expect(await page.locator('link[href="/haiku.css"]').count()).toBe(1)
})

test('the search says its rules in check boxes, and the count in the field', async () => {
  await page.locator('.cm-content').first().click()
  // The page takes the keys of the system its window runs on.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+f' : 'Control+f')
  const bar = page.getByRole('search')
  await bar.getByRole('textbox', { name: 'Suchen' }).fill('ezetta')
  await expect(bar.locator('.entry .status')).toHaveText(/^\d+ von \d+$/)
  await bar.getByRole('checkbox', { name: 'Groß/klein' }).check()
  await expect(bar.locator('.entry .status')).toHaveText('Keine Treffer')
  await bar.getByRole('checkbox', { name: 'Groß/klein' }).uncheck()
  await bar.getByRole('button', { name: 'Schließen' }).click()
  await expect(bar).toBeHidden()
})

test('a file dropped on the window does not take the place of the app', async () => {
  // A window that nobody stops opens the file. This one of Electron's does not, so what is asked is
  // whether the page refuses the drop, wherever the file falls.
  const refused = await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['<title>elsewhere</title>'], 'elsewhere.html', { type: 'text/html' }))
    return ['.toolbar', '[role=tree]', 'footer', 'body'].map((place) =>
      ['dragover', 'drop'].every((type) => {
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })
        return !document.querySelector(place)!.dispatchEvent(event)
      }),
    )
  })
  expect(refused).toEqual([true, true, true, true])
})

test('a link does not lead away from the app', async () => {
  const before = page.url()
  // Only https and mailto are handed to the system, so this one opens nothing at all.
  await page.evaluate(() => {
    const link = document.createElement('a')
    link.href = 'http://127.0.0.1:9/'
    link.id = 'away'
    document.body.append(link)
    link.click()
    window.open('http://127.0.0.1:9/')
    link.remove()
  })
  await expect(page.locator('.cm-content').first()).toBeVisible()
  expect(page.url()).toBe(before)
})

test('nothing went wrong in the page meanwhile', () => {
  expect(errors).toEqual([])
})
