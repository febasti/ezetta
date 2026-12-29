/** Wire shapes for the export. They mirror `src/core/export`. */
import { z } from 'zod'

const localText = z.object({ de: z.string(), en: z.string() }).strict()

/** Highlighted text: printed as any other (`hide`), highlighted, or left out. */
export const marksSchema = z.enum(['hide', 'show', 'omit'])

export const profileSchema = z
  .object({
    name: z.string().max(100),
    template: z.string().max(60),
    // An id of the app's styles, or the path of a style of the project's own (`styles/….csl`).
    citationStyle: z.string().max(200),
    marks: marksSchema,
    comments: z.enum(['remove', 'footnote']),
    hyphenate: z.boolean().optional(),
    binding: z.string().max(20).optional(),
    paper: z.string().max(20).optional(),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    pageWidth: z.string().max(20).optional(),
    pageHeight: z.string().max(20).optional(),
    facing: z.enum(['facing', 'single']).optional(),
    options: z.record(z.string().max(60), z.union([z.string().max(500), z.boolean()])),
  })
  .strict()

const optionBase = { id: z.string(), label: localText, hidden: z.boolean().optional() }
const optionValues = z.array(z.object({ id: z.string(), label: localText }).strict())
export const optionSchema = z.discriminatedUnion('type', [
  z.object({ ...optionBase, type: z.literal('text'), default: z.string() }).strict(),
  z.object({ ...optionBase, type: z.literal('bool'), default: z.boolean() }).strict(),
  z
    .object({
      ...optionBase,
      type: z.literal('enum'),
      default: z.string(),
      values: optionValues,
    })
    .strict(),
  z
    .object({
      ...optionBase,
      type: z.literal('number'),
      default: z.string(),
      min: z.number(),
      max: z.number(),
    })
    .strict(),
])
const option = optionSchema

export const templateSchema = z
  .object({
    id: z.string(),
    name: localText,
    description: localText,
    options: z.array(option),
    /** A bundled template cannot be changed; the writer's own can. */
    builtin: z.boolean(),
    /** A Typst template: it has no values to set, and is applied by its own main file. */
    typst: z.boolean(),
  })
  .strict()

/**
 * A problem the compiler reports, or the app found before it ran. `sheet` is null for the template;
 * `main` says that it is in the main file of a Typst template, at `line` of it.
 */
export const diagnosticSchema = z
  .object({
    severity: z.enum(['error', 'warning']),
    sheet: z.string().nullable(),
    line: z.number(),
    message: z.string().max(2000),
    main: z.boolean().optional(),
  })
  .strict()

export const warningsSchema = z
  .object({
    highlights: z.number(),
    comments: z.number(),
    missingCitations: z.number(),
    checks: z.number(),
    /**
     * Where the comments, the places that still need a citation and the citations to check stand,
     * in the order of the export.
     */
    open: z.array(
      z
        .object({
          kind: z.enum(['comment', 'missing', 'check']),
          sheet: z.string(),
          line: z.number(),
        })
        .strict(),
    ),
    /**
     * References that lead nowhere in the export: to a heading no sheet of it has, to a figure
     * without a caption, or to a label that nothing has.
     */
    references: z.array(
      z.object({ sheet: z.string(), line: z.number(), label: z.string() }).strict(),
    ),
    /** Citations of works the bibliography does not have. */
    unknownCitations: z.array(
      z.object({ sheet: z.string(), line: z.number(), key: z.string() }).strict(),
    ),
    /** Passages that print nothing: a short form that is only the mark for the place, and no place. */
    emptyPassages: z.array(
      z.object({ sheet: z.string(), line: z.number(), key: z.string() }).strict(),
    ),
    /** Figures whose image is not chosen yet (they print as an empty frame). */
    emptyImages: z.array(z.object({ sheet: z.string(), line: z.number() }).strict()),
    /** Comments that are opened and not closed: what stands after one is not printed. */
    openComments: z.array(z.object({ sheet: z.string(), line: z.number() }).strict()),
    /** The title page is printed and the project names no author for it. */
    noAuthors: z.boolean(),
    /**
     * Works are in a list of sources, and the citation style numbers its works: they are printed
     * in one list all the same.
     */
    oneListByNumber: z.boolean(),
  })
  .strict()

export const exportInfoSchema = z
  .object({
    templates: z.array(templateSchema),
    styles: z.array(z.object({ id: z.string(), label: z.string() }).strict()),
    profile: profileSchema,
    /**
     * The template the project names, when this computer does not have it (one of the writer's own
     * from another computer): `profile` names the template the pages are made with meanwhile.
     */
    missingTemplate: z.string().nullable(),
    warnings: warningsSchema,
    /** Whether the Typst compiler was found. */
    compiler: z.boolean(),
  })
  .strict()

