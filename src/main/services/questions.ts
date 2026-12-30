import { createHash } from 'node:crypto'
import { setMaxListeners } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { own, put } from '@core/own'
import type { Reader } from './reader'
import { sameQuestion } from '@core/questions/ask'
import { agreed, askedFor, fitsKind } from '@core/questions/rules'
import {
  nameStands,
  namesIn,
  numbersStand,
  passageOf,
  saysNothing,
  startOf,
  withTypedNames,
} from '@core/questions/check'
import { portionsOf } from '@core/questions/portions'
import {
  comparePrompt,
  findPrompt,
  judgePrompt,
  matchPrompt,
  namesPrompt,
  sayPrompt,
  wordingsPrompt,
} from '@core/questions/prompt'
import type { Prompt } from '@core/questions/prompt'
import { questionAnswerSchema } from '@shared/questions'
import type {
  QuestionAnswer,
  QuestionEntry,
  QuestionFind,
  QuestionPassage,
  QuestionPlace,
  QuestionsStatus,
} from '@shared/questions'
import { pageAt } from './passageSearch'
import type { AskedPassage, AskedPassages, NearestPassages } from './passageSearch'
import { writeFileAtomic } from './rootedFs'

/**
 * The questions in the text, answered one after the other while the writer writes on: the model puts
 * a question into the words of books, the passages that may answer it are searched for, the model
 * reads them in portions, and looks at each find in three ways, of which two have to agree. The
 * passages nearest to it are there long before, for the writer to read. The answers are kept in the app's own data, by project and question, and never in the project.
 */

export interface QuestionsDeps {
  /** The folder the answers are kept in, a file for each project. */
  dir: string
  reader: Reader
  on: () => boolean
  hasModel: () => boolean
  /** The folder of the open project. */
  root: () => string | null
  /** `wordings`: the question as it was asked, then as books would have it. */
  search: (wordings: readonly string[]) => Promise<AskedPassages>
  /** What is nearest to the question as it was asked. */
  nearest: (question: string) => Promise<NearestPassages>
  /** Resolves when nothing else the writer waits for is being made (a PDF). */
  free: () => Promise<unknown>
  /** All questions in the sheets of the open project, as `sameQuestion` writes them. */
  stillAsked: () => Promise<ReadonlySet<string>>
  emit: (entry: QuestionEntry) => void
  log: (message: string, cause?: unknown) => void
  /** How long one question may take. */
  limitMs?: number
  now?: () => number
}

/** One to two minutes here; an older computer may need some times that, and nobody waits for it. */
const LIMIT_MS = 10 * 60_000
const PORTIONS = 6
const DAY = 24 * 60 * 60_000
/** An answer whose question was not seen for so long goes, if no sheet has it any more. */
const KEPT_DAYS = 30

const wordingsSchema = z.object({ deutsch: z.string(), englisch: z.string() })
const firstSchema = z.object({
  funde: z.array(z.object({ stelle: z.number(), satz: z.string(), antwort: z.string() })),
})
const judgedSchema = z.object({ urteil: z.string() })
const saidSchema = z.object({ satz: z.string() })
const comparedSchema = z.object({ urteile: z.array(judgedSchema) })
const namesSchema = z.object({ namen: z.array(z.string()) })

/** Counted up when questions are read in another way: what was kept before is asked anew. */
const READING = 3
const keptSchema = z.object({
  reading: z.literal(READING),
  root: z.string(),
  answers: z.record(z.string(), z.object({ seen: z.number(), answer: questionAnswerSchema })),
})
type Kept = z.infer<typeof keptSchema>

/** The question as it was typed, and as German and English books would have it, for the search. */
export async function wordingsOf(
  question: string,
  reader: Reader,
  signal: AbortSignal,
): Promise<string[]> {
  const { deutsch, englisch } = wordingsSchema.parse(
    await reader.ask(wordingsPrompt(question), signal),
  )
  return [question, ...withTypedNames(question, [deutsch, englisch])]
}

