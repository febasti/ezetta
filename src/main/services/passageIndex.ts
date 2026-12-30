import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { CUT, cutPassages } from '@core/passages/cut'
import { collectionChoices, emptyFileList, readFileList, wantedFiles } from '@core/passages/files'
import type { CollectionChoice, FileList } from '@core/passages/files'
import { joinParts, toBytes, writeIndexed } from '@core/passages/store'
import { packWords } from '@core/passages/words'
import type { Embedder, PdfTexts, ZoteroApi } from '@core/ports'
import type { ZoteroCopy } from '@core/zotero/copy'
import type { ZoteroFile } from '@core/zotero/model'
import type { PassagesStatus } from '@shared/passages'
import type { ZoteroStatus } from '@shared/zotero'
import { writeFileAtomic } from './rootedFs'

/** Another model, or passages cut in another way: what was made before is no use any more. */
const MADE_BY = `granite-97m-r2/${CUT}`
/** While the computer runs on its battery, it is looked at this often. */
const BATTERY_MS = 30_000
/**
 * So many files are read on the battery too: a work that was just added is found without waiting for
 * a socket. A whole library waits, since it keeps the graphics card busy for a long time.
 */
const FEW = 5
/** How long it will take is said after so many files. */
const MEASURED = 5

/** What the writer chose. */
export interface PassagesChoice {
  on: boolean
  collections: readonly string[]
  paused: boolean
}

export interface PassagesDeps {
  /** A folder of the app's own data. It never lies in a project. */
  dir: string
  api: ZoteroApi
  library: () => { state: ZoteroStatus['state']; copy: ZoteroCopy }
  texts: PdfTexts
  embedder: Embedder
  hasModel: () => boolean
  onBattery: () => boolean
  emit: (status: PassagesStatus) => void
  log: (message: string, cause?: unknown) => void
  now?: () => number
  batteryMs?: number
}

export interface PassagesService {
  status(): PassagesStatus
  collections(): CollectionChoice[]
  /** Takes what the writer chose. Switched off, what was read stays for the next time. */
  choose(choice: PassagesChoice): Promise<void>
  /** Deletes what was read. */
  clear(): Promise<void>
  /**
   * Something may be new: Zotero was opened, or a work was added there. After a failure it is tried
   * again only when the writer asks for that (`anew`).
   */
  look(anew?: boolean): Promise<void>
  /** The writer wants it to go on: after a failure, and on the battery too, until all is read. */
  goOn(): void
  /** The files that can be searched, with a sign that changes when one was read anew. */
  indexed(): { file: ZoteroFile; sign: string }[]
  stop(): void
}

/** What is known of a PDF that was gone through. */
interface Entry {
  version: number
  size: number
  changed: number
  /** Null: a scan without text. */
  passages: number | null
}

interface Index {
  list: FileList
  entries: Map<string, Entry>
}

const emptyIndex = (): Index => ({ list: emptyFileList(), entries: new Map() })

function readIndex(text: string): Index | null {
  try {
    const data = JSON.parse(text) as {
      madeBy: string
      server: string | null
      version: number | null
      files: ZoteroFile[]
      entries: [string, Entry][]
    }
    if (data.madeBy !== MADE_BY) return null
    return {
      list: {
        server: data.server,
        version: data.version,
        files: new Map(data.files.map((file) => [file.key, file])),
      },
      entries: new Map(data.entries),
    }
  } catch {
    return null
  }
}

/**
 * Reads the PDFs of the chosen collections through, one after the other in the background, and
 * keeps their passages with a vector for each: a file for a PDF, written whole. It goes on where it
 * was stopped, and later reads only what is new. Zotero and its files are only read.
 */
