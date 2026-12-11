/**
 * Why a file could not be read or written, for the reasons the app has a sentence for in the
 * writer's language. The main process passes the system's code on, with the call that failed
 * ("ENOSPC (write)"); the system's own message, which names the path, stays in its log.
 */
export const IO_REASONS = [
  'ENOSPC',
  'EACCES',
  'EPERM',
  'ENOENT',
  'EROFS',
  'EBUSY',
  'ENAMETOOLONG',
  'EEXIST',
  'EISDIR',
  'ENOTDIR',
  'ENOTEMPTY',
  'EMFILE',
  'ENFILE',
  'EFBIG',
  'EIO',
  'EXDEV',
  'ETIMEDOUT',
] as const
export type IoReason = (typeof IO_REASONS)[number]

/** The system's code a message names ("EXDEV"), or null for a message that names none. */
export function ioCode(message: string): string | null {
  return /\b(E[A-Z0-9]{2,})\b/.exec(message)?.[1] ?? null
}

/** The reason a message names, or null for one the app has no sentence for. */
export function ioReason(message: string): IoReason | null {
  const code = ioCode(message)
  return IO_REASONS.find((reason) => reason === code) ?? null
}
