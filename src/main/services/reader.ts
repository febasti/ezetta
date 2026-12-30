import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, posix, win32 } from 'node:path'
import { z } from 'zod'
import type { Prompt } from '@core/questions/prompt'

/**
 * The language model that reads passages for an answer: `llama-server` of llama.cpp as a child
 * process. It is talked to through a socket file in a folder only this user can open, so no port of
 * the computer is opened, and it is told not to use the network. It starts with the first question,
 * gives its memory back while nothing is asked, and ends with the app.
 *
 * On Windows Node cannot talk through such a file. There the program listens at a port that only
 * this computer reaches, and answers only who knows a key that is made anew for each start.
 */

/** The language model on this computer that reads passages for an answer. */
export interface Reader {
  /**
   * Its answer as JSON in the form the prompt asks for. Rejects when the model cannot be run, or
   * `signal` ends the question.
   */
  ask(prompt: Prompt, signal: AbortSignal): Promise<unknown>
  /** Ends the program. The next question starts it anew. */
  stop(): void
}

export interface ReaderInstallation {
  program: string
  model: string
}

/** Where the program is talked to. */
export type ReaderAddress = { socket: string } | { port: number; key: string }

export interface ReaderProcess {
  /** Resolves when it ended, or could not be started. */
  exited: Promise<void>
  kill(): void
}

export interface ReaderDeps {
  find: () => ReaderInstallation | null
  launch?: (installation: ReaderInstallation, address: ReaderAddress) => ReaderProcess
  log: (message: string, cause?: unknown) => void
  /** How long the model may take to be read from the disk. */
  startMs?: number
  /** At a port with a key, in place of a socket file. */
  byPort?: boolean
}

const START_MS = 90_000
const LOOK_MS = 100
/** After so long without a question the program lets go of the model. */
const IDLE_SECONDS = 300
/** So many prompts are read at the same time; more wait for their turn. */
const AT_ONCE = 3
/** Room in each for a dozen passages of about 200 words, the question and the answer. */
const CONTEXT = 14_336

const answerSchema = z.object({
  choices: z.tuple([z.object({ message: z.object({ content: z.string() }) })]).rest(z.unknown()),
})

/** Whether a file has the name of the program: whatever else is chosen is not started. */
export const isReader = (path: string): boolean => /^llama-server(\.exe)?$/i.test(basename(path))

/**
 * Where the program can be: the one the writer named, then where the usual ways of installing it
 * put it, then the folders the system itself looks in. An app that is started with a click does not
 * get to know those of the terminal, so the usual ones are named here.
 */
export function readerPlaces({
  platform,
  env,
  home,
  own,
}: {
  platform: string
  env: Readonly<Record<string, string | undefined>>
  home: string
  own: string | null
}): string[] {
  const windows = platform === 'win32'
  const { join: joined, isAbsolute } = windows ? win32 : posix
  const folders = windows
    ? [joined(env['LOCALAPPDATA'] ?? joined(home, 'AppData', 'Local'), 'Microsoft/WinGet/Links')]
    : [
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/opt/local/bin',
        '/home/linuxbrew/.linuxbrew/bin',
        '/usr/bin',
        joined(home, '.local/bin'),
        joined(home, '.nix-profile/bin'),
      ]
  const path = (env['PATH'] ?? env['Path'] ?? '').split(windows ? ';' : ':').filter(isAbsolute)
  const name = windows ? 'llama-server.exe' : 'llama-server'
  return [...(own ? [own] : []), ...[...folders, ...path].map((folder) => joined(folder, name))]
}

