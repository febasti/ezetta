import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { z } from 'zod'
import type { AnnotationPart } from '@core/proof/extract'
import { LANGUAGE_VARIANTS } from '@core/proof/issues'
import type { CheckerMatch } from '@core/proof/issues'
import type { Inflected, MorphPort, Reading } from '@core/thesaurus/lookup'
import { checkerMatchSchema } from '@shared/proof'
import type { ProofState } from '@shared/proof'
import { executable } from './executable'

/**
 * `ezetta-proof` (`native/proof`): a program of the app's own that checks spelling and grammar with
 * LanguageTool's rules, and says what a word is in its sentence and how others are inflected like
 * it, for the synonyms. One process answers both, a line of JSON for each line of JSON, in the
 * order they were asked. It starts with the first question, holds some fifty megabytes, and ends
 * when its input is closed, so also with an app that crashed. Nothing is sent over the network.
 */

export interface CheckRequest {
  language: string
  level: 'default' | 'picky'
  disabledRules: readonly string[]
  disabledCategories: readonly string[]
  units: readonly (readonly AnnotationPart[])[]
}

/** One answer per unit; null for a unit that could not be checked (the others stand). */
export type CheckResult =
  { ok: true; results: (CheckerMatch[] | null)[] } | { ok: false; state: ProofState }

/** Spelling and grammar, as the IPC handlers use it. */
export interface ProofService {
  state(): ProofState
  /** Starts the program if it is not running. Resolves with the state once it is known. */
  start(): Promise<ProofState>
  check(request: CheckRequest): Promise<CheckResult>
  onState(listener: (state: ProofState) => void): void
}

export interface ProofProgram extends ProofService, MorphPort {
  stop(): void
}

/** The program, and the folder with the data of the languages. */
export interface Installation {
  program: string
  data: string
}

/** The data of every language the app offers, two files each. */
const DATA_FILES = [...new Set(LANGUAGE_VARIANTS.map((code) => code.split('-')[0]!))].flatMap(
  (code) => [`${code}.tokenizer.bin`, `${code}.rules.bin`],
)

/**
 * Where the program and its data are: in the app's resources, or in a checkout what
 * `npm run build:proof` and `npm run fetch:dev-data` put there. A path named for development goes
 * before these. Null if something is missing.
 */
export function findInstallation(options: {
  resourcesPath?: string
  appPath?: string
  program?: string
  data?: string
  exists?: (path: string) => boolean
  platform?: NodeJS.Platform
}): Installation | null {
  const exists = options.exists ?? existsSync
  const name = executable('ezetta-proof', options.platform)
  const { resourcesPath, appPath } = options
  const program =
    options.program ??
    (resourcesPath
      ? join(resourcesPath, 'proof', name)
      : join(appPath ?? '', 'native', 'proof', 'target', 'release', name))
  const data =
    options.data ??
    (resourcesPath ? join(resourcesPath, 'proof', 'data') : join(appPath ?? '', '.dev', 'proof'))
  const complete = [program, ...DATA_FILES.map((file) => join(data, file))].every(exists)
  return complete ? { program, data } : null
}

export interface ProgramProcess {
  send(line: string): void
  /** Called with each line of the program's answers. */
  onLine(listener: (line: string) => void): void
  /** Called with each line of what went wrong in it; it never holds the text. */
  onProblem(listener: (line: string) => void): void
  /** Resolves when it runs: false if it could not be started. */
  started: Promise<boolean>
  /** Resolves when the process ends. */
  exited: Promise<number | null>
  kill(): void
}

export interface ProofProgramDeps {
  find: () => Installation | null
  launch: (installation: Installation) => ProgramProcess
  log: (message: string, cause?: unknown) => void
  /** How long one question may take before the program is taken to hang. */
  timeoutMs?: number
  /** The same for one in another language than the last answer, whose data are read first. */
  readingTimeoutMs?: number
}

const TIMEOUT_MS = 20_000
/** Dutch is packed, since it is large: it takes 3 s to read, and many times that on an old computer. */
const READING_TIMEOUT_MS = 90_000
/** How often in a row the program may end without having answered anything before it is left alone. */
const MAX_FAILURES = 3
/** How often the program may be lost in one check before the rest of the check is given up. */
const MAX_LOST = 3

const answerSchema = z.object({
  id: z.number().nullable(),
  result: z.unknown().optional(),
  error: z.string().optional(),
})
/** One unit is asked for at a time. */
const checkSchema = z.tuple([z.array(checkerMatchSchema).nullable()])
const readingsSchema = z.array(z.object({ lemma: z.string(), tag: z.string() }))
const inflectedSchema = z.array(
  z.object({
    word: z.string(),
    byTag: z.record(
      z.string(),
      z.array(z.object({ form: z.string(), gender: z.string().optional() })),
    ),
  }),
)

/** What became of a question: its answer, the program's refusal, or that the program was lost over it. */
type Outcome =
  { kind: 'answer'; result: unknown } | { kind: 'refused'; reason: string } | { kind: 'lost' }

interface Running {
  child: ProgramProcess
  /** The questions without an answer yet, the oldest first. */
  waiting: Map<number, (outcome: Outcome) => void>
  /** The language of the last answer. */
  language?: string
}

/** What the program can be asked, each about a text in a language. */
type Question = Record<string, { language: string } & Record<string, unknown>>

/** A half of a character on its own is no text the program can read; the places stay the same. */
const readable = (_key: string, value: unknown): unknown =>
  typeof value === 'string' ? value.replace(/\p{Surrogate}/gu, '\uFFFD') : value

