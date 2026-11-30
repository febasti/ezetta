/**
 * Why a file could not be read or written, for the reasons the app has a sentence for in the
 * writer's language. The main process passes the system's own message on ("Error: ENOSPC: no space
 * left on device, write"), which names the reason by its code.
 */
export const IO_REASONS = [
  'ENOSPC',
  'EACCES',
  'EPERM',
  'ENOENT',
  'EROFS',
  'EBUSY',
  'ENAMETOOLONG',
] as const
export type IoReason = (typeof IO_REASONS)[number]

/** The reason a system message names, or null for one the app has no sentence for. */
export function ioReason(message: string): IoReason | null {
  const code = /\b(E[A-Z]{3,})\b/.exec(message)?.[1]
  return IO_REASONS.find((reason) => reason === code) ?? null
}
