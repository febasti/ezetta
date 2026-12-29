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
      'part_missing',
      'part_outside',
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
      /** `parts`: nothing went wrong, the import waits for an answer (`importing.goOn`). */
      reason: z.enum(['cancelled', 'format', 'too_large', 'slow', 'failed', 'parts']),
      /** What Pandoc said when it failed. */
      message: z.string().max(2000),
      /** With `parts`: the name of the document, and its files that lie outside its folder. */
      file: z.string().max(300).optional(),
      parts: z.array(z.string().max(5000)).max(1000).optional(),
    })
    .strict(),
])
