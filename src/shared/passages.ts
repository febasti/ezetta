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

/**
 * What is asked for: the words that are searched for, the paragraph around them where they are few
 * (or nothing), and the keys of the works cited there.
 */
export const askPassagesSchema = z
  .object({
    words: z.string().max(100_000),
    around: z.string().max(100_000),
    cited: z.array(z.string()),
  })
  .strict()

/** The works of the library that fit, the best first, each with its nearest places. */
export const foundWorksSchema = z
  .object({
    /** How many works were looked through; 0 when there is nothing to look through yet. */
    searched: z.number(),
    works: z.array(
      z
        .object({
          /** Zotero's key for it. */
          item: z.string(),
          /** Its citation key; null when the project's literature does not have it. */
          key: z.string().nullable(),
          title: z.string(),
          names: z.array(z.string()),
          year: z.string().nullable(),
          /** How much of it is marked in Zotero. */
          marks: z.number(),
          places: z.array(
            z
              .object({
                file: z.string(),
                /** The page of the PDF, counted from 1. */
                count: z.number(),
                /** What is printed there; null when that is not sure, and so no page to cite. */
                page: z.string().nullable(),
                text: z.string(),
                /** The sentences in it that are nearest to the paragraph. */
                from: z.number(),
                to: z.number(),
                /** These words stand just so in what was asked for. */
                same: z.boolean(),
                /** Marked by the writer in Zotero: these sentences, or others beside them. */
                marked: z.enum(['here', 'beside']).nullable(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict()
export type FoundWorks = z.infer<typeof foundWorksSchema>