/** The answers of the model to some prompts; those it could not give are left out, but not all. */
async function askAll<T>(
  prompts: readonly Prompt[],
  schema: z.ZodType<T>,
  reader: Reader,
  signal: AbortSignal,
): Promise<(T | null)[]> {
  const answers = await Promise.allSettled(
    prompts.map(async (prompt) => schema.parse(await reader.ask(prompt, signal))),
  )
  signal.throwIfAborted()
  const failed = answers.find((one) => one.status === 'rejected')
  if (failed && answers.every((one) => one.status === 'rejected')) throw failed.reason
  return answers.map((one) => (one.status === 'fulfilled' ? one.value : null))
}

/** Looks for the answers to a question in what the search found, the nearest first. */
export async function readFor(
  question: string,
  { named, passages, worded }: Pick<AskedPassages, 'named' | 'passages' | 'worded'>,
  reader: Reader,
  signal: AbortSignal,
): Promise<QuestionFind[]> {
  const portions = [...portionsOf(passages, PORTIONS), ...portionsOf(worded, 1)]
  if (portions.length === 0) return []
  const read = await askAll(
    portions.map((portion) => findPrompt(question, portion)),
    firstSchema,
    reader,
    signal,
  )
  const all: { passage: AskedPassage; answer: string; sentence: string }[] = []
  for (const [i, portion] of portions.entries())
    for (const { stelle, satz, antwort } of read[i]?.funde ?? []) {
      const answer = antwort.trim()
      const sentence = satz.trim()
      const passage = portion[passageOf(sentence, stelle - 1, portion)]
      // What the source does not say, word for word, is not shown at all.
      if (!passage || saysNothing(answer) || !numbersStand(answer, sentence)) continue
      all.push({ passage, answer, sentence })
    }
  if (all.length === 0) return []
  all.sort((a, b) => b.passage.score - a.passage.score)
  // A sentence where two passages meet stands in both.
  const finds = all.filter(
    ({ passage, ...one }, i) =>
      i ===
      all.findIndex(
        (other) =>
          other.passage.item === passage.item &&
          other.sentence === one.sentence &&
          other.answer === one.answer,
      ),
  )
  const { namen } = namesSchema.parse(await reader.ask(namesPrompt(question), signal))
  const names = namesIn(question, namen)
  const judge = (prompts: Prompt[]) => askAll(prompts, judgedSchema, reader, signal)
  const [judged, statements] = await Promise.all([
    judge(finds.map((find) => judgePrompt(question, find, find.passage))),
    askAll(
      finds.map((find) => sayPrompt(find, find.passage)),
      saidSchema,
      reader,
      signal,
    ),
  ])
  const stated = finds.map((find, i) => ({ ...find, said: statements[i]?.satz ?? find.sentence }))
  const [matched, compared] = await Promise.all([
    judge(stated.map((find) => matchPrompt(question, find, find.passage))),
    // Without it the two others have to agree.
    askAll([comparePrompt(question, stated)], comparedSchema, reader, signal).catch(() => []),
  ])
  signal.throwIfAborted()
  const kind = askedFor(question)
  const results = finds.map(({ passage, answer, sentence }, i) => {
    const stands = nameStands(names, passage) || (named.length > 0 && nameStands(named, passage))
    const yes = [
      judged[i]?.urteil === 'ja' && stands,
      matched[i]?.urteil === 'ja',
      compared[0]?.urteile[i]?.urteil === 'ja',
    ]
    return {
      ...placeOf(passage, startOf(sentence, passage.text)),
      sentence,
      answer,
      sure: yes.filter(Boolean).length >= 2 && fitsKind(kind, answer),
    }
  })
  return kind === 'time' ? agreed(results) : results
}

function placeOf(passage: AskedPassage, at: number): QuestionPlace {
  const { item, key, title, names, year, file, pages } = passage
  const { count, page } = pageAt(pages, at)
  return { item, key, title, names, year, file, count, page }
}

const nearOf = ({ passages }: NearestPassages): QuestionPassage[] =>
  passages.map((one) => ({ ...placeOf(one, one.from), text: one.text, from: one.from, to: one.to }))