/** A small picture of the first page of a template, made from a sample text. `png` is base64; null when the compiler is missing or failed. */
export const thumbnailSchema = z.object({ png: z.string().max(3_000_000).nullable() }).strict()

/**
 * An export of some sheets only (`core/export/selection.ts`): the paths of the sheets to print, and
 * whether the title page, the Titelei's texts, the contents and the lists are printed too.
 */
export const exportSelectionSchema = z
  .object({
    sheets: z.array(z.string().max(1000)).min(1).max(10_000),
    titelei: z.boolean(),
  })
  .strict()

export const exportRequestSchema = z
  .object({
    profile: profileSchema,
    /** Only these sheets; absent: the whole project. */
    selection: exportSelectionSchema.optional(),
    dialogTitle: z.string().max(200),
    filterName: z.string().max(100),
    /** The file name the save dialog proposes. */
    fileName: z.string().max(200),
  })
  .strict()

/** A page of the preview: its size in points, and what its picture is told from another by. */
export const pageSizeSchema = z
  .object({ width: z.number(), height: z.number(), hash: z.string() })
  .strict()

/** A heading of the preview's pages, for its outline: where it stands, in points from the top of its page. */
export const outlineEntrySchema = z
  .object({
    level: z.number().int(),
    number: z.string().max(40).nullable(),
    text: z.string().max(300),
    page: z.number().int(),
    y: z.number(),
  })
  .strict()

const boxShape = { x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }
const yes = z.literal(true).exactOptional()

/** Where an element of the template stands on the preview's pages (`core/export/spots.ts`), in points. */
export const spotSchema = z
  .object({
    element: z.string().max(40),
    key: z.string().max(60),
    page: z.number().int(),
    ...boxShape,
    em: z.number(),
    order: z.number(),
    more: yes,
    inline: yes,
    inner: yes,
    row: yes,
    slot: z.enum(['left', 'center', 'right']).exactOptional(),
    empty: yes,
    follows: yes,
    led: yes,
    cell: z.object(boxShape).strict().exactOptional(),
  })
  .strict()

/** Every element where it stands, with the page as the engine counted it out. */
export const spotsSchema = z
  .object({
    page: z
      .object({
        width: z.number(),
        height: z.number(),
        facing: z.boolean(),
        em: z.number(),
        top: z.number(),
        bottom: z.number(),
        inside: z.number(),
        outside: z.number(),
        hasNotes: z.boolean(),
        notes: z.number(),
        notesGap: z.number(),
        headings: z.number(),
        headingsGap: z.number(),
        headingsOutside: z.boolean(),
        columns: z.number(),
        columnGap: z.number(),
        leading: z.number(),
        textFrom: z.number(),
      })
      .strict(),
    list: z.array(spotSchema),
  })
  .strict()

/**
 * The preview: the pages of the project made as SVG images in the project's `_build/preview`
 * folder, served like the project's other images, with the size of each, the headings on them and
 * where the template's elements stand. `superseded`: a newer refresh was asked for while this one
 * ran.
 */
export const exportPreviewSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      pages: z.number(),
      sizes: z.array(pageSizeSchema),
      outline: z.array(outlineEntrySchema),
      /** None with a Typst template, which does not say where its elements are. */
      spots: spotsSchema.nullable(),
      diagnostics: z.array(diagnosticSchema),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      reason: z.enum(['no_compiler', 'failed', 'superseded']),
      diagnostics: z.array(diagnosticSchema),
    })
    .strict(),
])

export const exportResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      path: z.string(),
      pages: z.number().nullable(),
      diagnostics: z.array(diagnosticSchema),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      reason: z.enum(['cancelled', 'no_compiler', 'failed']),
      diagnostics: z.array(diagnosticSchema),
    })
    .strict(),
])

/** What "Als Typst-Ordner speichern" asks: the profile as it is being edited, and what the save dialog says. */
export const typstFolderRequestSchema = z
  .object({
    profile: profileSchema,
    dialogTitle: z.string().max(200),
    /** The folder name the save dialog proposes. */
    name: z.string().max(200),
  })
  .strict()

/**
 * The project saved as a plain Typst project. `kept`: files of the folder that were there already
 * and are not the template's (a main file changed there), which were left as they are; `missing`:
 * pictures a sheet names that are not files of the project. `not_empty`: the folder holds something
 * that is no Typst project of the app; `in_project`: it is the project's own folder, or in it.
 */
