import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parseTypst } from '@core/typst/parser'
import { proofUnits } from '@core/proof/extract'
import { createProofProgram, findInstallation, launchProgram } from './proofProgram'
import type { CheckRequest, Installation, ProgramProcess } from './proofProgram'

type Question = { id: number } & Record<string, unknown>

const match = (offset: number, length: number) => ({
  offset,
  length,
  message: 'Fehler',
  shortMessage: '',
  replacements: [{ value: 'Test' }],
  rule: {
    id: 'R',
    description: 'd',
    issueType: 'misspelling',
    category: { id: 'TYPOS', name: 'Tippfehler' },
  },
})

/** A program that answers each question with what `answer` returns, or not at all for undefined. */
function fakeProgram(answer: (question: Question) => unknown, runs = true) {
  let exit: (code: number | null) => void = () => undefined
  const listeners: ((line: string) => void)[] = []
  const problems: ((line: string) => void)[] = []
  const sent: Question[] = []
  const child: ProgramProcess = {
    send: (line) => {
      const question = JSON.parse(line) as Question
      sent.push(question)
      const reply = answer(question)
      if (reply !== undefined)
        queueMicrotask(() => listeners.forEach((listen) => listen(JSON.stringify(reply))))
    },
    onLine: (listener) => void listeners.push(listener),
    onProblem: (listener) => void problems.push(listener),
    started: Promise.resolve(runs),
    exited: new Promise((done) => (exit = done)),
    kill: vi.fn(() => exit(null)),
  }
  return {
    child,
    sent,
    end: (code: number) => exit(code),
    complain: (line: string) => problems.forEach((listen) => listen(line)),
  }
}

const installation: Installation = { program: '/p/ezetta-proof', data: '/p/data' }
const request = (...texts: string[]): CheckRequest => ({
  language: 'de-DE',
  level: 'default',
  disabledRules: ['A'],
  disabledCategories: ['B'],
  units: texts.map((text) => [{ text }]),
})
/** The text of the one unit of a check. */
const textOf = (question: Question) =>
  (question['check'] as { units: { text: string }[][] }).units[0]![0]!.text

function service(
  launch: () => ProgramProcess,
  options: { timeoutMs?: number; readingTimeoutMs?: number } = {},
) {
  const log = vi.fn()
  return {
    log,
    program: createProofProgram({ find: () => installation, launch, log, ...options }),
  }
}

describe('findInstallation', () => {
  const files = (...folders: string[]) => {
    const there = new Set(
      folders.flatMap((folder) =>
        // written out: a language that is offered and has no data must be noticed
        ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl'].flatMap((code) => [
          join(folder, `${code}.tokenizer.bin`),
          join(folder, `${code}.rules.bin`),
        ]),
      ),
    )
    return (path: string) => there.has(path) || path.includes('ezetta-proof')
  }

  it('is the packaged program with its data in the app', () => {
    const packaged = { resourcesPath: '/res', appPath: '/app', platform: 'darwin' as const }
    expect(findInstallation({ ...packaged, exists: files(join('/res', 'proof', 'data')) })).toEqual(
      { program: join('/res', 'proof', 'ezetta-proof'), data: join('/res', 'proof', 'data') },
    )
    expect(
      findInstallation({
        ...packaged,
        platform: 'win32',
        exists: files(join('/res', 'proof', 'data')),
      })?.program,
    ).toBe(join('/res', 'proof', 'ezetta-proof.exe'))
  })

  it('is what was built and fetched in a checkout, unless another is named', () => {
    const checkout = { appPath: '/app', platform: 'linux' as const }
    expect(findInstallation({ ...checkout, exists: files(join('/app', '.dev', 'proof')) })).toEqual(
      {
        program: join('/app', 'native', 'proof', 'target', 'release', 'ezetta-proof'),
        data: join('/app', '.dev', 'proof'),
      },
    )
    const named = { program: '/mine/ezetta-proof', data: '/mine/data' }
    expect(findInstallation({ ...checkout, ...named, exists: files('/mine/data') })).toEqual(named)
  })

  it('is nothing when the program or a file of the data is missing', () => {
    expect(findInstallation({ appPath: '/app', exists: () => false })).toBeNull()
    expect(
      findInstallation({ appPath: '/app', exists: (path) => !path.endsWith('en.rules.bin') }),
    ).toBeNull()
  })
})

