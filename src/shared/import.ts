import { z } from 'zod'
import { snapshotSchema } from './project'

/**
 * Importing a document (Markdown, LaTeX, Word) into the open project through Pandoc: the request,
 * and what came of it. The kinds of problem are the core's (`core/import/problems.ts`); the main
 * process maps one onto the other, so the compiler holds them alike.
 */

export const importRequestSchema = z
  .object({
    /** A new sheet begins at every heading of this level or higher; 0 makes one sheet. */
    depth: z.number().int().min(0).max(4),
    dialogTitle: z.string().max(200),
    filterName: z.string().max(100),
    /** The name of the version taken before the import. */
    versionName: z.string().max(200),
  })
  .strict()

/** Whether Pandoc is installed for the import (`old`: a version it does not take). */
export const importInfoSchema = z
  .object({
    state: z.enum(['ready', 'missing', 'old']),
    version: z.string().max(40).nullable(),
  })
  .strict()

export const importProblemSchema = z
  .object({
    kind: z.enum([
      'heading_level',
      'formula',
      'element',
      'raw',
      'reference',
      'image_missing',
      'image_outside',
      'image_web',
      'image_type',
      'citation',
      'citation_key',
      'key_taken',
      'cell',
      'bibliography',
    ]),
    /** The sheet it is in (a path of the tree), or empty for what has no place. */
    sheet: z.string().max(4000),
    line: z.number().int(),
    detail: z.string().max(500),
  })
  .strict()

export const importResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      /** The name of the file that was imported. */
      file: z.string().max(300),
      group: z.string().max(4000),
      sheets: z.array(z.string().max(4000)),
      problems: z.array(importProblemSchema),
      snapshot: snapshotSchema,
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      reason: z.enum(['cancelled', 'no_pandoc', 'format', 'too_large', 'failed']),
      /** What Pandoc said when it failed. */
      message: z.string().max(2000),
    })
    .strict(),
])