export const typstFolderResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      path: z.string(),
      kept: z.array(z.string().max(1000)).max(2000),
      missing: z.array(z.string().max(1000)).max(2000),
    })
    .strict(),
  z
    .object({ ok: z.literal(false), reason: z.enum(['cancelled', 'not_empty', 'in_project']) })
    .strict(),
])

/** The formats the export through Pandoc offers. */
export const pandocFormatSchema = z.enum(['docx', 'latex', 'markdown', 'html', 'epub'])

/** What the writer chose for a format: what becomes of highlights, comments shown, headings numbered. */
export const pandocChoiceSchema = z
  .object({ marks: marksSchema, comments: z.boolean(), numberHeadings: z.boolean() })
  .strict()

/** Something of a sheet the document could not take as it is. `detail`: the label, key, function or path. */
export const pandocProblemSchema = z
  .object({
    kind: z.enum(['reference', 'citation', 'function', 'code', 'formula', 'image']),
    sheet: z.string(),
    line: z.number(),
    detail: z.string().max(500),
  })
  .strict()

/** Whether Pandoc is installed (`old`: a version before 3.0), and the Word file with the styles, by its name. */
export const pandocInfoSchema = z
  .object({
    state: z.enum(['ready', 'missing', 'old']),
    version: z.string().max(40).nullable(),
    /** The name of the file that sets a format's look, for each format that has one chosen. */
    looks: z.record(z.string().max(20), z.string().max(300)),
    /** The format this project was last exported in here, and what was chosen for each format. */
    format: pandocFormatSchema.nullable(),
    choices: z.record(z.string().max(20), pandocChoiceSchema),
  })
  .strict()

/**
 * What an export finds before it is made, and the dialog's sample. What only Pandoc can tell (a
 * formula it cannot read) is said after the export.
 */
export const pandocCheckSchema = z
  .object({
    problems: z.array(pandocProblemSchema),
    /** The citation of the sample as the project's citation style sets it; null when none can be made. */
    citation: z
      .object({
        note: z.boolean(),
        runs: z
          .array(
            z
              .object({
                t: z.string().max(300),
                i: z.literal(true).optional(),
                b: z.literal(true).optional(),
                sc: z.literal(true).optional(),
                sup: z.literal(true).optional(),
              })
              .strict(),
          )
          .max(100),
      })
      .strict()
      .nullable(),
  })
  .strict()

/** An export through Pandoc: the format, and what the document shows of the writer's notes. */
export const pandocRequestSchema = z
  .object({
    format: pandocFormatSchema,
    marks: marksSchema,
    comments: z.enum(['remove', 'footnote']),
    /** Headings carry their number, and a reference names it. */
    numberHeadings: z.boolean(),
    /** Only these sheets; absent: the whole project. */
    selection: exportSelectionSchema.optional(),
    dialogTitle: z.string().max(200),
    filterName: z.string().max(100),
    fileName: z.string().max(200),
  })
  .strict()

/** `message`: what Pandoc printed (its warnings, or why it failed). */
export const pandocResultSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      path: z.string(),
      /** The folder beside the file that holds what it needs (images, the bibliography), when it has one. */
      folder: z.string().nullable(),
      problems: z.array(pandocProblemSchema),
      message: z.string().max(2000),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      /** `no_look`: the writer's file for the look is not there any more; `message` names it. */
      reason: z.enum(['cancelled', 'no_pandoc', 'no_look', 'failed']),
      problems: z.array(pandocProblemSchema),
      message: z.string().max(2000),
    })
    .strict(),
])

/** How the template of the saved profile numbers headings. */
export const headingNumberingSchema = z
  .object({
    formats: z
      .array(z.enum(['arabic', 'roman', 'roman_lower', 'alpha', 'alpha_lower']))
      .min(1)
      .max(8),
    depth: z.number().int().min(0).max(6),
    separator: z.enum(['point', 'dash', 'space']),
    /** The words the template uses for what a reference points at, where it does not use the language's own. */
    supplements: z
      .object({
        sec: z.string().max(60).optional(),
        fig: z.string().max(60).optional(),
        tbl: z.string().max(60).optional(),
        eq: z.string().max(60).optional(),
        lst: z.string().max(60).optional(),
      })
      .strict(),
    /** What stands between the label of a caption and its text: of a figure, a table, a listing. */
    captionSeparators: z
      .object({
        fig: z.enum(['colon', 'period', 'dash', 'space']),
        tbl: z.enum(['colon', 'period', 'dash', 'space']),
        lst: z.enum(['colon', 'period', 'dash', 'space']),
      })
      .strict(),
    /** The paper of the document in centimetres, for what the text draws in the page's shape. */
    page: z.object({ width: z.number().positive(), height: z.number().positive() }).strict(),
  })
  .strict()
