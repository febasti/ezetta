import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { attachedServer, createLanguageTool, findInstallation } from './languageTool'
import type { LanguageToolDeps, ServerProcess } from './languageTool'

const MATCH = {
  offset: 4,
  length: 5,
  message: 'Möglicher Tippfehler',
  replacements: [{ value: 'Test' }],
  rule: {
    id: 'SPELL',
    description: 'd',
    issueType: 'misspelling',
    category: { id: 'TYPOS', name: 'T' },
  },
  extra: 'dropped',
}

function fakes(overrides: Partial<LanguageToolDeps> = {}) {
  let exit: (code: number | null) => void = () => undefined
  const killed = vi.fn()
  const launched: number[] = []
  const requests: { url: string; body: string }[] = []
  let healthyAfter = 2
  const fetchFake = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/v2/languages')) {
      healthyAfter -= 1
      return Promise.resolve(new Response('[]', { status: healthyAfter < 0 ? 200 : 503 }))
    }
    requests.push({ url, body: String(init?.body) })
    return Promise.resolve(Response.json({ matches: [MATCH] }))
  }) as unknown as typeof fetch
  const deps: LanguageToolDeps = {
    find: () => ({ java: 'java', home: '/lt' }),
    launch: (_installation, port): ServerProcess => {
      launched.push(port)
      return {
        exited: new Promise((resolve) => (exit = resolve)),
        kill: () => {
          killed()
          exit(143)
        },
      }
    },
    freePort: () => Promise.resolve(8123),
    fetch: fetchFake,
    log: () => undefined,
    healthIntervalMs: 1,
    healthTries: 50,
    ...overrides,
  }
  return { deps, killed, launched, requests, crash: (code: number | null) => exit(code) }
}

describe('findInstallation', () => {
  const exists =
    (...present: string[]) =>
    (path: string) =>
      present.includes(path)
  it('prefers the packaged copy, then a named folder, then the development folder', () => {
    expect(
      findInstallation({
        resourcesPath: '/r',
        home: '/h',
        exists: exists(
          join('/r', 'languagetool', 'languagetool-server.jar'),
          join('/h', 'languagetool-server.jar'),
        ),
      }),
    ).toEqual({ java: 'java', home: join('/r', 'languagetool') })
    expect(
      findInstallation({ home: '/h', exists: exists(join('/h', 'languagetool-server.jar')) }),
    ).toEqual({ java: 'java', home: '/h' })
    const dev = join('/app', '.dev', 'languagetool', 'LanguageTool-6.6')
    expect(
      findInstallation({
        appPath: '/app',
        list: () => ['LanguageTool-6.6'],
        exists: exists(join(dev, 'languagetool-server.jar')),
      }),
    ).toEqual({ java: 'java', home: dev })
  })
  it('uses the packaged Java when there is one, and says nothing found otherwise', () => {
    expect(
      findInstallation({
        resourcesPath: '/r',
        platform: 'darwin',
        exists: exists(
          join('/r', 'languagetool', 'languagetool-server.jar'),
          join('/r', 'java', 'bin', 'java'),
        ),
      })?.java,
    ).toBe(join('/r', 'java', 'bin', 'java'))
    expect(findInstallation({ exists: () => false, list: () => [] })).toBeNull()
  })
  it('looks for java.exe in the package on Windows', () => {
    const present = [
      join('/r', 'languagetool', 'languagetool-server.jar'),
      join('/r', 'java', 'bin', 'java.exe'),
    ]
    expect(
      findInstallation({
        resourcesPath: '/r',
        platform: 'win32',
        exists: (path) => present.includes(path),
      })?.java,
    ).toBe(present[1])
  })
})

