import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { own, put } from '@core/own'
import type { Reader } from './reader'
import { sameQuestion } from '@core/questions/ask'
import { nameStands, namesIn, numbersStand, passageOf } from '@core/questions/check'
import { findPrompt, judgePrompt, namesPrompt } from '@core/questions/prompt'
import type { FoundWorks } from '@shared/passages'
import { questionAnswerSchema } from '@shared/questions'
import type {
  QuestionAnswer,
  QuestionEntry,
  QuestionFind,
  QuestionsStatus,
} from '@shared/questions'
import { writeFileAtomic } from './rootedFs'

/**
 * The questions in the text, answered one after the other while the writer writes on: the passages
 * that fit are searched for, the model reads them, and reads each find once more by itself. The
 * answers are kept in the app's own data, by project and question, and never in the project.
 */

export interface QuestionsDeps {
  /** The folder the answers are kept in, a file for each project. */
  dir: string
  reader: Reader
  on: () => boolean
  hasModel: () => boolean
  /** The folder of the open project. */
  root: () => string | null
  search: (question: string) => Promise<FoundWorks>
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

const LIMIT_MS = 120_000
const DAY = 24 * 60 * 60_000
/** An answer whose question was not seen for so long goes, if no sheet has it any more. */
const KEPT_DAYS = 30

const firstSchema = z.object({
  funde: z.array(z.object({ stelle: z.number(), satz: z.string(), antwort: z.string() })),
})
const judgedSchema = z.object({ urteil: z.string() })
const namesSchema = z.object({ namen: z.array(z.string()) })

const keptSchema = z.object({
  root: z.string(),
  answers: z.record(z.string(), z.object({ seen: z.number(), answer: questionAnswerSchema })),
})
type Kept = z.infer<typeof keptSchema>

/** Looks for the answers to a question in what the search found. */
export async function readFor(
  question: string,
  found: FoundWorks,
  reader: Reader,
  signal: AbortSignal,
): Promise<QuestionFind[]> {
  const passages = found.works.flatMap(({ places, ...work }) =>
    places.map((place) => ({ ...work, ...place })),
  )
  if (passages.length === 0) return []
  const { funde } = firstSchema.parse(await reader.ask(findPrompt(question, passages), signal))
  const finds: (QuestionFind & { at: number })[] = []
  for (const { stelle, satz, antwort } of funde) {
    const answer = antwort.trim()
    const sentence = satz.trim()
    const at = passageOf(sentence, stelle - 1, passages)
    // What the source does not say, word for word, is not shown at all.
    if (!/[\p{L}\p{N}]/u.test(answer) || at < 0 || !numbersStand(answer, sentence)) continue
    if (finds.some((one) => one.at === at && one.answer === answer)) continue
    const { item, key, title, names, year, file, count, page } = passages[at]!
    const work = { item, key, title, names, year, file, count, page }
    finds.push({ at, answer, sentence, sure: false, ...work })
  }
  if (finds.length === 0) return []
  const read = namesSchema.parse(await reader.ask(namesPrompt(question), signal))
  const names = namesIn(question, read.namen)
  const out: QuestionFind[] = []
  for (const { at, ...find } of finds) {
    const passage = passages[at]!
    const { urteil } = judgedSchema.parse(
      await reader.ask(judgePrompt(question, find, passage), signal),
    )
    out.push({ ...find, sure: urteil === 'ja' && nameStands(names, passage) })
  }
  return out
}

export function createQuestions({ limitMs = LIMIT_MS, now = Date.now, ...deps }: QuestionsDeps) {
  /** What was read of the open project's answers. */
  let kept: Kept | null = null
  let reading: Promise<Kept> | null = null
  /** The questions of this run that have no answer (yet), by what became of them. */
  let open = new Map<string, QuestionEntry>()
  let queue: { root: string; name: string; question: string }[] = []
  let busy: { root: string; name: string; job: AbortController } | null = null
  let writing: Promise<unknown> = Promise.resolve()

  const fileOf = (root: string): string =>
    join(deps.dir, `${createHash('sha256').update(root).digest('hex').slice(0, 24)}.json`)

  const status = (): QuestionsStatus => (!deps.on() ? 'off' : deps.hasModel() ? 'ready' : 'noModel')

  async function load(root: string): Promise<Kept> {
    if (kept?.root === root) return kept
    const text = await readFile(fileOf(root), 'utf8').catch(() => null)
    const fresh: Kept = { root, answers: {} }
    if (text === null) return fresh
    try {
      return keptSchema.parse(JSON.parse(text))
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
    if (mine && (mine.state !== 'waiting' || waits)) return mine
    const known = own(one.answers, name)
    return known ? { question: name, state: 'done', answer: known.answer } : null
  }

  function tell(root: string, entry: QuestionEntry): void {
    if (deps.root() !== root) return
    if (entry.state === 'done') open.delete(entry.question)
    else open.set(entry.question, entry)
    deps.emit(entry)
  }

  async function answer(question: string, signal: AbortSignal): Promise<QuestionAnswer | null> {
    signal.throwIfAborted()
    const found = await deps.search(question)
    if (found.searched === 0) return null
    return { searched: found.searched, finds: await readFor(question, found, deps.reader, signal) }
  }

  /** Answers what waits, one after the other. */
  async function work(): Promise<void> {
    if (busy) return
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { root, name, question } = next
      // It is asked again when its project is.
      if (deps.root() !== root || status() !== 'ready') continue
      const job = new AbortController()
      busy = { root, name, job }
      let late = false
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await deps.free()
        timer = setTimeout(() => {
          late = true
          job.abort()
        }, limitMs)
        const found = await answer(question, job.signal)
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
        tell(root, { question: name, state: late ? 'slow' : 'failed', answer: null })
      } finally {
        clearTimeout(timer)
        busy = null
      }
    }
  }

  function enqueue(root: string, question: string, first = false): QuestionEntry {
    const name = sameQuestion(question)
    const entry: QuestionEntry = { question: name, state: 'waiting', answer: null }
    open.set(name, entry)
    if (first) queue.unshift({ root, name, question })
    else queue.push({ root, name, question })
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
      if (root === null || status() !== 'ready') return []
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
      if (root === null || name === '' || status() !== 'ready') return []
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
