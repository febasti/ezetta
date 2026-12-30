/**
 * Wire shapes for the marks from Zotero. They mirror `src/core/zotero`, which `shared` may not
 * import; the main process returns core values where these shapes are expected.
 */
import { z } from 'zod'

const progressSchema = z.object({ done: z.number(), of: z.number() }).strict()

export const zoteroStateSchema = z.enum([
  /** Switched off: Zotero is not asked for anything. */
  'off',
  /** The library is read for the first time, or anew. */
  'reading',
  'connected',
  /** Zotero is not open. What was read before is still there. */
  'closed',
  /** Zotero is open and does not let other programs read. */
  'denied',
  /** A Zotero before version 10. */
  'outdated',
  /** It is there and does not answer as it should. */
  'failed',
])

export const zoteroStatusSchema = z
  .object({
    state: zoteroStateSchema,
    /** What the app has of the library: also while Zotero is closed. */
    marks: z.number(),
    works: z.number(),
    /** When Zotero was last asked and everything was read; null when never. */
    readAt: z.number().nullable(),
    /** The marks that are being read. */
    reading: progressSchema.nullable(),
    /** The files whose page numbers are being looked up. */
    pages: progressSchema.nullable(),
    /** Counts up whenever the marks or their pages are others: then `zotero.library` is asked again. */
    revision: z.number(),
  })
  .strict()
export type ZoteroStatus = z.infer<typeof zoteroStatusSchema>

/** The page a mark is on. `unknown`: nothing says what is printed there, so it is no page to cite. */
const markPageSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('printed'), page: z.string(), to: z.string().optional() }).strict(),
  z
    .object({
      state: z.literal('corrected'),
      page: z.string(),
      to: z.string().optional(),
      offset: z.number(),
      by: z.enum(['text', 'range', 'writer']),
    })
    .strict(),
  z.object({ state: z.literal('unknown'), count: z.number().nullable() }).strict(),
])

const libraryMarkSchema = z
  .object({
    key: z.string(),
    file: z.string(),
    kind: z.enum(['highlight', 'underline', 'image', 'ink', 'note', 'text']),
    text: z.string(),
    joined: z.array(z.string()),
    digits: z.array(z.object({ at: z.number(), length: z.number() }).strict()),
    comment: z.string(),
    color: z.string(),
    page: markPageSchema,
    picture: z
      .object({ width: z.number(), height: z.number(), id: z.string().nullable() })
      .strict()
      .nullable(),
    /** The page of the PDF, counted from 0. */
    at: z.number().nullable(),
  })
  .strict()

const markedWorkSchema = z
  .object({
    key: z.string(),
    item: z.string(),
    marks: z.array(libraryMarkSchema),
    files: z.array(z.object({ key: z.string(), pages: z.number() }).strict()),
    collections: z.array(z.string()),
  })
  .strict()
/** One work of the project's literature with its marks; null when Zotero has none of it. */
export const zoteroWorkSchema = z.object({ work: markedWorkSchema.nullable() }).strict()

/** The works of the project's literature that are in Zotero, by citation key; the others are counted. */
export const markedLibrarySchema = z
  .object({
    works: z.array(markedWorkSchema),
    collections: z.array(
      z.object({ key: z.string(), name: z.string(), parent: z.string().nullable() }).strict(),
    ),
    unmatched: z
      .object({ works: z.number(), marks: z.number(), outside: z.array(z.array(z.string())) })
      .strict(),
  })
  .strict()

/** The marks whose words, and whose pages, were found in each sheet (`core/zotero/used.ts`). */
export const zoteroFoundSchema = z.array(
  z
    .object({
      path: z.string(),
      found: z
        .object({
          words: z.array(z.string()),
          pages: z.array(z.string()),
          at: z.record(z.string(), z.number()),
          cited: z.array(z.tuple([z.string(), z.number(), z.number()])),
        })
        .strict(),
    })
    .strict(),
)

const key = z.string().regex(/^[A-Z0-9]{8}$/)
/** What Zotero shall show: a mark in its file, a page of a file, a work, or nothing but itself. */
export const zoteroShowSchema = z
  .object({
    mark: z.object({ file: key, key }).strict().nullable(),
    work: key.optional(),
    /** A page of a file, counted from 0. */
    page: z
      .object({ file: key, index: z.number().int().min(0).max(99_999) })
      .strict()
      .optional(),
  })
  .strict()