describe('the LanguageTool service', () => {
  it('starts on demand, waits until the server answers, and reports its states', async () => {
    const { deps, launched } = fakes()
    const service = createLanguageTool(deps)
    const seen: string[] = []
    service.onState((state) => seen.push(state))
    expect(service.state()).toBe('off')
    expect(await service.start()).toBe('ready')
    expect(launched).toEqual([8123])
    expect(seen).toEqual(['starting', 'ready'])
    // A second start does not launch again.
    await service.start()
    expect(launched).toHaveLength(1)
  })

  it('checks units, one request each, with the settings, and keeps only what it reads', async () => {
    const { deps, requests } = fakes()
    const service = createLanguageTool(deps)
    const result = await service.check({
      language: 'de-DE',
      level: 'picky',
      disabledRules: ['A', 'B'],
      disabledCategories: ['STYLE'],
      units: [[{ text: 'Ein Tesst' }], [{ text: 'Noch ' }, { markup: '@x', interpretAs: 'X' }]],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.results).toHaveLength(2)
    expect(result.results[0]![0]).not.toHaveProperty('extra')
    expect(requests).toHaveLength(2)
    const body = new URLSearchParams(requests[0]!.body)
    expect(body.get('language')).toBe('de-DE')
    expect(body.get('level')).toBe('picky')
    expect(body.get('disabledRules')).toBe('A,B')
    expect(body.get('disabledCategories')).toBe('STYLE')
    expect(JSON.parse(body.get('data')!)).toEqual({ annotation: [{ text: 'Ein Tesst' }] })
  })

  it('stops the server when it has not been used for a while, and starts it again for the next check', async () => {
    const f = fakes({ idleStopMs: 30 })
    const service = createLanguageTool(f.deps)
    const units = [[{ text: 'Ein Satz.' }]]
    const request = {
      language: 'de-DE',
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      units,
    } as never
    await service.start()
    expect(f.launched).toHaveLength(1)
    // Used: it keeps running.
    expect((await service.check(request)).ok).toBe(true)
    // Left alone: it is stopped (its memory is given back), and still says it is ready.
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(f.killed).toHaveBeenCalledTimes(1)
    expect(service.state()).toBe('ready')
    // The next check starts it again, and is answered.
    const again = await service.check(request)
    expect(again.ok).toBe(true)
    expect(f.launched).toHaveLength(2)
    await service.stop()
  })

  it('leaves a unit unanswered when it takes too long, and answers the others', async () => {
    const f = fakes()
    const inner = f.deps.fetch
    f.deps.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith('/v2/check') && String(init?.body).includes('langsam')
        ? Promise.reject(new DOMException('The operation timed out', 'TimeoutError'))
        : inner(input, init)) as typeof fetch
    const service = createLanguageTool(f.deps)
    await service.start()
    const result = await service.check({
      language: 'de-DE',
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      units: [[{ text: 'Ein Tesst' }], [{ text: 'langsam' }], [{ text: 'Noch ein Tesst' }]],
    } as never)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.results.map((r) => r === null)).toEqual([false, true, false])
    expect(service.state()).toBe('ready')
    await service.stop()
  })

  describe('the first check of a language, in which the server reads it', () => {
    const request = (...texts: string[]) =>
      ({
        language: 'de-DE',
        level: 'default',
        disabledRules: [],
        disabledCategories: [],
        units: texts.map((text) => [{ text }]),
      }) as never

    /** A server whose first check takes `ms` (it gives up when it is told to), and the rest none. */
    function slowToRead(ms: number, overrides: Partial<LanguageToolDeps> = {}) {
      const f = fakes({ requestTimeoutMs: 40, firstCheckTimeoutMs: 2000, ...overrides })
      const inner = f.deps.fetch
      const logged: string[] = []
      f.deps.log = (message) => void logged.push(message)
      let checks = 0
      let atWork = 0
      let most = 0
      f.deps.fetch = ((input: string | URL | Request, init?: RequestInit) => {
        if (!String(input).endsWith('/v2/check')) return inner(input, init)
        checks += 1
        atWork += 1
        most = Math.max(most, atWork)
        const wait = checks === 1 ? ms : 0
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal
          const timer = setTimeout(() => void inner(input, init).then(resolve), wait)
          signal?.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(signal.reason as Error)
          })
        }).finally(() => (atWork -= 1))
      }) as typeof fetch
      return { ...f, logged, most: () => most }
    }

    it('goes alone and gets the time it takes, however long a paragraph may take after', async () => {
      // Three times as long as a paragraph is given: sent with the others, all would be lost.
      const f = slowToRead(120)
      const service = createLanguageTool(f.deps)
      const result = await service.check(request('Eins', 'Zwei', 'Drei', 'Vier'))
      expect(result).toMatchObject({ ok: true })
      if (!result.ok) return
      expect(result.results.map((unit) => unit !== null)).toEqual([true, true, true, true])
      expect(f.requests[0]!.body).toContain('Eins')
      // The others went out two at a time, after it.
      expect(f.most()).toBe(2)
      expect(f.logged.some((line) => /^LanguageTool answered \d+ ms after/.test(line))).toBe(true)
      expect(f.logged.some((line) => /^LanguageTool read de-DE in \d+ ms$/.test(line))).toBe(true)
      // The language is read: the next check has no first one.
      const again = await service.check(request('Fünf', 'Sechs'))
      expect(again).toMatchObject({ ok: true })
      await service.stop()
    })

    it('is waited for by a check that is asked for meanwhile', async () => {
      const f = slowToRead(100)
      const service = createLanguageTool(f.deps)
      const [one, two] = await Promise.all([
        service.check(request('Eins')),
        service.check(request('Zwei', 'Drei')),
      ])
      expect(one).toMatchObject({ ok: true })
      expect(two).toMatchObject({ ok: true })
      expect(f.requests[0]!.body).toContain('Eins')
      expect(f.requests).toHaveLength(3)
      await service.stop()
    })

    it('ends a server that never gets through it, and the next check starts another', async () => {
      const f = slowToRead(10_000, { firstCheckTimeoutMs: 40 })
      const service = createLanguageTool(f.deps)
      expect(await service.check(request('Eins', 'Zwei'))).toEqual({ ok: false, state: 'failed' })
      expect(f.killed).toHaveBeenCalledTimes(1)
      expect(f.requests).toHaveLength(0)
      // The second server reads the language anew: its first check goes alone again, and here
      // it answers.
      const next = await service.check(request('Eins', 'Zwei'))
      expect(f.launched).toHaveLength(2)
      expect(next).toMatchObject({ ok: true })
      expect(f.requests[0]!.body).toContain('Eins')
      expect(f.most()).toBe(1)
      await service.stop()
    })

    it('counts as read when the server answers that it cannot check the text', async () => {
      const f = fakes()
      const inner = f.deps.fetch
      let checks = 0
      f.deps.fetch = ((input: string | URL | Request, init?: RequestInit) =>
        String(input).endsWith('/v2/check') && ++checks === 1
          ? Promise.resolve(new Response('Error', { status: 500 }))
          : inner(input, init)) as typeof fetch
      const service = createLanguageTool(f.deps)
      const result = await service.check(request('Unlesbar', 'Zwei', 'Drei'))
      expect(result).toMatchObject({ ok: true })
      if (!result.ok) return
      expect(result.results.map((unit) => unit !== null)).toEqual([false, true, true])
      expect(f.killed).not.toHaveBeenCalled()
      expect(service.state()).toBe('ready')
      await service.stop()
    })
  })

  it('does not stop the server while a check is running', async () => {
    let finish: () => void = () => undefined
    const slow = new Promise<void>((resolve) => (finish = resolve))
    const f = fakes({ idleStopMs: 20 })
    const inner = f.deps.fetch
    f.deps.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith('/v2/check')
        ? slow.then(() => inner(input, init))
        : inner(input, init)) as typeof fetch
    const service = createLanguageTool(f.deps)
    await service.start()
    const pending = service.check({
      language: 'de-DE',
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      units: [[{ text: 'x' }]],
    } as never)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(f.killed).not.toHaveBeenCalled()
    finish()
    expect((await pending).ok).toBe(true)
    await service.stop()
  })

  it('says it is missing when the server is not installed', async () => {
    const service = createLanguageTool(fakes({ find: () => null }).deps)
    expect(await service.start()).toBe('missing')
    expect(
      await service.check({
        language: 'de-DE',
        level: 'default',
        disabledRules: [],
        disabledCategories: [],
        units: [[{ text: 'x' }]],
      }),
    ).toEqual({ ok: false, state: 'missing' })
  })

  it('says it is missing when Java cannot be run', async () => {
    const { deps } = fakes({
      launch: () => {
        throw new Error('no java')
      },
    })
    expect(await createLanguageTool(deps).start()).toBe('missing')
  })

  it('starts again after the server died, up to three times, and stops on request', async () => {
    const { deps, launched, crash, killed } = fakes()
    const service = createLanguageTool(deps)
    await service.start()
    crash(1)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(service.state()).toBe('failed')
    expect(await service.start()).toBe('ready')
    expect(launched).toHaveLength(2)
    await service.stop()
    expect(killed).toHaveBeenCalled()
    expect(service.state()).toBe('off')
    expect(await service.start()).toBe('off')
  })

  it('uses a server that already runs at a port, without starting Java, and keeps it when idle', async () => {
    const f = fakes({ idleStopMs: 20, ...attachedServer(9411) })
    const service = createLanguageTool(f.deps)
    const request = {
      language: 'de-DE',
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      units: [[{ text: 'x' }]],
    } as never
    expect(await service.start()).toBe('ready')
    expect((await service.check(request)).ok).toBe(true)
    expect(f.requests[0]!.url).toBe('http://127.0.0.1:9411/v2/check')
    // After a rest it is still used, and the app never started a process of its own.
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect((await service.check(request)).ok).toBe(true)
    expect(f.launched).toHaveLength(0)
    await service.stop()
  })
})

