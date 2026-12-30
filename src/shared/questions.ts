/** Wire shapes for the questions in the text that are answered from the writer's PDFs. */
import { z } from 'zod'

/** One question; a longer one is no question any more. */
export const QUESTION_MAX = 500
const question = z.string().trim().min(1).max(QUESTION_MAX)

const placeSchema = z
  .object({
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
/** Where in the library something stands. */
export type QuestionPlace = z.infer<typeof placeSchema>

/** A passage that is near to a question, whether it answers it or not. */
export const questionPassageSchema = placeSchema.extend({
  text: z.string(),
  /** The sentences of it that are nearest, which are shown first. The page is theirs. */
  from: z.number(),
  to: z.number(),
})
export type QuestionPassage = z.infer<typeof questionPassageSchema>

/** A sentence that answers it. */
export const questionFindSchema = placeSchema.extend({
  answer: z.string(),
  /** As it stands in the PDF. */
  sentence: z.string(),
  /** The second look agreed with the first. What is not sure is shown apart, and as such. */
  sure: z.boolean(),
})
export type QuestionFind = z.infer<typeof questionFindSchema>

export const questionAnswerSchema = z
  .object({
    /** How many works were looked through. */
    searched: z.number(),
    finds: z.array(questionFindSchema),
    /** The nearest passages, the nearest first: the writer may see more in them than the model. */
    near: z.array(questionPassageSchema),
  })
  .strict()
export type QuestionAnswer = z.infer<typeof questionAnswerSchema>

/** What is known of a question. `question` is as `sameQuestion` writes it. */
export const questionEntrySchema = z
  .object({
    question: z.string(),
    state: z.enum([
      /** It is being read for; `answer` has the nearest passages as soon as they are found. */
      'waiting',
      'done',
      /** There is no model to read for it: `answer` has the nearest passages, and that is all. */
      'near',
      /** No PDF was read through yet. */
      'empty',
      /** It could not be read for; what is nearest may be there all the same. */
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
  /** The model that reads, or the program for it, is not on this computer: passages are found. */
  'noModel',
  'ready',
])
export type QuestionsStatus = z.infer<typeof questionsStatusSchema>

export const lookQuestionsSchema = z.object({ questions: z.array(question).max(500) }).strict()
export const oneQuestionSchema = z.object({ question }).strict()
export const questionEntriesSchema = z.array(questionEntrySchema)
