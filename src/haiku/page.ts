import { buildApi } from '@shared/ipc'
import type { Result } from '@shared/ipc'
import { stayOnPage } from './stay'

// What `src/preload` is for Electron: the API of the IPC contract, here over the local server the
// page came from. The calls are requests; the events come over one connection that stays open.
type Listener = (payload: unknown) => void

const listeners = new Map<string, Set<Listener>>()
const source = new EventSource('/events')
source.onmessage = (message: MessageEvent<string>) => {
  const [event, payload] = JSON.parse(message.data) as [string, unknown]
  // Asked before the window closes (`server.ts`): what was typed before has been dealt with by now.
  if (event === 'haiku:caught-up') void fetch('/caught-up', { method: 'POST' })
  for (const listener of listeners.get(event) ?? []) listener(payload)
}

/** JSON has no bytes, and pictures are sent as bytes: they are marked, and made again there. */
const withBytes = (_key: string, value: unknown): unknown => {
  if (!(value instanceof Uint8Array)) return value
  let text = ''
  for (let at = 0; at < value.length; at += 0x8000)
    text += String.fromCharCode(...value.subarray(at, at + 0x8000))
  return { $bytes: btoa(text) }
}

async function invoke(channel: string, request: unknown): Promise<Result<unknown>> {
  const answer = await fetch('/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel, request }, withBytes),
  })
  if (!answer.ok) throw new Error(`${channel}: ${answer.status}`)
  return (await answer.json()) as Result<unknown>
}

Object.defineProperty(window, 'api', {
  value: buildApi(invoke, (event, listener) => {
    const known = listeners.get(event) ?? new Set()
    listeners.set(event, known.add(listener))
    return () => void known.delete(listener)
  }),
})

stayOnPage((url) => void window.api.app.openExternal({ url }))

// Haiku's WebKit has a menu of its own for a right click ("Reload"): the app's window has none where
// the app shows nothing. In a field it stays, for cut, copy and paste.
window.addEventListener('contextmenu', (event) => {
  const field = event.target instanceof Element && event.target.closest('input, textarea')
  if (!field) event.preventDefault()
})

// The caret's blinking (`haiku.css` says why it is not an animation here): it stands still while
// the writer types and while another window is in front. Only the caret itself is changed, so only
// its few pixels are drawn anew.
const BLINK_MS = 600
const CARETS = '.cm-focused > .cm-scroller > .cm-cursorLayer > .cm-cursor'
let shown = true
let still = 0
const show = (caret: boolean): void => {
  if (shown === caret) return
  shown = caret
  for (const drawn of document.querySelectorAll<HTMLElement>('.cm-cursor'))
    drawn.style.visibility = !caret && drawn.matches(CARETS) ? 'hidden' : ''
}
const hold = (): void => {
  still = Date.now() + BLINK_MS
  show(true)
}
window.addEventListener('keydown', hold, true)
window.addEventListener('pointerdown', hold, true)
setInterval(() => {
  if (Date.now() >= still) show(!document.hasFocus() || !shown)
}, BLINK_MS)
