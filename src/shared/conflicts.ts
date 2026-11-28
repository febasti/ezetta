/** Wire shapes for conflict copies. They mirror `src/main/services/conflictCopies.ts`. */
import { z } from 'zod'

export const conflictCopySchema = z
  .object({
    /** The copy's path in the project. */
    path: z.string(),
    /** The path of the file it is a copy of. */
    original: z.string(),
    /** The sheet's path in the project's tree, or null for another file (the manifest, an image). */
    sheet: z.string().nullable(),
    /** A sheet's first line. */
    title: z.string(),
    /** False when the file itself is gone and only the copy is left. */
    originalExists: z.boolean(),
    /** When each was last changed, in milliseconds since 1970. */
    copyTime: z.number(),
    originalTime: z.number().nullable(),
    /** Whether the copy can become a sheet of its own beside the file. */
    canKeepBoth: z.boolean(),
  })
  .strict()
export type ConflictCopyDto = z.infer<typeof conflictCopySchema>

/** Which text stays: the file's, the copy's (it replaces the file's), or both (the copy becomes a sheet). */
export const conflictChoiceSchema = z.enum(['original', 'copy', 'both'])
export type ConflictChoice = z.infer<typeof conflictChoiceSchema>

export const conflictComparisonSchema = z
  .object({
    /** The texts, or null where there is no file or it is not text. */
    original: z.string().nullable(),
    copy: z.string().nullable(),
    binary: z.boolean(),
    originalSize: z.number().nullable(),
    copySize: z.number().nullable(),
  })
  .strict()
