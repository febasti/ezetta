/** Wire shapes for the versions of a project. They mirror `src/main/services/history.ts`. */
import { z } from 'zod'

export const versionKindSchema = z.enum(['auto', 'named', 'export', 'restore', 'quotes'])

export const versionSchema = z
  .object({
    id: z.string(),
    /** Milliseconds since 1970. */
    time: z.number(),
    kind: versionKindSchema,
    name: z.string().nullable(),
    /** The computer it was taken on, when that is not this one. */
    computer: z.string().nullable(),
  })
  .strict()
export type VersionDto = z.infer<typeof versionSchema>

/** What a version changed against the one before it. */
export const versionChangesSchema = z
  .object({
    id: z.string(),
    sheets: z.array(
      z
        .object({
          /** The path in the project, and the sheet's in the tree. */
          path: z.string(),
          sheet: z.string(),
          title: z.string(),
          /** Its words more than before, or less. */
          words: z.number(),
        })
        .strict(),
    ),
    /** How many files that are no sheets changed. */
    others: z.number(),
    /** No version comes before it. */
    first: z.boolean(),
  })
  .strict()
export type VersionChangesDto = z.infer<typeof versionChangesSchema>

export const versionFileSchema = z
  .object({
    path: z.string(),
    /** The sheet's path inside `content/`, or null for another file (the manifest, an image). */
    sheet: z.string().nullable(),
    /** `modified`: not the same now as in the version. `deleted`: gone since. */
    change: z.enum(['modified', 'deleted']),
    /** A sheet's first line. */
    title: z.string(),
    /** Not text to compare (an image, a very large file): shown by its size. */
    binary: z.boolean(),
  })
  .strict()
export type VersionFileDto = z.infer<typeof versionFileSchema>
