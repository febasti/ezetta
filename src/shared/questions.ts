/** Wire shapes for the questions in the text that are answered from the writer's PDFs. */
import { z } from 'zod'

/** One question; a longer one is no question any more. */
export const QUESTION_MAX = 500
const question = z.string().trim().min(1).max(QUESTION_MAX)

/** A place in a work that is near to a question, whether it answers it or not. */
export const questionPlaceSchema = z
  .object({
    /** The sentence that says it, or is nearest, as it stands in the PDF. */
    sentence: z.string(),
    /** Zotero's key for the work. */
    item: z.string(),
    /** Its citation key; null when the project's literature does not have it. */
    key: z.string().nullable(),
    title: z.string(),
    names: z.array(z.string()),
    year: z.string().nullable(),
    file: z.string(),
    /** The page of the PDF, counted from 1. */
    count: z.number(),
    /** What is printed there; null when that is not sure, and so no page to cite. */
    page: z.string().nullable(),
  })
  .strict()
export type QuestionPlace = z.infer<typeof questionPlaceSchema>

/** One that answers it. */
export const questionFindSchema = questionPlaceSchema.extend({
  answer: z.string(),
  /** The second look agreed with the first. What is not sure is shown apart, and as such. */
  sure: z.boolean(),
})
export type QuestionFind = z.infer<typeof questionFindSchema>

export const questionAnswerSchema = z
  .object({
    /** How many works were looked through. */
    searched: z.number(),
    finds: z.array(questionFindSchema),
    /** The nearest places, when nothing answers it for certain: the writer may see more in them. */
    near: z.array(questionPlaceSchema),
  })
  .strict()
export type QuestionAnswer = z.infer<typeof questionAnswerSchema>

/** What is known of a question. `question` is as `sameQuestion` writes it. */
export const questionEntrySchema = z
  .object({
    question: z.string(),
    state: z.enum([
      'waiting',
      'done',
      /** No PDF was read through yet. */
      'empty',
      'slow',
      'failed',
    ]),
    answer: questionAnswerSchema.nullable(),
  })
  .strict()
export type QuestionEntry = z.infer<typeof questionEntrySchema>

export const questionsStatusSchema = z.enum([
  /** Switched off, or the passages are: nothing is looked for. */
  'off',
  /** The model that reads, or the program for it, is not on this computer. */
  'noModel',
  'ready',
])
export type QuestionsStatus = z.infer<typeof questionsStatusSchema>

export const lookQuestionsSchema = z.object({ questions: z.array(question).max(500) }).strict()
export const oneQuestionSchema = z.object({ question }).strict()
export const questionEntriesSchema = z.array(questionEntrySchema)
