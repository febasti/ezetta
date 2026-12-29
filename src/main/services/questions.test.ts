import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Reader } from './reader'
import type { FoundWorks } from '@shared/passages'
import type { QuestionEntry } from '@shared/questions'
import { createQuestions, readFor } from './questions'
import type { QuestionsDeps } from './questions'

const work = (n: number, text: string, more: Partial<FoundWorks['works'][number]> = {}) => ({
  item: `WORK000${n}`,
  key: `work${n}`,
  title: `Buch ${n}`,
  names: ['Muster'],
  year: '2001',
  marks: 0,
  places: [
    {
      ...{ file: `FILE000${n}`, count: 3, page: '43', text, from: 0, to: 5 },
      ...{ same: false, marked: null },
    },
  ],
  ...more,
})
const FOUND: FoundWorks = {
  searched: 4,
  works: [
    work(1, 'Die Grabung in York begann 1976 und endete 1981.'),
    work(2, 'Im Wald wächst 1990 fast nichts.'),
  ],
}

/** Answers each of the three prompts as it is told to. */
function reader(says: {
  finds?: { stelle: number; satz: string; antwort: string }[]
  names?: string[]
  judge?: (user: string) => string
}): Reader & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    ask(prompt, signal) {
      signal.throwIfAborted()
      const kind = Object.keys((prompt.schema as { properties: object }).properties)[0]!
      asked.push(kind)
      if (kind === 'funde') return Promise.resolve({ funde: says.finds ?? [] })
      if (kind === 'namen') return Promise.resolve({ namen: says.names ?? [] })
      return Promise.resolve({ thema: 'x', urteil: says.judge?.(prompt.user) ?? 'ja' })
    },
    stop: vi.fn(),
  }
}
const DIG = {
  stelle: 1,
  satz: 'Die Grabung in York begann 1976 und endete 1981.',
  antwort: '1976 bis 1981',
}
const never = (): AbortSignal => new AbortController().signal

describe('reading for an answer', () => {
  const read = (question: string, says: Parameters<typeof reader>[0]) =>
    readFor(question, FOUND, reader(says), never())

  it('shows what stands in a source, with its page', async () => {
    const finds = await read('wann war die Grabung in York', { finds: [DIG], names: ['York'] })
    expect(finds).toMatchObject([
      { answer: '1976 bis 1981', sure: true, key: 'work1', page: '43', file: 'FILE0001', count: 3 },
    ])
  })

  it('leaves out a sentence that is made up, and a number that is not in it', async () => {
    const finds = [
      { ...DIG, satz: 'Die Grabung in York fand 1976 statt.' },
      { ...DIG, antwort: '1976 bis 1982' },
      { ...DIG, antwort: ' – ' },
    ]
    expect(await read('wann', { finds })).toEqual([])
  })

  it('takes the passage the sentence stands in, and the same find once', async () => {
    const finds = [{ ...DIG, stelle: 2 }, DIG, { ...DIG, stelle: 40 }]
    expect(await read('wann', { finds })).toMatchObject([{ item: 'WORK0001' }])
  })

  it('is not sure when the second look is not, or the name is another one', async () => {
    const other = await read('wann', { finds: [DIG], judge: () => 'andere_sache' })
    expect(other).toMatchObject([{ sure: false }])
    const elsewhere = await read('wann war die Grabung in Trier', {
      finds: [DIG],
      names: ['Trier', 'York'],
    })
    expect(elsewhere).toMatchObject([{ sure: false }])
  })

  it('asks nothing more when nothing was found', async () => {
    const one = reader({})
    expect(await readFor('wann', FOUND, one, never())).toEqual([])
    expect(await readFor('wann', { searched: 3, works: [] }, one, never())).toEqual([])
    expect(one.asked).toEqual(['funde'])
  })
})

