import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BibEntry } from '@core/bib/bibtex'
import { blocksOf, inOrder, makeExcerpt } from '@core/excerpts/make'
import type { MadeBlocks } from '@core/excerpts/make'
import { excerptSource } from '@core/excerpts/write'
import type { PdfPages, PdfPassages, ZoteroApi } from '@core/ports'
import type { MarkPlace, Passage } from '@core/zotero/around'
import { emptyCopy, readCopy, writeCopy } from '@core/zotero/copy'
import type { ZoteroCopy } from '@core/zotero/copy'
import { countMarks, markedLibrary } from '@core/zotero/library'
import type { LibraryMark, MarkedLibrary, MarkedWork } from '@core/zotero/library'
import { markFinder } from '@core/zotero/used'
import type { Found, MarkFinder } from '@core/zotero/used'
import { isOnRight } from '@core/zotero/pages'
import type { PageCorrection } from '@core/zotero/pages'
import { surveyFiles, syncLibrary } from '@core/zotero/sync'
import type { PictureUse } from '@core/zotero/picture'
import type { ZoteroStatus } from '@shared/zotero'
import { IpcFailure } from '@shared/ipc'
import type { PdfCutter } from './pdfCutter'
import { renameRetrying, writeFileAtomic } from './rootedFs'
import { createZoteroPictures } from './zoteroPictures'
import { createCitedPages } from './zoteroCited'
import type { CitedAnswer, PageAsked } from './zoteroCited'
import type { ShownPage } from './zoteroPictures'

/** Zotero is asked this often whether something changed: one small question. */
const LOOK_MS = 15_000
/** While many files are looked through, what was found is written down after this many. */
const KEEP_EVERY = 40

export interface ZoteroDeps {
  /** The app's data folder. The copy belongs to the app and never lies in a project. */
  dataDir: string
  api: ZoteroApi
  pdf: PdfPages & PdfPassages
  cut: PdfCutter
  /** Makes the file of a picture smaller, for the excerpts. */
  compress: (png: Uint8Array) => Uint8Array
  emit: (status: ZoteroStatus) => void
  log: (message: string, cause?: unknown) => void
  now?: () => number
  lookMs?: number | undefined
}

export interface ZoteroService {
  status(): ZoteroStatus
  /** What the app has of the library: read only, and another one after each change. */
  copy(): ZoteroCopy
  /** Begins to read, or stops; switched off, the copy of the library is deleted. */
  switch(on: boolean): Promise<void>
  /** Asks Zotero now, and not only when it is time again. */
  look(): Promise<void>
  /** What the writer said of the printed pages of a file. */
  corrections(file: string): readonly PageCorrection[]
  library(entries: readonly BibEntry[]): MarkedLibrary
  /**
   * Which marks are used in each of these sheets, and where. `wording`: what the writer put right
   * of the marks' words, by their keys.
   */
  used(
    entries: readonly BibEntry[],
    sheets: readonly { path: string; content: string }[],
    wording?: ReadonlyMap<string, string>,
  ): Promise<{ path: string; found: Found }[]>
  /** A picture among the marks, as a PNG (for an excerpt compressed); null when it cannot be made now. */
  picture(key: string, use: PictureUse): Promise<Uint8Array | null>
  /**
   * The text of an excerpt of a work: its marks with what stands around them in the PDFs, or
   * nothing but its head for a work without marks. Where there are marks Zotero has to be open:
   * only it says where the PDFs are, and an excerpt without them would have to be made again.
   */
  excerpt(
    entries: readonly BibEntry[],
    work: string,
    language: string,
    save: SavePicture,
  ): Promise<{ text: string; left: number; empty: boolean }>
  /** The passages of some marks of a work, to be put into its excerpt. Zotero has to be open. */
  passages(
    entries: readonly BibEntry[],
    work: string,
    keys: readonly string[],
    language: string,
    save: SavePicture,
  ): Promise<MadeBlocks>
  /**
   * The page some marks are on, or one `step` pages further, as it is printed; null when it cannot
   * be shown now.
   */
  page(keys: readonly string[], step: number): Promise<ShownPage | null>
  /** Whether there is a PDF of a work to be looked at; `off` while the library is not used. */
  hasPdf(entries: readonly BibEntry[], work: string): Promise<'yes' | 'no' | 'away' | 'off'>
  /** The page a citation names, or another one of the same file. */
  citedPage(entries: readonly BibEntry[], asked: PageAsked): Promise<CitedAnswer>
  /** What the writer says is printed on a page of a file (see `pages.ts`); null takes it back. */
  setPage(
    file: string,
    page: { count: number; printed: number } | null,
    /** The mark it is said at: a scan can have two pages on one. */
    mark?: string,
  ): Promise<void>
  stop(): void
}