export const zoteroPictureRequestSchema = z.object({ key }).strict()
/** A picture as an address the page can show; null when it cannot be made now. */
export const zoteroPictureSchema = z.object({ url: z.string().nullable() }).strict()

/** A picture that shall become a file of the project: named by its work and its printed page. */
export const zoteroAddPictureSchema = z
  .object({ key, work: z.string().max(300), page: z.string().max(100).nullable() })
  .strict()
export const zoteroAddedPictureSchema = z.object({ path: z.string().nullable() }).strict()

/** A picture of an excerpt that goes into the text, by its file. */
export const zoteroPrintPictureSchema = z.object({ path: z.string().max(1000) }).strict()
/** `small`: Zotero could not be asked, so it is the small picture of the excerpt. */
export const zoteroPrintedPictureSchema = z
  .object({ path: z.string().nullable(), small: z.boolean() })
  .strict()

const citationKey = z.string().min(1).max(300)
export const zoteroWorkRequestSchema = z.object({ work: citationKey }).strict()

/** Marks of a work that shall become passages of its excerpt (`core/excerpts/make.ts`). */
export const zoteroPassagesRequestSchema = z
  .object({ work: citationKey, keys: z.array(key).min(1).max(5000) })
  .strict()
export const zoteroPassagesSchema = z
  .object({
    blocks: z.array(
      z
        .object({ source: z.string(), keys: z.array(z.string()), place: z.string().nullable() })
        .strict(),
    ),
    notes: z.array(z.string()),
    /** Pictures that could not be made now. */
    left: z.number(),
  })
  .strict()

/** The page these marks are on, or one `step` pages further on or back. */
export const zoteroPagePictureRequestSchema = z
  .object({ keys: z.array(key).min(1).max(500), step: z.number().int().min(-9999).max(9999) })
  .strict()
const shownPageSchema = z
  .object({
    url: z.string(),
    width: z.number(),
    height: z.number(),
    /** Which page of the PDF, counted from 0, of how many. */
    index: z.number(),
    total: z.number(),
    /** Every mark on it, with its lines (or its picture) as shares of the page from its top left. */
    marks: z.array(
      z
        .object({
          key: z.string(),
          color: z.string(),
          picture: z.boolean(),
          boxes: z.array(
            z
              .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
              .strict(),
          ),
        })
        .strict(),
    ),
    wide: z.boolean(),
  })
  .strict()
/** A page to be read beside its words (`main/services/zoteroPictures.ts`); null when it cannot be shown now. */
export const zoteroPagePictureSchema = z.object({ page: shownPageSchema.nullable() }).strict()

export const zoteroHasPdfSchema = z.object({ pdf: z.enum(['yes', 'no', 'away', 'off']) }).strict()

/** The page a citation names, or another one of the file it is in (`main/services/zoteroCited.ts`). */
export const zoteroCitedPageRequestSchema = z.union([
  z
    .object({
      work: citationKey,
      place: z.string().max(2000).nullable(),
      near: z.string().max(20_000),
    })
    .strict(),
  z.object({ work: citationKey, file: key, index: z.number().int().min(0).max(99_999) }).strict(),
])
export const zoteroCitedPageSchema = z.union([
  z.object({ state: z.enum(['none', 'away']) }).strict(),
  z
    .object({
      state: z.literal('page'),
      file: z.string(),
      page: shownPageSchema,
      notes: z.array(z.object({ key: z.string(), text: z.string(), y: z.number() }).strict()),
      quoted: z.array(z.string()),
      printed: z.object({ from: z.number(), to: z.number() }).strict().nullable(),
      found: z.enum(['place', 'start', 'unknown', 'outside']),
    })
    .strict(),
])

export type ZoteroCitedPage = z.infer<typeof zoteroCitedPageSchema>

/** What the writer says of a file: on this page of the PDF, counted from 1, this number is printed. */
export const zoteroPageRequestSchema = z
  .object({
    file: key,
    /** The mark it is said at. */
    mark: key.optional(),
    /** Null takes back what was said of the file. */
    page: z
      .object({
        count: z.number().int().min(1).max(99_999),
        printed: z.number().int().min(1).max(99_999),
      })
      .strict()
      .nullable(),
  })
  .strict()
