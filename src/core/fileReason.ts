/**
 * Why a file could not be read or written, as the page is told it: the system's code and the call
 * that failed ("EACCES (open)"), or the code alone, which the page has a sentence for. The system's
 * own message names the path and is in English: it goes to the log, never to the page.
 */
export function fileReason(cause: unknown): string | null {
  if (typeof cause !== 'object' || cause === null) return null
  const { code, syscall } = cause as { code?: unknown; syscall?: unknown }
  if (typeof code !== 'string' || !/^E[A-Z0-9]+$/.test(code)) return null
  return typeof syscall === 'string' && /^[a-z_]+$/.test(syscall) ? `${code} (${syscall})` : code
}

/** What a file failure says when its cause is no file error of the system. */
export const UNKNOWN_FILE_REASON = 'unknown'