/** Makes a file of the project of a picture, and says where it is; null when it could not. */
export type SavePicture = (mark: LibraryMark, bytes: Uint8Array) => Promise<string | null>

/** Reads the corrections back; what is none is left out. */
function correctionsOf(data: unknown): Map<string, PageCorrection[]> {
  const out = new Map<string, PageCorrection[]>()
  const files = (data as { files?: unknown } | null)?.files
  if (typeof files !== 'object' || files === null) throw new Error('no table of files')
  for (const [file, list] of Object.entries(files)) {
    if (!Array.isArray(list)) continue
    const said = (list as (Partial<PageCorrection> | null)[]).flatMap((one) =>
      Number.isInteger(one?.page) && Number.isInteger(one?.offset)
        ? [
            {
              page: one!.page!,
              offset: one!.offset!,
              ...(one!.right === true ? { right: true } : {}),
            },
          ]
        : [],
    )
    if (said.length > 0) out.set(file, said)
  }
  return out
}

/**
 * The writer's Zotero library, as far as it holds marks: read in the background while this is
 * switched on, and kept as a copy in the app's data folder. Zotero itself is never changed.
 */
export function createZotero(deps: ZoteroDeps): ZoteroService {
  const now = deps.now ?? Date.now
  const copyFile = join(deps.dataDir, 'zotero', 'library.json')
  // Apart from the copy, which can be made again: this is the writer's own word.
  const pagesFile = join(deps.dataDir, 'zotero', 'pages.json')
  const pictures = createZoteroPictures({
    dir: join(deps.dataDir, 'zotero', 'pictures'),
    copy: () => copy,
    api: deps.api,
    pdf: deps.pdf,
    cut: deps.cut,
    compress: deps.compress,
    log: deps.log,
  })
  const cited = createCitedPages({
    copy: () => copy,
    library: (entries) => libraryFor(entries).library,
    corrections: (file) => corrections.get(file) ?? [],
    api: deps.api,
    pdf: deps.pdf,
    pictures,
  })

  let copy: ZoteroCopy = emptyCopy()
  let corrections = new Map<string, PageCorrection[]>()
  let state: ZoteroStatus['state'] = 'off'
  let reading: ZoteroStatus['reading'] = null
  let pages: ZoteroStatus['pages'] = null
  /** Counts up with every switch, so that what was begun before one knows that it is over. */
  let turn = 0
  let running: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The files that could not be read in this run of the app. */
  const failed = new Set<string>()
  let told = ''
  /** Counts up whenever the marks or their pages are others. */
  let revision = 0
  /** The library as it was last made, and what was found in each sheet with it. */
  let made: {
    revision: number
    entries: readonly BibEntry[]
    library: MarkedLibrary
    /** Made when it is asked for, for one wording of the marks (`wording` says which). */
    finder: MarkFinder | null
    wording: string
  } | null = null
  let sheetsSeen = new Map<string, { content: string; found: Found }>()

  const status = (): ZoteroStatus => ({
    state,
    ...countMarks(copy),
    readAt: copy.readAt,
    reading,
    pages,
    revision,
  })
  /** Tells the page when something it shows is another. That Zotero was asked again is nothing new. */
  const tell = (): void => {
    const current = status()
    const sign = JSON.stringify({ ...current, readAt: null })
    if (sign === told) return
    told = sign
    deps.emit(current)
  }

  const keep = async (): Promise<void> => {
    try {
      await writeFileAtomic(copyFile, writeCopy(copy))
    } catch (cause) {
      deps.log('the copy of the Zotero library could not be written', cause)
    }
  }

  /** Making the library takes a moment, and it is asked for more often than it changes. */
  function libraryFor(entries: readonly BibEntry[]): NonNullable<typeof made> {
    if (made?.revision !== revision || made.entries !== entries) {
      const library = markedLibrary(copy, entries, corrections)
      made = { revision, entries, library, finder: null, wording: '' }
      sheetsSeen = new Map()
    }
    return made
  }

  async function load(): Promise<void> {
    const mine = turn
    const text = await readFile(copyFile, 'utf8').catch(() => null)
    if (turn !== mine) return
    copy = (text === null ? null : readCopy(text)) ?? emptyCopy()
    revision += 1
    const said = await readFile(pagesFile, 'utf8').catch(() => null)
    if (said === null) return
    try {
      corrections = correctionsOf(JSON.parse(said))
    } catch (cause) {
      // The writer's word is not written over: it may still be got out of the file by hand.
      deps.log('the page numbers given for Zotero could not be read and were set aside', cause)
      await renameRetrying(
        pagesFile,
        join(deps.dataDir, 'zotero', `pages-damaged-${now()}.json`),
      ).catch((failure: unknown) => deps.log('they could not be set aside either', failure))
    }
  }

  async function read(mine: number): Promise<void> {
    const over = (): boolean => turn !== mine
    const result = await syncLibrary(deps.api, copy, {
      now,
      stopped: over,
      onProgress: (done, of) => {
        if (over()) return
        // A few new marks are no reason to say that the library is being read.
        if (copy.version !== null) return
        state = 'reading'
        reading = { done, of }
        tell()
      },
    })
    if (over()) return
    reading = null
    state = result.state === 'done' ? 'connected' : result.state
    if (result.state !== 'outdated') {
      copy = result.copy
      if (result.state === 'failed')
        deps.log(`Zotero answered ${result.status ?? 'for another library'}`)
      if (result.changed) {
        revision += 1
        await keep()
        await pictures.prune()
      }
      if (over()) return
    }
    tell()
    if (state !== 'connected') {
      // Zotero may have been closed while it was asked where the files are: they are looked for
      // again when it is back.
      failed.clear()
      return
    }

    let kept = 0
    await surveyFiles(copy, deps, {
      failed,
      stopped: over,
      onFile: (done, of) => {
        if (over()) return
        pages = done === of ? null : { done, of }
        revision += 1
        kept += 1
        if (kept % KEEP_EVERY === 0) void keep()
        tell()
      },
    })
    if (over() || kept === 0) return
    await keep()
  }

  function look(): Promise<void> {
    if (state === 'off') return Promise.resolve()
    if (running) return running
    clearTimeout(timer)
    const mine = turn
    const run = read(mine)
      .catch((cause: unknown) => {
        deps.log('the Zotero library could not be read', cause)
        if (turn === mine) {
          state = 'failed'
          reading = pages = null
          tell()
        }
      })
      .finally(() => {
        if (running !== run) return
        running = null
        if (turn !== mine) return
        timer = setTimeout(() => void look(), deps.lookMs ?? LOOK_MS)
        timer.unref()
      })
    running = run
    return run
  }

  /** The work's marks as they are now, with their pages looked up; only while Zotero answers. */
  async function workNow(entries: readonly BibEntry[], key: string): Promise<MarkedWork> {
    const answer = state === 'off' ? null : await deps.api.get('/items?limit=1&format=keys')
    if (answer?.kind !== 'ok') throw new IpcFailure('zotero_closed', answer?.kind ?? state)
    const workOf = () => libraryFor(entries).library.works.find((one) => one.key === key)
    // The numbers printed in its files are still being looked up: without them no page is sure.
    if (running && workOf()?.files.some((file) => !copy.surveys.has(file.key))) await running
    const found = workOf()
    if (!found) throw new IpcFailure('not_found', 'The work is not in Zotero')
    return found
  }

  /** What stands around these marks in their PDFs. */
  async function textAround(marks: readonly LibraryMark[]): Promise<Passage[]> {
    const asked = new Map<string, MarkPlace[]>()
    for (const { key, file, text: words, picture } of marks) {
      const mark = copy.marks.get(key)
      if (picture || words === '' || !mark || mark.page === null) continue
      if (copy.files.get(file)?.kind !== 'pdf') continue
      const { page, text, runsOn, ends } = mark
      asked.set(file, [
        ...(asked.get(file) ?? []),
        { key, page, text, runsOn, start: ends?.[0] ?? null },
      ])
    }
    const passages: Passage[] = []
    for (const [file, places] of asked) {
      const path = await deps.api.locate(file)
      const read = path === null ? null : await deps.pdf.around(path, places)
      // A file that is not on this computer, or that cannot be read: its marks stand alone.
      if (read) passages.push(...read)
      else deps.log(`the PDF ${file} could not be read for an excerpt`)
    }
    return passages
  }

  /** The pictures among these marks as files of the project, by their keys. */
  async function picturesFor(
    marks: readonly LibraryMark[],
    save: SavePicture,
  ): Promise<Map<string, string>> {
    const files = new Map<string, string>()
    await Promise.all(
      marks
        .filter((mark) => mark.picture)
        .map(async (mark) => {
          const bytes = await pictures.get(mark.key, 'excerpt')
          const path = bytes && (await save(mark, bytes))
          if (path) files.set(mark.key, path)
        }),
    )
    return files
  }

  function halt(): void {
    turn += 1
    running = null
    clearTimeout(timer)
    reading = pages = null
    failed.clear()
  }

  return {
    status,
    copy: () => copy,
    look,
    async switch(on) {
      if (on === (state !== 'off')) return
      const before = running
      halt()
      if (on) {
        state = 'reading'
        const mine = turn
        await load()
        if (turn !== mine) return
        tell()
        void look()
        return
      }
      state = 'off'
      copy = emptyCopy()
      revision += 1
      tell()
      // What was running may still be writing the copy down.
      await before
      await rm(copyFile, { force: true }).catch((cause: unknown) =>
        deps.log('the copy of the Zotero library could not be deleted', cause),
      )
      cited.clear()
      await pictures.clear()
    },
    corrections: (file) => corrections.get(file) ?? [],
    library: (entries) => libraryFor(entries).library,
    async used(entries, sheets, wording = new Map()) {
      const known = libraryFor(entries)
      const sign = JSON.stringify([...wording])
      if (!known.finder || known.wording !== sign) {
        known.finder = markFinder(known.library.works, wording)
        known.wording = sign
        sheetsSeen = new Map()
      }
      const { finder } = known
      const seen = new Map<string, { content: string; found: Found }>()
      for (const { path, content } of sheets) {
        const known = sheetsSeen.get(path)
        // A long text takes a second in all: the app goes on between two sheets.
        if (known?.content !== content) await new Promise((next) => setImmediate(next))
        seen.set(
          path,
          known?.content === content ? known : { content, found: finder.find(content) },
        )
      }
      // Another library meanwhile: what was found is not of it.
      if (made?.finder === finder) sheetsSeen = seen
      return [...seen].map(([path, { found }]) => ({ path, found }))
    },
    picture: (key, use) => (state === 'off' ? Promise.resolve(null) : pictures.get(key, use)),
    async excerpt(entries, work, language, save) {
      const known = libraryFor(entries).library.works.find((one) => one.key === work)
      if (!known || inOrder(known).length === 0)
        return { text: excerptSource(work, []), left: 0, empty: true }
      const found = await workNow(entries, work)
      const marks = inOrder(found)
      const around = await textAround(marks)
      return {
        ...makeExcerpt(found, around, await picturesFor(marks, save), language),
        empty: false,
      }
    },
    async passages(entries, work, keys, language, save) {
      const found = await workNow(entries, work)
      const marks = inOrder(found).filter((mark) => keys.includes(mark.key))
      const around = await textAround(marks)
      return blocksOf(found, marks, around, await picturesFor(marks, save), language)
    },
    page: (keys, step) => (state === 'off' ? Promise.resolve(null) : pictures.page(keys, step)),
    hasPdf: (entries, work) =>
      state === 'off' ? Promise.resolve('off' as const) : cited.has(entries, work),
    citedPage: (entries, asked) =>
      state === 'off' ? Promise.resolve({ state: 'away' }) : cited.page(entries, asked),
    async setPage(file, page, key) {
      const said = (corrections.get(file) ?? []).filter(
        (one) => page !== null && one.page !== page.count - 1,
      )
      if (page !== null) {
        const mark = key === undefined ? undefined : copy.marks.get(key)
        const right = mark !== undefined && isOnRight(mark, copy.surveys.get(file)?.survey ?? null)
        said.push({
          page: page.count - 1,
          offset: page.printed - page.count,
          ...(right ? { right } : {}),
        })
      }
      if (said.length > 0) corrections.set(file, said)
      else corrections.delete(file)
      revision += 1
      tell()
      await writeFileAtomic(
        pagesFile,
        JSON.stringify({ files: Object.fromEntries(corrections) }, null, 2),
      )
    },
    stop: halt,
  }
}
