/**
 * Wire shapes for the index of passages: the texts of the writer's PDFs from Zotero, read through
 * once so that places that fit a paragraph can be found in them.
 */
import { z } from 'zod'

export const passagesStateSchema = z.enum([
  /** Switched off: there is no index. */
  'off',
  /** The model is not on this computer. */
  'noModel',
  /** No collection is chosen yet. */
  'choose',
  /** Zotero has to be open to go on, and is not. */
  'waiting',
  'working',
  'paused',
  /** The computer runs on its battery, and there is much to read: it goes on when it is plugged in. */
  'battery',
  'done',
  /** The model cannot be run, or the index cannot be written. */
  'failed',
])

const namesSchema = z.array(z.string())

export const passagesStatusSchema = z
  .object({
    state: passagesStateSchema,
    /** The PDFs of the chosen collections, and how many of them were gone through. */
    files: z.object({ done: z.number(), of: z.number() }).strict(),
    passages: z.number(),
    /** How long it will still take, in milliseconds; null while that cannot be said. */
    left: z.number().nullable(),
    /** The works whose PDF is a scan without text. */
    scans: namesSchema,
    /** The works whose PDF is not on this computer, or cannot be read. */
    unread: namesSchema,
    /** The keys of the chosen collections. */
    collections: z.array(z.string()),
  })
  .strict()
export type PassagesStatus = z.infer<typeof passagesStatusSchema>

/** The collections of the library in their order, each at its depth, with the works in it and below. */
export const collectionChoicesSchema = z.array(
  z
    .object({
      key: z.string(),
      /** Empty for the works that are in none. */
      name: z.string(),
      depth: z.number(),
      parent: z.string().nullable(),
      works: z.number(),
    })
    .strict(),
)
export type CollectionChoices = z.infer<typeof collectionChoicesSchema>

export const chosenCollectionsSchema = z
  .object({
    collections: z.array(z.string().regex(/^(?:[A-Z0-9]{8}|none)$/)).max(5000),
  })
  .strict()