describe('the checker', () => {
  it('starts with the first check, and reports its states', async () => {
    const fake = fakeProgram(({ id }) => ({ id, result: [[]] }))
    const launch = vi.fn(() => fake.child)
    const { program } = service(launch)
    const seen: string[] = []
    program.onState((state) => seen.push(state))
    expect(program.state()).toBe('off')
    expect(launch).not.toHaveBeenCalled()
    await Promise.all([program.check(request('a')), program.start(), program.start()])
    expect(launch).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['starting', 'ready'])
    program.stop()
    expect(fake.child.kill).toHaveBeenCalled()
    expect(seen).toEqual(['starting', 'ready', 'off'])
    expect(await program.start()).toBe('off')
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('asks for each unit with the settings, and answers in the order of the units', async () => {
    const fake = fakeProgram((question) => ({
      id: question.id,
      result: [textOf(question) === 'zwei' ? [{ ...match(1, 2), more: true }] : []],
    }))
    const { program } = service(() => fake.child)
    expect(await program.check(request('eins', 'zwei', 'drei'))).toEqual({
      ok: true,
      results: [[], [match(1, 2)], []],
    })
    expect(fake.sent[0]).toEqual({
      id: 1,
      check: {
        language: 'de-DE',
        level: 'default',
        disabledRules: ['A'],
        disabledCategories: ['B'],
        units: [[{ text: 'eins' }]],
      },
    })
  })

  it('leaves a unit unanswered that it cannot check, and answers the others', async () => {
    const answers: Record<string, unknown> = {
      refused: { error: 'no language' },
      failed: { result: [null] },
      odd: { result: 'what?' },
      good: { result: [[match(0, 1)]] },
    }
    const fake = fakeProgram((question) => ({
      id: question.id,
      ...(answers[textOf(question)] as object),
    }))
    const { program, log } = service(() => fake.child)
    expect(await program.check(request('refused', 'failed', 'odd', 'good'))).toEqual({
      ok: true,
      results: [null, null, null, [match(0, 1)]],
    })
    expect(log).toHaveBeenCalledWith(expect.any(String), 'no language')
    expect(program.state()).toBe('ready')
  })

  it('takes an answer without an id for the oldest question', async () => {
    const fake = fakeProgram(() => ({ id: null, error: 'not a request' }))
    const { program } = service(() => fake.child)
    expect(await program.check(request('a'))).toEqual({ ok: true, results: [null] })
  })

  it('sends no half characters, which are no text to the program', async () => {
    const fake = fakeProgram(({ id }) => ({ id, result: [[]] }))
    const { program } = service(() => fake.child)
    await program.check(request('a\uD83D b \uD83D\uDE00'))
    expect(textOf(fake.sent[0]!)).toBe('a\uFFFD b \uD83D\uDE00')
  })

  it('starts the program again when it ends over a unit, and goes on with the next', async () => {
    const programs: ReturnType<typeof fakeProgram>[] = []
    const launch = vi.fn(() => {
      const fake = fakeProgram((question) => {
        if (textOf(question) !== 'schlimm') return { id: question.id, result: [[match(0, 1)]] }
        queueMicrotask(() => fake.end(1))
        return undefined
      })
      programs.push(fake)
      return fake.child
    })
    const { program } = service(launch)
    expect(await program.check(request('a', 'schlimm', 'b'))).toEqual({
      ok: true,
      results: [[match(0, 1)], null, [match(0, 1)]],
    })
    expect(launch).toHaveBeenCalledTimes(2)
    expect(program.state()).toBe('ready')
  })

  it('ends a program that does not answer in time', async () => {
    const silent = fakeProgram(() => undefined)
    const good = fakeProgram(({ id }) => ({ id, result: [[]] }))
    const launch = vi.fn().mockReturnValueOnce(silent.child).mockReturnValue(good.child)
    const { program } = service(launch, { readingTimeoutMs: 10 })
    expect(await program.check(request('a', 'b'))).toEqual({ ok: true, results: [null, []] })
    expect(silent.child.kill).toHaveBeenCalled()
  })

  it('gives the program longer for the first question in a language, whose data it reads', async () => {
    const slow = fakeProgram(({ id }) => {
      const answer = { id, result: [[]] }
      if (id === 1) return answer
      // It hangs over the second question, in the language it has read.
      return id === 2 ? undefined : answer
    })
    const good = fakeProgram(({ id }) => ({ id, result: [[]] }))
    const launch = vi.fn().mockReturnValueOnce(slow.child).mockReturnValue(good.child)
    const { program } = service(launch, { timeoutMs: 10, readingTimeoutMs: 60_000 })
    expect(await program.check(request('a', 'b', 'c'))).toEqual({
      ok: true,
      results: [[], null, []],
    })
    expect(slow.child.kill).toHaveBeenCalled()
  })

  it('gives up on a program that never answers anything', async () => {
    const launch = vi.fn(() => {
      const fake = fakeProgram(() => {
        queueMicrotask(() => fake.end(1))
        return undefined
      })
      return fake.child
    })
    const { program } = service(launch)
    expect(await program.check(request('a', 'b', 'c', 'd', 'e'))).toEqual({
      ok: false,
      state: 'failed',
    })
    expect(await program.check(request('a'))).toEqual({ ok: false, state: 'failed' })
    expect(launch).toHaveBeenCalledTimes(3)
  })

  it('says it is missing when it is not there or cannot be started', async () => {
    const log = vi.fn()
    const absent = createProofProgram({ find: () => null, launch: vi.fn(), log })
    expect(await absent.check(request('a'))).toEqual({ ok: false, state: 'missing' })
    const { program } = service(() => fakeProgram(() => undefined, false).child)
    expect(await program.check(request('a'))).toEqual({ ok: false, state: 'missing' })
  })

  it('writes to the log what goes wrong in the program', async () => {
    const fake = fakeProgram(({ id }) => ({ id, result: [[]] }))
    const { program, log } = service(() => fake.child)
    await program.start()
    fake.complain('the rule X has failed')
    expect(log).toHaveBeenCalledWith('the checker: the rule X has failed')
  })
})

describe('the forms of words', () => {
  it('come from the same process', async () => {
    const readings = [{ lemma: 'Ergebnis', tag: 'SUB:NOM:PLU:NEU' }]
    const forms = [{ word: 'Resultat', byTag: { NNS: [{ form: 'Resultate', gender: 'NEU' }] } }]
    const fake = fakeProgram((question) => ({
      id: question.id,
      result: 'analyze' in question ? readings : 'inflect' in question ? forms : [[]],
    }))
    const launch = vi.fn(() => fake.child)
    const { program } = service(launch)
    await program.check(request('a'))
    expect(await program.analyze('de-DE', 'Die Ergebnisse', 4, 14)).toEqual(readings)
    expect(await program.inflect('de-DE', ['NNS'], ['Resultat'])).toEqual(forms)
    expect(launch).toHaveBeenCalledTimes(1)
    expect(fake.sent.slice(1)).toEqual([
      { id: 2, analyze: { language: 'de-DE', text: 'Die Ergebnisse', from: 4, to: 14 } },
      { id: 3, inflect: { language: 'de-DE', tags: ['NNS'], words: ['Resultat'] } },
    ])
  })

  it('are null without the program, for a refusal, and for an answer in another form', async () => {
    const absent = createProofProgram({ find: () => null, launch: vi.fn(), log: vi.fn() })
    expect(await absent.analyze('de-DE', 'x', 0, 1)).toBeNull()
    const refusing = service(() => fakeProgram(({ id }) => ({ id, error: 'no' })).child)
    expect(await refusing.program.inflect('de-DE', ['x'], ['y'])).toBeNull()
    const odd = service(() => fakeProgram(({ id }) => ({ id, result: [{ lemma: 1 }] })).child)
    expect(await odd.program.analyze('de-DE', 'x', 0, 1)).toBeNull()
  })
})

const real = findInstallation({
  appPath: process.cwd(),
  program: process.env['EZETTA_PROOF'],
  data: process.env['EZETTA_PROOF_DATA'],
})
describe.skipIf(!real)('with the real program', () => {
  const start = () =>
    createProofProgram({ find: () => real, launch: launchProgram, log: () => undefined })
  const stand = { citation: () => 'Smith 2020', reference: () => 'Abbildung 1' }

  /** What is marked in a sheet, as it stands in the source, by unit. */
  async function marked(program: ReturnType<typeof start>, language: string, doc: string) {
    const units = proofUnits(parseTypst(doc), doc, stand)
    const answer = await program.check({
      language,
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      units: units.map((unit) => unit.annotation),
    })
    if (!answer.ok) throw new Error(answer.state)
    return answer.results.map((matches, i) => {
      const source = units[i]!.annotation.map((p) => ('text' in p ? p.text : p.markup)).join('')
      return matches!.map((m) => source.slice(m.offset, m.offset + m.length))
    })
  }

  it('checks a sheet with markup, in German and English, and finds the same again', async () => {
    const program = start()
    try {
      const german =
        '= Der Anfang\n\nWie @smith2020[S. 3] zeigt, ist _das_ ein Tesst. 😀 Er gehen nach Hause.\n\nIn "alten Quellen" steht steht es doppelt.\n'
      const first = await marked(program, 'de-DE', german)
      expect(first[0]).toEqual([])
      expect(first[1]).toContain('Tesst')
      expect(first[1]!.length).toBe(2)
      expect(first[2]).toEqual(['steht steht'])
      expect(await marked(program, 'de-DE', german)).toEqual(first)
      const english = 'This is a tset with *bold* words. He go home, and that’s all.\n'
      expect((await marked(program, 'en-GB', english))[0]).toEqual(
        expect.arrayContaining(['tset', 'go']),
      )
      expect((await marked(program, 'en-US', 'The colour is fine.\n'))[0]).toEqual(['colour'])
      expect((await marked(program, 'en-GB', 'The colour is fine.\n'))[0]).toEqual([])
    } finally {
      program.stop()
    }
  })

  it('finds the base form of an inflected word and inflects another like it', async () => {
    const program = start()
    try {
      const readings = await program.analyze('de-DE', 'Die Ergebnisse zeigten es.', 4, 14)
      expect(readings?.map((reading) => reading.lemma)).toContain('Ergebnis')
      const tag = readings!.find((reading) => reading.tag.startsWith('SUB:NOM:PLU'))!.tag
      const forms = await program.inflect('de-DE', [tag], ['Resultat'])
      expect(forms![0]!.byTag[tag]![0]!.form).toBe('Resultate')
    } finally {
      program.stop()
    }
  })

  it('ends when its input is closed, as when the app is gone', async () => {
    const child = spawn(real!.program, [real!.data], { stdio: ['pipe', 'ignore', 'ignore'] })
    const ended = new Promise((done) => child.once('exit', done))
    child.stdin.end()
    expect(await ended).toBe(0)
  })

  it('says that a program that is no program cannot be started', async () => {
    const child = launchProgram({ program: resolve('no-such-program'), data: '.' })
    expect(await child.started).toBe(false)
  })
})
