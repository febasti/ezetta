/** Wire shapes for the language models the writer can have loaded, and what they need. */
import { z } from 'zod'

export const modelIdSchema = z.enum(['passages', 'questions'])

const modelStatusSchema = z
  .object({
    state: z.enum([
      'missing',
      /** It comes when the one before it is there. */
      'next',
      'loading',
      /** All of it came: it is checked, and made ready. */
      'checking',
      /** The writer stopped it, or the app was closed meanwhile. */
      'paused',
      /** The connection broke off, or there is none. */
      'offline',
      /** The disk is full. */
      'noRoom',
      /** What came is not the file that was asked for. It was thrown away. */
      'wrong',
      'failed',
      'there',
    ]),
    /** What is there of it, and what comes in all, in bytes. */
    done: z.number(),
    of: z.number(),
    /** What it takes on this computer once it is there. */
    kept: z.number(),
    /** How long it will still take, in milliseconds; null while that cannot be said. */
    left: z.number().nullable(),
  })
  .strict()
export type ModelStatus = z.infer<typeof modelStatusSchema>

export const modelsStatusSchema = z
  .object({
    passages: modelStatusSchema,
    questions: modelStatusSchema,
    /** Whether `llama-server`, which runs the model for the answers, was found on this computer. */
    program: z.boolean(),
    computer: z
      .object({
        system: z.enum(['mac', 'windows', 'linux']),
        /** The memory, and the free room on the disk the models go to, in bytes. */
        memory: z.number(),
        /** Null when the system does not say. */
        free: z.number().nullable(),
      })
      .strict(),
  })
  .strict()
export type ModelsStatus = z.infer<typeof modelsStatusSchema>