describe('the questions of a project', () => {
  let dir: string
  beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), 'ezetta-questions-'))))
  afterEach(() => rm(dir, { recursive: true, force: true }))

  function service(changes: Partial<QuestionsDeps> = {}) {
    const told: QuestionEntry[] = []
    const searched: string[] = []
    const state = { root: '/a' as string | null, on: true, now: 1_000_000_000_000 }
    const questions = createQuestions({
      dir: join(dir, 'kept'),
      reader: reader({ finds: [DIG] }),
      on: () => state.on,
      hasModel: () => true,
      root: () => state.root,
      search: (question) => {
        searched.push(question)
        return Promise.resolve(FOUND)
      },
      free: () => Promise.resolve(),
      stillAsked: () => Promise.resolve(new Set<string>()),
      emit: (entry) => void told.push(entry),
      log: () => {},
      now: () => state.now,
      ...changes,
    })
    const settled = (count: number) => vi.waitFor(() => expect(told).toHaveLength(count))
    return { questions, told, searched, state, settled }
  }

  it('are answered one after the other, each once', async () => {
    const { questions, told, searched, settled } = service()
    const first = await questions.look(['Wann war das?', 'wann  war das', 'Wer?'])
    expect(first.map(({ state }) => state)).toEqual(['waiting', 'waiting'])
    await settled(2)
    expect(told.map(({ question }) => question)).toEqual(['wann war das', 'wer'])
    const [again] = await questions.look(['wann war das'])
    expect(again).toMatchObject({ state: 'done', answer: { searched: 4 } })
    expect(searched).toEqual(['Wann war das?', 'Wer?'])
  })

  it('keep their answers for the next start, by project', async () => {
    const one = service()
    await one.questions.look(['wann'])
    await one.settled(1)
    await vi.waitFor(async () => expect(await readdir(join(dir, 'kept'))).toHaveLength(1))
    const next = service()
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'done' }])
    next.state.root = '/b'
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'waiting' }])
    await next.settled(1)
    next.state.root = '/a'
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'done' }])
    expect(next.searched).toHaveLength(1)
  })

  it('are asked again when the project was closed before their turn', async () => {
    let go = (): void => {}
    const { questions, told, state, settled } = service({
      free: () => new Promise((resolve) => (go = () => resolve(null))),
    })
    await questions.look(['eins', 'zwei'])
    state.root = '/b'
    go()
    await new Promise((done) => setTimeout(done, 20))
    expect(told).toEqual([])
    state.root = '/a'
    const entries = await questions.look(['eins', 'zwei'])
    expect(entries.map((entry) => entry.state)).toEqual(['done', 'waiting'])
    await new Promise((done) => setTimeout(done, 20))
    go()
    await settled(1)
    expect(told[0]).toMatchObject({ question: 'zwei', state: 'done' })
  })

  it('are looked for again when the writer says so', async () => {
    const { questions, searched, settled } = service()
    await questions.look(['wann'])
    await settled(1)
    expect(await questions.again('Wann?')).toMatchObject([{ state: 'waiting' }])
    await settled(2)
    expect(searched).toEqual(['wann', 'Wann?'])
  })

  it('say when it took too long, failed, or nothing was read through yet', async () => {
    const hangs: Reader = {
      ask: (_prompt, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('ended'))),
        ),
      stop: () => {},
    }
    const slow = service({ reader: hangs, limitMs: 20 })
    await slow.questions.look(['wann'])
    await slow.settled(1)
    expect(slow.told[0]).toMatchObject({ state: 'slow', answer: null })
    // It is not tried again by itself.
    expect(await slow.questions.look(['wann'])).toMatchObject([{ state: 'slow' }])

    const failed = service({ search: () => Promise.reject(new Error('no')) })
    await failed.questions.look(['wann'])
    await failed.settled(1)
    expect(failed.told[0]).toMatchObject({ state: 'failed' })

    const empty = service({ search: () => Promise.resolve({ searched: 0, works: [] }) })
    await empty.questions.look(['wann'])
    await empty.settled(1)
    expect(empty.told[0]).toMatchObject({ state: 'empty' })
  })

  it('leave nothing behind when they are switched off', async () => {
    const { questions, state, settled } = service()
    await questions.look(['wann'])
    await settled(1)
    state.on = false
    await questions.switched()
    expect(await readdir(dir)).toEqual([])
    expect(questions.status()).toBe('off')
    expect(await questions.look(['wann'])).toEqual([])
  })

  it('are forgotten a month after their question is gone, and only then', async () => {
    const one = service()
    await one.questions.look(['alt', 'noch da'])
    await one.settled(2)
    const later = service({ stillAsked: () => Promise.resolve(new Set(['noch da'])) })
    later.state.now += 31 * 24 * 60 * 60_000
    await vi.waitFor(async () => {
      await later.questions.look([])
      expect(await later.questions.look(['noch da'])).toMatchObject([{ state: 'done' }])
    })
    expect(await later.questions.look(['alt'])).toMatchObject([{ state: 'waiting' }])
    await later.settled(1)
  })
})