export function createQuestions({ limitMs = LIMIT_MS, now = Date.now, ...deps }: QuestionsDeps) {
  /** What was read of the open project's answers. */
  let kept: Kept | null = null
  let reading: Promise<Kept> | null = null
  /** The questions of this run that have no answer (yet), by what became of them. */
  let open = new Map<string, QuestionEntry>()
  let queue: {
    root: string
    name: string
    question: string
    /** What is nearest to it; null when that search failed. */
    near: Promise<QuestionAnswer | null>
  }[] = []
  let busy: { root: string; name: string; job: AbortController } | null = null
  let writing: Promise<unknown> = Promise.resolve()

  const fileOf = (root: string): string =>
    join(deps.dir, `${createHash('sha256').update(root).digest('hex').slice(0, 24)}.json`)

  const status = (): QuestionsStatus => (!deps.on() ? 'off' : deps.hasModel() ? 'ready' : 'noModel')

  async function load(root: string): Promise<Kept> {
    if (kept?.root === root) return kept
    const text = await readFile(fileOf(root), 'utf8').catch(() => null)
    const fresh: Kept = { reading: READING, root, answers: {} }
    if (text === null) return fresh
    try {
      const read: unknown = JSON.parse(text)
      const { reading } = z.object({ reading: z.number().default(1) }).parse(read)
      return reading < READING ? fresh : keptSchema.parse(read)
    } catch (cause) {
      // They can be found again.
      deps.log('the answers to the questions could not be read', cause)
      return fresh
    }
  }

  /** The answers of the open project; what it asked before is forgotten when another is opened. */
  async function answersOf(root: string): Promise<Kept> {
    if (kept?.root === root) return kept
    const mine = (reading ??= load(root).finally(() => (reading = null)))
    const loaded = await mine
    // Another project was opened meanwhile, or the same was read twice.
    if (loaded.root !== root) return answersOf(root)
    if (kept !== loaded) {
      kept = loaded
      open = new Map()
      void prune(loaded)
    }
    return loaded
  }

  function write(one: Kept): void {
    const store = (): Promise<void> => writeFileAtomic(fileOf(one.root), JSON.stringify(one))
    writing = writing
      .then(store)
      .catch((cause: unknown) => deps.log('the answers to the questions were not kept', cause))
  }

  async function prune(one: Kept): Promise<void> {
    const old = Object.entries(one.answers).filter(([, { seen }]) => now() - seen > KEPT_DAYS * DAY)
    if (old.length === 0) return
    const asked = await deps.stillAsked().catch(() => null)
    if (!asked || deps.root() !== one.root) return
    for (const [name, answer] of old)
      if (asked.has(name)) answer.seen = now()
      else delete one.answers[name]
    write(one)
  }

  function entryOf(one: Kept, name: string): QuestionEntry | null {
    const mine = open.get(name)
    // One that was given up because another project was opened is to be asked again.
    const waits = [...queue, ...(busy ? [busy] : [])].some(
      (other) => other.root === one.root && other.name === name,
    )
    // One that has only passages is read for as soon as there is a model.
    const over = mine?.state === 'waiting' ? !waits : mine?.state === 'near' && status() === 'ready'
    if (mine && !over) return mine
    const known = own(one.answers, name)
    return known ? { question: name, state: 'done', answer: known.answer } : null
  }

  function tell(root: string, entry: QuestionEntry): void {
    if (deps.root() !== root) return
    if (entry.state === 'done') open.delete(entry.question)
    else open.set(entry.question, entry)
    deps.emit(entry)
  }

  /** Shows what is nearest while the question is being read for, or in place of that. */
  async function showNear(
    root: string,
    entry: QuestionEntry,
    question: string,
  ): Promise<QuestionAnswer | null> {
    let near: QuestionAnswer | null = null
    try {
      const found = await deps.nearest(question)
      near = { searched: found.searched, finds: [], near: nearOf(found) }
    } catch (cause) {
      deps.log('the passages nearest to a question were not found', cause)
    }
    // It was answered, asked anew or given up meanwhile.
    if (open.get(entry.question) !== entry) return near
    const now: QuestionEntry = { ...entry, answer: near }
    if (entry.state === 'near') {
      if (!near) now.state = 'failed'
      else if (near.searched === 0) Object.assign(now, { state: 'empty', answer: null })
    } else if (!near?.near.length) return near
    // Also when its project is not the open one any more: nothing else would end it.
    open.set(entry.question, now)
    tell(root, now)
    return near
  }

  async function answer(
    question: string,
    near: Promise<QuestionAnswer | null>,
    signal: AbortSignal,
  ): Promise<QuestionAnswer | null> {
    signal.throwIfAborted()
    const found = await deps.search(await wordingsOf(question, deps.reader, signal))
    if (found.searched === 0) return null
    const finds = await readFor(question, found, deps.reader, signal)
    return { searched: found.searched, finds, near: (await near)?.near ?? [] }
  }

  /** Answers what waits, one after the other. */
  async function work(): Promise<void> {
    if (busy) return
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { root, name, question, near } = next
      // It is asked again when its project is.
      if (deps.root() !== root || status() !== 'ready') continue
      const job = new AbortController()
      // Each prompt that waits listens for the end, and there may be some dozens.
      setMaxListeners(0, job.signal)
      busy = { root, name, job }
      let late = false
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await deps.free()
        timer = setTimeout(() => {
          late = true
          job.abort()
        }, limitMs)
        const found = await answer(question, near, job.signal)
        if (found) {
          const one = await answersOf(root)
          put(one.answers, name, { seen: now(), answer: found })
          write(one)
        }
        tell(root, { question: name, state: found ? 'done' : 'empty', answer: found })
      } catch (cause) {
        // Switched off, or taken back: nobody waits for it.
        if (job.signal.aborted && !late) continue
        if (!late) deps.log('a question could not be answered', cause)
        tell(root, { question: name, state: late ? 'slow' : 'failed', answer: await near })
      } finally {
        clearTimeout(timer)
        busy = null
      }
    }
  }

  function enqueue(root: string, question: string, first = false): QuestionEntry {
    const name = sameQuestion(question)
    const reads = status() === 'ready'
    const entry: QuestionEntry = {
      question: name,
      state: reads ? 'waiting' : 'near',
      answer: null,
    }
    open.set(name, entry)
    const near = showNear(root, entry, question)
    if (!reads) return entry
    if (first) queue.unshift({ root, name, question, near })
    else queue.push({ root, name, question, near })
    void work()
    return entry
  }

  function end(): void {
    queue = []
    open = new Map()
    busy?.job.abort()
    deps.reader.stop()
  }

  return {
    status,
    /** What is known of these questions; one that is asked for the first time is looked for. */
    async look(questions: readonly string[]): Promise<QuestionEntry[]> {
      const root = deps.root()
      if (root === null || status() === 'off') return []
      const one = await answersOf(root)
      let touched = false
      const entries = new Map<string, QuestionEntry>()
      for (const question of questions) {
        const name = sameQuestion(question)
        if (name === '' || entries.has(name)) continue
        entries.set(name, entryOf(one, name) ?? enqueue(root, question))
        const known = own(one.answers, name)
        if (known && now() - known.seen > DAY) {
          known.seen = now()
          touched = true
        }
      }
      if (touched) write(one)
      return [...entries.values()]
    },
    /** Looks for a question once more, before what waits already. */
    async again(question: string): Promise<QuestionEntry[]> {
      const root = deps.root()
      const name = sameQuestion(question)
      if (root === null || name === '' || status() === 'off') return []
      const one = await answersOf(root)
      if (open.get(name)?.state === 'waiting') return [open.get(name)!]
      delete one.answers[name]
      return [enqueue(root, question, true)]
    },
    /** Switched on or off. Switched off, what was found goes: it can be found again. */
    async switched(): Promise<void> {
      if (deps.on()) return
      end()
      kept = null
      await writing
      await rm(deps.dir, { recursive: true, force: true })
    },
    stop: end,
  }
}

export type QuestionsService = ReturnType<typeof createQuestions>