export function createProofProgram(deps: ProofProgramDeps): ProofProgram {
  let state: ProofState = 'off'
  let running: Running | null = null
  let starting: Promise<Running | null> | null = null
  let failures = 0
  let stopped = false
  let nextId = 1
  const listeners = new Set<(state: ProofState) => void>()

  const setState = (next: ProofState): void => {
    if (state === next) return
    state = next
    for (const listener of listeners) listener(next)
  }

  /** The process is gone, or not to be asked again: whoever waits for it is told. */
  function lose(lost: Running): void {
    if (running === lost) {
      running = null
      if (!stopped) setState('failed')
    }
    lost.child.kill()
    for (const settle of lost.waiting.values()) settle({ kind: 'lost' })
    lost.waiting.clear()
  }

  function receive(from: Running, line: string): void {
    let answer: z.infer<typeof answerSchema>
    try {
      answer = answerSchema.parse(JSON.parse(line))
    } catch {
      return
    }
    failures = 0
    // Without an id it is about a line the program could not read: the oldest one, as it answers
    // in order.
    const id = answer.id ?? from.waiting.keys().next().value
    const settle = id === undefined ? undefined : from.waiting.get(id)
    if (id === undefined || !settle) return
    from.waiting.delete(id)
    settle(
      answer.error !== undefined
        ? { kind: 'refused', reason: answer.error }
        : { kind: 'answer', result: answer.result },
    )
  }

  async function boot(): Promise<Running | null> {
    const installation = deps.find()
    if (!installation) {
      setState('missing')
      return null
    }
    setState('starting')
    const child = deps.launch(installation)
    const started: Running = { child, waiting: new Map() }
    child.onLine((line) => receive(started, line))
    child.onProblem((line) => deps.log(`the checker: ${line}`))
    if (!(await child.started)) {
      deps.log('the checker could not be started')
      setState('missing')
      return null
    }
    if (stopped) {
      child.kill()
      return null
    }
    running = started
    void child.exited.then((code) => {
      if (running !== started) return
      failures += 1
      deps.log(`the checker ended (code ${String(code)})`)
      lose(started)
    })
    setState('ready')
    return started
  }

  function run(): Promise<Running | null> {
    if (running) return Promise.resolve(running)
    if (stopped || failures >= MAX_FAILURES) return Promise.resolve(null)
    starting ??= boot().finally(() => {
      starting = null
    })
    return starting
  }

  async function ask(question: Question): Promise<Outcome> {
    const asked = await run()
    if (!asked) return { kind: 'lost' }
    const id = nextId++
    const language = Object.values(question)[0]?.language
    const limit =
      language === asked.language
        ? (deps.timeoutMs ?? TIMEOUT_MS)
        : (deps.readingTimeoutMs ?? READING_TIMEOUT_MS)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        failures += 1
        deps.log('the checker did not answer in time')
        lose(asked)
      }, limit)
      asked.waiting.set(id, (outcome) => {
        clearTimeout(timer)
        if (outcome.kind === 'answer') asked.language = language
        resolve(outcome)
      })
      asked.child.send(JSON.stringify({ id, ...question }, readable))
    })
  }

  /** The answer in the shape it is meant to have, or null. */
  async function askFor<T>(question: Question, schema: z.ZodType<T>): Promise<T | null> {
    const outcome = await ask(question)
    if (outcome.kind !== 'answer') return null
    const answer = schema.safeParse(outcome.result)
    return answer.success ? answer.data : null
  }

  return {
    state: () => state,
    async start() {
      await run()
      return state
    },
    onState: (listener) => void listeners.add(listener),
    async check({ units, ...settings }) {
      if (!(await run())) return { ok: false, state }
      const results: (CheckerMatch[] | null)[] = []
      let lost = 0
      // One after the other: the program reads one line at a time anyway, a question for the
      // synonyms gets its turn in between, and a unit it is lost over is known.
      for (const unit of units) {
        const outcome = await ask({ check: { ...settings, units: [unit] } })
        if (outcome.kind === 'lost') {
          lost += 1
          if (lost >= MAX_LOST || !(await run())) return { ok: false, state }
          results.push(null)
          continue
        }
        const answer = checkSchema.safeParse(outcome.kind === 'answer' ? outcome.result : undefined)
        // One unit that cannot be checked must not take the others with it.
        if (!answer.success)
          deps.log(
            'the checker could not check a unit',
            outcome.kind === 'refused' ? outcome.reason : 'an answer in another form',
          )
        results.push(answer.success ? answer.data[0] : null)
      }
      return { ok: true, results }
    },
    analyze: (language, text, from, to): Promise<Reading[] | null> =>
      askFor({ analyze: { language, text, from, to } }, readingsSchema),
    inflect: (language, tags, words): Promise<Inflected[] | null> =>
      askFor({ inflect: { language, tags, words } }, inflectedSchema),
    stop() {
      stopped = true
      if (running) lose(running)
      setState('off')
    },
  }
}

/** Calls the listener with each line. Not Node's `readline`, which ends a line at U+2028 too. */
function readLines(stream: Readable, listener: (line: string) => void): void {
  let rest = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()!
    for (const line of lines) listener(line)
  })
}

/** Starts the program: no shell, the folder with the data as its only argument. */
export function launchProgram({ program, data }: Installation): ProgramProcess {
  const child = spawn(program, [data], {
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  })
  // A process that is gone is told by its end, not by the pipe to it.
  child.stdin.on('error', () => undefined)
  return {
    send: (line) => void child.stdin.write(`${line}\n`),
    onLine: (listener) => readLines(child.stdout, listener),
    onProblem: (listener) => readLines(child.stderr, listener),
    started: new Promise((resolve) => {
      child.once('spawn', () => resolve(true))
      child.once('error', () => resolve(false))
    }),
    exited: new Promise((resolve) => child.once('exit', (code) => resolve(code))),
    kill: () => void child.kill(),
  }
}