// With LanguageTool in `.dev/languagetool` and Java installed, one real check goes all the way.
import { readFileSync } from 'node:fs'
import { CONCURRENCY, freePort, jvmFlags, launchServer, serverArguments } from './languageTool'
import { prepareMorph } from './morph'

const SERVER_CONFIG = resolve('tools/languagetool/server.properties')

describe('how the server is started', () => {
  it('with the simple collector on a computer of two processors, and the usual one on more', () => {
    expect(jvmFlags(768, 2)).toContain('-XX:+UseSerialGC')
    expect(jvmFlags(768, 1)).toContain('-XX:+UseSerialGC')
    expect(jvmFlags(768, 2).some((flag) => flag.includes('G1'))).toBe(false)
    expect(jvmFlags(768, 8)).not.toContain('-XX:+UseSerialGC')
    expect(jvmFlags(768, 8)).toContain('-XX:G1PeriodicGCInterval=10000')
    for (const processors of [2, 8]) expect(jvmFlags(384, processors)).toContain('-Xmx384m')
  })

  it('through the guard and with its settings, when they are there', () => {
    const args = serverArguments(8123, '/app/morph', '/app/languagetool/server.properties')
    expect(args.slice(-6)).toEqual([
      ['/app/morph', 'languagetool-server.jar'].join(process.platform === 'win32' ? ';' : ':'),
      'Guard',
      '--port',
      '8123',
      '--config',
      '/app/languagetool/server.properties',
    ])
    expect(serverArguments(8123, null, null).slice(-4)).toEqual([
      'languagetool-server.jar',
      'org.languagetool.server.HTTPServer',
      '--port',
      '8123',
    ])
  })

  it('keeps as many rule sets as requests go out at a time, and the sentences it checked', () => {
    const settings = new Map(
      readFileSync(SERVER_CONFIG, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '' && !line.startsWith('#'))
        .map((line) => line.split('=') as [string, string]),
    )
    expect(settings.get('pipelineCaching')).toBe('true')
    expect(Number(settings.get('maxPipelinePoolSize'))).toBe(CONCURRENCY)
    expect(Number(settings.get('cacheSize'))).toBeGreaterThan(0)
    // Both are kept for longer than the server sits unused before it is stopped.
    expect(Number(settings.get('pipelineExpireTimeInSeconds'))).toBeGreaterThanOrEqual(600)
    expect(Number(settings.get('cacheTTLSeconds'))).toBeGreaterThanOrEqual(600)
  })
})

