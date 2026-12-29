import type { IpcError, Result } from '@shared/ipc'
import { i18n } from '../i18n/i18n.svelte'
import { ioCode, ioReason } from './ioReason'
import { notify } from './ui.svelte'

export function errorText(error: IpcError): string {
  // A file error comes with the system's code: a sentence for it where the app has one, else the
  // code itself, which says what happened to someone who is asked for help.
  if (error.code === 'io') {
    const reason = ioReason(error.message)
    if (reason) return i18n.t(`error.io.${reason}`)
    const code = ioCode(error.message)
    return code ? i18n.t('error.io', { message: code }) : i18n.t('error.io.unknown')
  }
  return i18n.t(`error.${error.code}`, { message: error.message })
}

/** The system's message of a file error (which call, which code) goes to the log: what the writer
 * reads may leave it out. */
export function logFileError(error: IpcError): void {
  if (error.code === 'io') console.error(`[io] ${error.message}`)
}

/** Unwraps an IPC result. A failure becomes a notice and `null`, so callers just stop. */
export async function call<T>(pending: Promise<Result<T>>): Promise<T | null> {
  const result = await pending
  if (result.ok) return result.value
  logFileError(result.error)
  notify('error', errorText(result.error))
  return null
}
