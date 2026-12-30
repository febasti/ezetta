/**
 * Wire shapes for projects. They mirror the types in `src/core/project`, which `shared` may not
 * import. The main process returns core values where these shapes are expected, so TypeScript
 * rejects any drift between the two.
 */
import { z } from 'zod'

export const statusSchema = z.enum(['draft', 'revised', 'final'])
/** The list a literature file's works go into, when it is not the literature (`core/bib/lists.ts`). */
export const workListSchema = z.enum(['unprinted', 'printed', 'sources'])
export type StatusDto = z.infer<typeof statusSchema>

export interface SheetNodeDto {
  kind: 'sheet'
  path: string
  name: string
  export: boolean
  inExport: boolean
  status: StatusDto
  goal: number | null
  words: number
  footnoteWords: number
  chars: number
  footnoteChars: number
  spaces: number
  title: string
  preview: [level: number, text: string][]
  footnotes: number
  footnotesAfterChapter: number | null
  figures: number
  tables: number
  citations: [key: string, at: number][]
  missingCitations: number[]
  citationChecks: number[]
  targets: [
    kind: 'sec' | 'fig' | 'tbl' | 'eq' | 'lst',
    label: string,
    level: number,
    title: string,
    at: number,
    labelAt: number,
    image?: string,
  ][]
  annotations: [kind: 'highlight' | 'comment', at: number, text: string][]
  /** The passages of works in it, by what they are known by, with the heading each stands under. */
  passages?: { names: string[]; section: string; at: number }[]
}
export interface MissingNodeDto {
  kind: 'missing'
  path: string
  name: string
}
export interface GroupNodeDto {
  kind: 'group'
  path: string
  name: string
  export: boolean
  icon: string | null
  color: string | null
  goal: number | null
  inExport: boolean
  children: TreeNodeDto[]
  sheetCount: number
  words: number
}
export type TreeNodeDto = SheetNodeDto | MissingNodeDto | GroupNodeDto

const sheetNode: z.ZodType<SheetNodeDto> = z.object({
  kind: z.literal('sheet'),
  path: z.string(),
  name: z.string(),
  export: z.boolean(),
  inExport: z.boolean(),
  status: statusSchema,
  goal: z.number().nullable(),
  words: z.number(),
  footnoteWords: z.number(),
  chars: z.number(),
  footnoteChars: z.number(),
  spaces: z.number(),
  title: z.string(),
  preview: z.array(z.tuple([z.number(), z.string()])),
  footnotes: z.number(),
  footnotesAfterChapter: z.number().nullable(),
  figures: z.number(),
  tables: z.number(),
  citations: z.array(z.tuple([z.string(), z.number()])),
  missingCitations: z.array(z.number()),
  citationChecks: z.array(z.number()),
  targets: z.array(
    z.tuple([
      z.enum(['sec', 'fig', 'tbl', 'eq', 'lst']),
      z.string(),
      z.number(),
      z.string(),
      z.number(),
      z.number(),
      z.string().optional(),
    ]),
  ),
  annotations: z.array(z.tuple([z.enum(['highlight', 'comment']), z.number(), z.string()])),
  passages: z
    .array(z.object({ names: z.array(z.string()), section: z.string(), at: z.number() }))
    .optional(),
})
const missingNode: z.ZodType<MissingNodeDto> = z.object({
  kind: z.literal('missing'),
  path: z.string(),
  name: z.string(),
})
const groupNode: z.ZodType<GroupNodeDto> = z.lazy(() =>
  z.object({
    kind: z.literal('group'),
    path: z.string(),
    name: z.string(),
    export: z.boolean(),
    icon: z.string().nullable(),
    color: z.string().nullable(),
    goal: z.number().nullable(),
    inExport: z.boolean(),
    children: z.array(treeNode),
    sheetCount: z.number(),
    words: z.number(),
  }),
)
const treeNode: z.ZodType<TreeNodeDto> = z.lazy(() => z.union([sheetNode, missingNode, groupNode]))