export function launchReader(
  { program, model }: ReaderInstallation,
  address: ReaderAddress,
): ReaderProcess {
  const where =
    'socket' in address
      ? ['--host', address.socket]
      : ['--host', '127.0.0.1', '--port', String(address.port)]
  const options = ['--offline', '--jinja', '--no-ui', '--no-slots', '-np', String(AT_ONCE)]
  const child = spawn(
    program,
    [
      ...['-m', model, ...where, '-c', String(AT_ONCE * CONTEXT)],
      ...options,
      ...['--sleep-idle-seconds', String(IDLE_SECONDS)],
    ],
    // What it says holds nothing that is needed, and could hold what was asked.
    {
      shell: false,
      stdio: 'ignore',
      windowsHide: true,
      // Not among the arguments, which every program on the computer can read.
      ...('key' in address ? { env: { ...process.env, LLAMA_API_KEY: address.key } } : {}),
    },
  )
  return {
    exited: new Promise((resolve) => {
      child.once('exit', () => resolve())
      child.once('error', () => resolve())
    }),
    kill: () => void child.kill(),
  }
}

function send(
  address: ReaderAddress,
  path: string,
  body: string | null,
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const asked = request(
      {
        ...('socket' in address
          ? { socketPath: address.socket }
          : { host: '127.0.0.1', port: address.port }),
        path,
        // The program closes a line that rests, just when the next question may want it.
        agent: false,
        method: body === null ? 'GET' : 'POST',
        headers: {
          host: 'localhost',
          'content-type': 'application/json',
          ...('key' in address ? { authorization: `Bearer ${address.key}` } : {}),
        },
        // Leaving also ends the work on the answer.
        ...(signal ? { signal } : {}),
      },
      (response) => {
        const parts: Buffer[] = []
        response.on('data', (part: Buffer) => parts.push(part))
        response.on('error', reject)
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, text: Buffer.concat(parts).toString() }),
        )
      },
    )
    asked.on('error', reject)
    asked.end(body ?? undefined)
  })
}

/** A port of this computer nothing listens at. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() =>
        address && typeof address === 'object'
          ? resolve(address.port)
          : reject(new Error('there is no free port')),
      )
    })
  })

interface Running {
  address: ReaderAddress
  dir: string
  child: ReaderProcess
  ended: boolean
}

export function createReader({
  find,
  launch = launchReader,
  log,
  startMs = START_MS,
  byPort = process.platform === 'win32',
}: ReaderDeps): Reader {
  let running: Running | null = null
  let starting: Promise<Running> | null = null
  /** Whatever was begun before the program was stopped is not to go on. */
  let turn = 0

  function end(one: Running): void {
    if (running === one) running = null
    if (!one.ended) one.child.kill()
    rmSync(one.dir, { recursive: true, force: true })
  }

  async function start(): Promise<Running> {
    const mine = turn
    const installation = find()
    if (!installation) throw new Error('the model that reads is not on this computer')
    const dir = await mkdtemp(join(tmpdir(), 'ezetta-'))
    // The program takes an address for a file only when it ends like this.
    const address: ReaderAddress = byPort
      ? { port: await freePort(), key: randomBytes(24).toString('hex') }
      : { socket: join(dir, 'r.sock') }
    const one: Running = { address, dir, ended: false, child: launch(installation, address) }
    void one.child.exited.then(() => {
      one.ended = true
      end(one)
    })
    running = one
    const until = Date.now() + startMs
    while (Date.now() < until && !one.ended && turn === mine) {
      const ready = await send(address, '/health', null).catch(() => null)
      if (ready?.status === 200) return one
      await new Promise((done) => setTimeout(done, LOOK_MS))
    }
    end(one)
    throw new Error('the model that reads could not be started')
  }

  return {
    async ask({ system, user, schema, maxTokens }, signal) {
      signal.throwIfAborted()
      const one =
        running && !starting
          ? running
          : await (starting ??= start().finally(() => (starting = null)))
      const body = JSON.stringify({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0,
        max_tokens: maxTokens,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } },
      })
      const answer = await send(one.address, '/v1/chat/completions', body, signal)
      if (answer.status !== 200) {
        log(`the model that reads answered with ${answer.status}`)
        throw new Error('the model that reads did not answer')
      }
      const [{ message }] = answerSchema.parse(JSON.parse(answer.text)).choices
      return JSON.parse(message.content) as unknown
    },
    stop() {
      turn += 1
      if (running) end(running)
    },
  }
}