export function createPassages(deps: PassagesDeps): PassagesService {
  const now = deps.now ?? Date.now
  const indexFile = join(deps.dir, 'index.json')
  const fileOf = (key: string): string => join(deps.dir, `${key}.passages`)

  let choice: PassagesChoice = { on: false, collections: [], paused: false }
  let state: PassagesStatus['state'] = 'off'
  let index = emptyIndex()
  let loaded = false
  /** The files that could not be read in this run of the app: tried again when it starts anew. */
  const failed = new Set<string>()
  let left: number | null = null
  /** Counts up with every choice, so that what was begun before one knows that it is over. */
  let turn = 0
  let running: Promise<void> | null = null
  /** Something changed while it ran. */
  let again = false
  /** Also on the battery. */
  let anyway = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let told = ''

  const wanted = (): ZoteroFile[] =>
    choice.on ? wantedFiles(index.list, deps.library().copy, choice.collections) : []
  const isDone = (file: ZoteroFile): boolean =>
    failed.has(file.key) || index.entries.get(file.key)?.version === file.version

  function status(): PassagesStatus {
    const files = wanted()
    const { works } = deps.library().copy
    const titles = (fits: (file: ZoteroFile) => boolean): string[] => [
      ...new Set(files.filter(fits).map((file) => works.get(file.work!)?.title ?? file.key)),
    ]
    return {
      state,
      files: { done: files.filter(isDone).length, of: files.length },
      passages: files.reduce((sum, { key }) => sum + (index.entries.get(key)?.passages ?? 0), 0),
      left: state === 'working' ? left : null,
      scans: titles(({ key }) => index.entries.get(key)?.passages === null),
      unread: titles(({ key }) => failed.has(key)),
      collections: [...choice.collections],
    }
  }
  const tell = (): void => {
    const current = status()
    const sign = JSON.stringify(current)
    if (sign === told) return
    told = sign
    deps.emit(current)
  }
  const be = (next: PassagesStatus['state']): void => {
    state = next
    tell()
  }

  const keep = (): Promise<void> =>
    writeFileAtomic(
      indexFile,
      JSON.stringify({
        madeBy: MADE_BY,
        server: index.list.server,
        version: index.list.version,
        files: [...index.list.files.values()],
        entries: [...index.entries],
      }),
    )

  async function load(): Promise<void> {
    if (loaded) return
    await mkdir(deps.dir, { recursive: true })
    const text = await readFile(indexFile, 'utf8').catch(() => null)
    index = (text === null ? null : readIndex(text)) ?? emptyIndex()
    // A file that is not in the list was half done, or of another model.
    const names = await readdir(deps.dir)
    const there = new Set(names)
    for (const [key, entry] of index.entries)
      if (entry.passages !== null && !there.has(`${key}.passages`)) index.entries.delete(key)
    for (const name of names)
      if (name !== 'index.json' && index.entries.get(name.replace(/\.passages$/, '')) === undefined)
        await rm(join(deps.dir, name), { force: true, recursive: true })
    loaded = true
  }

  /**
   * Takes out what is no longer wanted. Only at the start of the app: a collection that is given up
   * by mistake and chosen again need not be read a second time.
   */
  let pruned = false
  async function prune(files: readonly ZoteroFile[]): Promise<void> {
    if (pruned) return
    pruned = true
    const keys = new Set(files.map(({ key }) => key))
    for (const key of [...index.entries.keys()])
      if (!keys.has(key)) {
        index.entries.delete(key)
        await rm(fileOf(key), { force: true })
      }
  }

  /** Reads one PDF into the index. False when Zotero is gone and it has to wait. */
  async function readOne(file: ZoteroFile, over: () => boolean): Promise<boolean> {
    const path = await deps.api.locate(file.key)
    if (over()) return true
    if (path === null) {
      // It is not on this computer, or Zotero was closed.
      if ((await deps.api.get('/items?limit=1&format=keys')).kind !== 'ok') return false
      failed.add(file.key)
      return true
    }
    const found = await stat(path).catch(() => null)
    if (!found) {
      // Zotero knows of it, and it is not there: not brought over yet, or on a drive not plugged in.
      failed.add(file.key)
      return true
    }
    const { size, mtimeMs: changed } = found
    const known = index.entries.get(file.key)
    // Zotero changed something about the file, and not the file.
    if (known && known.size === size && known.changed === changed) {
      index.entries.set(file.key, { ...known, version: file.version })
      await keep()
      return true
    }
    const text = await deps.texts.readAll(path, over)
    if (over()) return true
    if (!text) {
      failed.add(file.key)
      return true
    }
    const passages = cutPassages(text.pages)
    if (passages && passages.length > 0) {
      const vectors = await deps.embedder.embed(passages.map((passage) => passage.text))
      if (over()) return true
      const { survey, labels } = text
      const texts = await promisify(gzip)(writeIndexed({ passages, survey, labels }))
      if (over()) return true
      await writeFileAtomic(
        fileOf(file.key),
        Buffer.from(
          joinParts(texts, packWords(passages.map((passage) => passage.text)), toBytes(vectors)),
        ),
      )
    }
    if (over()) return true
    index.entries.set(file.key, {
      version: file.version,
      size,
      changed,
      passages: passages?.length ?? null,
    })
    await keep()
    return true
  }

  async function run(mine: number): Promise<void> {
    const over = (): boolean => turn !== mine
    if (!deps.hasModel()) return be('noModel')
    await load()
    if (over()) return
    if (choice.collections.length === 0) return be('choose')
    const { state: zotero, copy } = deps.library()
    const isOpen = zotero === 'connected' && copy.version !== null
    if (isOpen && (index.list.version !== copy.version || index.list.server !== copy.server)) {
      be('working')
      const { list, failure } = await readFileList(deps.api, index.list, over)
      if (over()) return
      // The version is the marks' own, so that the two are compared by the same.
      index.list = failure ? list : { ...list, version: copy.version }
      await keep()
      if (failure) return be('waiting')
    }
    const files = wanted()
    if (isOpen) await prune(files)
    const open = files.filter((file) => !isDone(file))
    const began = now()
    left = null
    for (const [i, file] of open.entries()) {
      if (over()) return
      if (choice.paused) return be('paused')
      if (!isOpen) return be('waiting')
      if (open.length > FEW && !anyway && deps.onBattery()) {
        timer = setTimeout(() => void look(), deps.batteryMs ?? BATTERY_MS)
        timer.unref()
        return be('battery')
      }
      if (i >= MEASURED) left = ((now() - began) / i) * (open.length - i)
      be('working')
      if (!(await readOne(file, over))) return over() ? undefined : be('waiting')
    }
    if (over()) return
    anyway = false
    be(isOpen || files.length > 0 ? 'done' : 'waiting')
  }

  function look(anew = false): Promise<void> {
    if (!choice.on || (state === 'failed' && !anew)) return Promise.resolve()
    if (running) {
      again = true
      return running
    }
    clearTimeout(timer)
    again = false
    const mine = turn
    const one = run(mine)
      .catch((cause: unknown) => {
        if (turn !== mine) return
        deps.log('the passages could not be indexed', cause)
        be('failed')
      })
      .finally(() => {
        if (running !== one) return
        running = null
        if (again && turn === mine) void look()
      })
    running = one
    return one
  }

  /** What runs is over; the model is given back. */
  async function halt(): Promise<void> {
    turn += 1
    clearTimeout(timer)
    const before = running
    running = null
    deps.embedder.stop()
    await before
  }

  return {
    status,
    collections: () => collectionChoices(deps.library().copy),
    look,
    goOn() {
      anyway = true
      void look(true)
    },
    indexed: () =>
      wanted().flatMap((file) => {
        const entry = index.entries.get(file.key)
        return entry?.passages ? [{ file, sign: `${entry.size}-${entry.changed}` }] : []
      }),
    async choose(next) {
      if (JSON.stringify(next) === JSON.stringify(choice)) return
      choice = { ...next, collections: [...next.collections] }
      const mine = turn + 1
      await halt()
      if (turn !== mine) return
      if (choice.on) {
        if (state === 'off') state = 'working'
        void look(true)
        // What it is now is said at once, and not only when the next file is done.
        tell()
        return
      }
      anyway = false
      be('off')
    },
    async clear() {
      await halt()
      index = emptyIndex()
      loaded = pruned = anyway = false
      failed.clear()
      tell()
      await rm(deps.dir, { force: true, recursive: true }).catch((cause: unknown) =>
        deps.log('the index of passages could not be deleted', cause),
      )
    },
    stop: () => void halt(),
  }
}