export const TITELEI_SLOTS = ['abstract', 'dedication', 'preface', 'acknowledgements'] as const
export const titeleiSlotSchema = z.enum(TITELEI_SLOTS)

export const authorSchema = z
  .object({ name: z.string().max(300), affiliation: z.string().max(300) })
  .strict()

/** The title page fields and the sheet of each slot of the Titelei (null while a slot is empty). */
export const titeleiSchema = z.object({
  subtitle: z.string(),
  authors: z.array(authorSchema),
  date: z.string(),
  version: z.string(),
  head: z.string(),
  foot: z.string(),
  image: z.string(),
  slots: z.object({
    abstract: sheetNode.nullable(),
    dedication: sheetNode.nullable(),
    preface: sheetNode.nullable(),
    acknowledgements: sheetNode.nullable(),
  }),
})
export type TiteleiDto = z.infer<typeof titeleiSchema>

export const warningSchema = z.union([
  z.object({ kind: z.literal('missing'), path: z.string() }),
  z.object({ kind: z.literal('unlisted'), path: z.string() }),
  z.object({
    kind: z.literal('manifest'),
    problem: z.enum(['ignored', 'unreadable', 'version']),
    detail: z.string(),
  }),
])

export const snapshotSchema = z.object({
  revision: z.number(),
  title: z.string(),
  language: z.string(),
  citationStyle: z.string(),
  goalWords: z.number().nullable(),
  footnoteRestart: z.enum(['continuous', 'chapter']),
  bibliographyStamp: z.string(),
  bibliographyFiles: z.array(
    z.object({
      path: z.string(),
      works: z.number(),
      shadowed: z.number(),
      missing: z.boolean(),
      list: workListSchema.optional(),
    }),
  ),
  quoteBlockMarks: z.boolean(),
  quoteStyle: z.enum([
    'auto',
    'de',
    'de-guillemets',
    'ch',
    'fr',
    'en',
    'en-single',
    'sv',
    'pl',
    'ja',
  ]),
  historyEnabled: z.boolean(),
  proofing: z.object({
    language: z.string(),
    level: z.enum(['default', 'picky']),
    disabledRules: z.array(z.string()),
    disabledCategories: z.array(z.string()),
  }),
  titelei: titeleiSchema,
  /** The excerpts of works: sheets of their own kind, outside the tree. */
  excerpts: z.array(
    z.object({
      path: z.string(),
      work: z.string().nullable(),
      passages: z.number(),
      words: z.number(),
      /** Another number when its text is another. */
      stamp: z.number(),
    }),
  ),
  tree: groupNode,
  warnings: z.array(warningSchema),
  totalWords: z.number(),
  totalSheets: z.number(),
})
export type SnapshotDto = z.infer<typeof snapshotSchema>

/** A project of the welcome page's list. */
export const recentSchema = z.object({
  path: z.string(),
  title: z.string(),
  /** When it was last open here, its words then, and its goal, as far as they are known. */
  at: z.number().optional(),
  words: z.number().optional(),
  goal: z.number().nullable().optional(),
  /** Its symbol and the colour of it, as the writer chose them for all of its sheets. */
  icon: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  /** Where it lies, in the names a file manager shows (`core/project/whereabouts.ts`). */
  place: z
    .object({
      kind: z.enum(['computer', 'cloud', 'drive', 'app']),
      name: z.string().optional(),
      known: z.enum(['documents', 'desktop', 'downloads']).optional(),
      folders: z.array(z.string()),
    })
    .strict(),
})
export type RecentDto = z.infer<typeof recentSchema>

export const projectChangedSchema = z.object({
  snapshot: snapshotSchema,
  /** Sheets whose content on disk changed behind the app's back. */
  externallyChanged: z.array(z.string()),
})
export type ProjectChangedDto = z.infer<typeof projectChangedSchema>
