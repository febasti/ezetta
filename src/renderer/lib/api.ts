import type { IpcError, Result } from '@shared/ipc'
import { i18n } from '../i18n/i18n.svelte'
import { ioReason } from './ioReason'
import { notify } from './ui.svelte'

export function errorText(error: IpcError): string {
  // A file error comes with the system's own message, in English: where it names a reason the app
  // has a sentence for, the writer reads that.
  const reason = error.code === 'io' ? ioReason(error.message) : null
  if (reason) return i18n.t(`error.io.${reason}`)
  return i18n.t(`error.${error.code}`, { message: error.message })
}

/** Unwraps an IPC result. A failure becomes a notice and `null`, so callers just stop. */
export async function call<T>(pending: Promise<Result<T>>): Promise<T | null> {
  const result = await pending
  if (result.ok) return result.value
  // The system's message (which file, which call) goes to the log: the notice may leave it out.
  if (result.error.code === 'io') console.error(`[io] ${result.error.message}`)
  notify('error', errorText(result.error))
  return null
}
