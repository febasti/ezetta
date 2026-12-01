/** Wire shapes for the writer's own templates and their editor. They mirror `src/core/export/custom.ts`. */
import { z } from 'zod'
import { optionSchema } from './export'

const localText = z.object({ de: z.string(), en: z.string() }).strict()

/** What a style sets: element id, then property id, then the value. */
export const setsSchema = z.record(
  z.string().max(60),
  z.record(z.string().max(60), z.union([z.string().max(200), z.boolean()])),
)

export const templateEntrySchema = z
  .object({
    id: z.string(),
    name: localText,
    builtin: z.boolean(),
    /** The bundled template a custom one is made from. */
    base: z.string().nullable(),
    /** A Typst template: one that is not made for the app, applied by its own main file. */
    typst: z.boolean(),
  })
  .strict()

/** The longest main file of a Typst template (`MAX_MAIN_LENGTH`). */
export const mainFileSchema = z.string().max(200_000)

const value = z.union([z.string().max(500), z.boolean()])

/** An option as the editor shows it: the option, what the base's default is, and whether the dialog offers it. */
export const optionDetailSchema = z.intersection(
  optionSchema,
  z.object({ baseDefault: value, hidden: z.boolean() }),
)

/** A font family and its variants (`core/export/fonts.ts`). */
export const fontFamilySchema = z
  .object({
    name: z.string().max(200),
    variants: z
      .array(
        z
          .object({
            style: z.enum(['normal', 'italic', 'oblique']),
            weight: z.tuple([z.number(), z.number()]),
          })
          .strict(),
      )
      .max(500),
    smallCaps: z.enum(['yes', 'no', 'unknown']).optional(),
  })
  .strict()

export const templateDetailSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    builtin: z.boolean(),
    base: z.string().nullable(),
    baseSets: setsSchema,
    overrides: setsSchema,
    /** The families a property can name here, with their variants: Typst's own and the system's. */
    families: z.array(fontFamilySchema),
    /** The options of the template, with what the base has and what the writer changed. */
    options: z.array(optionDetailSchema),
    /** For a Typst template: its main file, the one it came with, and the package it is made from. */
    typst: z
      .object({ main: mainFileSchema, starter: mainFileSchema, source: z.string().max(200) })
      .strict()
      .nullable(),
  })
  .strict()

export const templateFileSchema = z
  .object({ dialogTitle: z.string().max(200), filterName: z.string().max(100) })
  .strict()
