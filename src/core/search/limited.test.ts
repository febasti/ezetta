import { describe, expect, it } from 'vitest'
import { SLOW, SUPERSEDED } from './job'
import { limitedRunner } from './limited'
import type { Clock, JobWorker } from './limited'

/** A clock the test moves, and workers that answer when the test says so. */
function setup() {
  let now = 0
  let timers: { at: number; run: () => void }[] = []
  const clock: Clock = {
    after(ms, run) {
      const timer = { at: now + ms, run }
      timers.push(timer)
      return () => {
        timers = timers.filter((t) => t !== timer)
      }
    },
  }
  const pass = (ms: number): void => {
    now += ms
    const due = timers.filter((t) => t.at <= now)
    timers = timers.filter((t) => t.at > now)
    for (const timer of due) timer.run()
  }
  const workers: {
    jobs: string[]
    stopped: boolean
    answer: (text: string) => void
    fail: (cause: unknown) => void
  }[] = []
  let broken = false
  const runner = limitedRunner<string, string>(
    (onAnswer, onFail): JobWorker<string> => {
      if (broken) throw new Error('no worker')
      const worker = { jobs: [] as string[], stopped: false, answer: onAnswer, fail: onFail }
      workers.push(worker)
      return {
        post: (job) => void worker.jobs.push(job),
        stop: () => void (worker.stopped = true),
      }
    },
    clock,
    { limitMs: 100, startMs: 50, idleMs: 1000 },
  )
  return { runner, workers, pass, breakSpawn: () => void (broken = true) }
}

describe('limitedRunner', () => {
  it('does one piece at a time, in the order asked, with one worker', async () => {
    const { runner, workers } = setup()
    const first = runner.run('a')
    const second = runner.run('b')
    expect(workers).toHaveLength(1)
    expect(workers[0]!.jobs).toEqual(['a'])
    workers[0]!.answer('A')
    expect(await first).toBe('A')
    expect(workers[0]!.jobs).toEqual(['a', 'b'])
    workers[0]!.answer('B')
    expect(await second).toBe('B')
  })

  it('ends a piece at its limit, stops the worker, and goes on with a new one', async () => {
    const { runner, workers, pass } = setup()
    const runaway = runner.run('a')
    const next = runner.run('b')
    // A new worker has its time to start on top of the limit.
    pass(149)
    expect(workers[0]!.stopped).toBe(false)
    pass(1)
    expect(await runaway).toBe(SLOW)
    expect(workers[0]!.stopped).toBe(true)
    expect(workers).toHaveLength(2)
    expect(workers[1]!.jobs).toEqual(['b'])
    workers[1]!.answer('B')
    expect(await next).toBe('B')
  })

  it('gives a worker that is running only the limit itself', async () => {
    const { runner, workers, pass } = setup()
    const first = runner.run('a')
    workers[0]!.answer('A')
    await first
    const second = runner.run('b')
    pass(100)
    expect(await second).toBe(SLOW)
  })

  it('starts the limit of a piece when it begins, not when it was asked', async () => {
    const { runner, workers, pass } = setup()
    const first = runner.run('a')
    const second = runner.run('b')
    pass(140)
    workers[0]!.answer('A')
    await first
    pass(99)
    workers[0]!.answer('B')
    expect(await second).toBe('B')
  })

  it('gives up a waiting piece for a newer one of the same key', async () => {
    const { runner, workers } = setup()
    const running = runner.run('a')
    const old = runner.run('b', 'find')
    const other = runner.run('x', 'list')
    const newest = runner.run('c', 'find')
    expect(await old).toBe(SUPERSEDED)
    workers[0]!.answer('A')
    expect(await running).toBe('A')
    workers[0]!.answer('X')
    expect(await other).toBe('X')
    workers[0]!.answer('C')
    expect(await newest).toBe('C')
    expect(workers[0]!.jobs).toEqual(['a', 'x', 'c'])
  })

  it('stops a piece that is being done for a newer one of the same key', async () => {
    const { runner, workers } = setup()
    const runaway = runner.run('a', 'find')
    const other = runner.run('x', 'list')
    const newest = runner.run('b', 'find')
    expect(await runaway).toBe(SUPERSEDED)
    expect(workers[0]!.stopped).toBe(true)
    // A new worker goes on with what waits, in its order.
    expect(workers[1]!.jobs).toEqual(['x'])
    workers[1]!.answer('X')
    expect(await other).toBe('X')
    workers[1]!.answer('B')
    expect(await newest).toBe('B')
  })

  it('stops a worker that had nothing to do for a while, and starts one when asked again', async () => {
    const { runner, workers, pass } = setup()
    const first = runner.run('a')
    workers[0]!.answer('A')
    await first
    pass(999)
    expect(workers[0]!.stopped).toBe(false)
    pass(1)
    expect(workers[0]!.stopped).toBe(true)
    const second = runner.run('b')
    expect(workers).toHaveLength(2)
    workers[1]!.answer('B')
    expect(await second).toBe('B')
  })

  it('fails a piece whose worker failed, and goes on with a new worker', async () => {
    const { runner, workers } = setup()
    const first = runner.run('a')
    const second = runner.run('b')
    workers[0]!.fail(new Error('gone'))
    await expect(first).rejects.toThrow('gone')
    expect(workers[0]!.stopped).toBe(true)
    workers[1]!.answer('B')
    expect(await second).toBe('B')
  })

  it('fails a piece for which no worker could be started', async () => {
    const { runner, breakSpawn } = setup()
    breakSpawn()
    await expect(runner.run('a')).rejects.toThrow('no worker')
  })

  it('gives up everything when it is stopped', async () => {
    const { runner, workers, pass } = setup()
    const running = runner.run('a')
    const waiting = runner.run('b')
    runner.stop()
    expect(await running).toBe(SUPERSEDED)
    expect(await waiting).toBe(SUPERSEDED)
    expect(workers[0]!.stopped).toBe(true)
    pass(10_000)
    expect(workers).toHaveLength(1)
  })
})