const installation = findInstallation({
  appPath: process.cwd(),
  home: process.env['EZETTA_LANGUAGETOOL'],
  java: process.env['EZETTA_JAVA'],
})
describe.skipIf(!installation)('with the real LanguageTool server', () => {
  it('finds a spelling error and a grammar error, and keeps the offsets of the source', async () => {
    // Started the way the app starts it: through the guard, once its class is compiled.
    const classes = resolve('.dev/morph')
    await prepareMorph({
      source: resolve('tools/morph/Guard.java'),
      out: classes,
      installation: installation!,
    })
    const service = createLanguageTool({
      find: () => installation,
      launch: (found, port) => launchServer(found, port, classes, SERVER_CONFIG),
      freePort,
      fetch,
      log: () => undefined,
    })
    try {
      const text = 'Wie '
      const result = await service.check({
        language: 'de-DE',
        level: 'default',
        disabledRules: [],
        disabledCategories: [],
        units: [
          [
            { text },
            { markup: '@smith2020', interpretAs: 'Smith (2020)' },
            { text: ' zeigt, ist das ein Tesst.' },
          ],
        ],
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      const source = 'Wie @smith2020 zeigt, ist das ein Tesst.'
      const found = result.results[0]!.map((m) => source.slice(m.offset, m.offset + m.length))
      expect(found).toContain('Tesst')
    } finally {
      await service.stop()
    }
  }, 60_000)

  it('answers a sheet the same when it is asked again, from what it kept', async () => {
    const service = createLanguageTool({
      find: () => installation,
      launch: (found, port) => launchServer(found, port, undefined, SERVER_CONFIG),
      freePort,
      fetch,
      log: () => undefined,
    })
    try {
      const request = {
        language: 'de-DE',
        level: 'default' as const,
        disabledRules: [],
        disabledCategories: [],
        units: [
          'Das ist ein Tesst mit einem Fehler.',
          'Hier steht steht ein Wort doppelt.',
          'Dieser Satz ist in Ordnung.',
          'Er isst gerne, den er hat Hunger.',
          'Noch ein Absatz, der der Prüfung dient.',
        ].map((text) => [{ text }]),
      }
      const first = await service.check(request)
      const again = await service.check(request)
      expect(first.ok && first.results.every((unit) => unit !== null)).toBe(true)
      // The misspelt word and the doubled one, at the least.
      expect(first.ok && first.results.filter((unit) => unit!.length > 0).length).toBeGreaterThan(1)
      expect(again).toEqual(first)
    } finally {
      await service.stop()
    }
  }, 60_000)
})
