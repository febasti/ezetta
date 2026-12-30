import type { BibEntry } from '@core/bib/bibtex'
import type { PdfPages, ZoteroApi } from '@core/ports'
import type { ZoteroCopy } from '@core/zotero/copy'
import { citedPage, findPage } from '@core/zotero/leaf'
import type { MarkedLibrary } from '@core/zotero/library'
import type { ZoteroMark } from '@core/zotero/model'
import { REACH } from '@core/zotero/numbers'
import type { PageSurvey } from '@core/zotero/numbers'
import { offsetsOfMarks, pagesOfMarks, printedOn, readRange } from '@core/zotero/pages'
import type { PageCorrection, PrintedPages } from '@core/zotero/pages'
import { readFile, readItems } from '@core/zotero/read'
import { markFinder } from '@core/zotero/used'
import type { ShownPage, ZoteroPictures } from './zoteroPictures'

/** A page of a work, asked for by what a citation says of it, or by its place in a file. */
export type PageAsked =
  | {
      work: string
      /** What the citation's brackets hold. */
      place: string | null
      /** The text up to the citation and with it: the mark that is quoted there is told from the others. */
      near: string
    }
  | { work: string; file: string; index: number }

export type CitedAnswer =
  /** Zotero has no PDF of the work, or not the work. */
  | { state: 'none' }
  /** Zotero is closed, or the PDF is not on this computer or cannot be read. */
  | { state: 'away' }
  | {
      state: 'page'
      file: string
      shown: ShownPage
      /** What the writer noted at marks on it, and how far down the page. */
      notes: { key: string; text: string; y: number }[]
      /** The marks whose words are quoted at the citation. */
      quoted: string[]
      /** What is printed on it, as far as it is known. */
      printed: PrintedPages | null
      /**
       * Whether it is the page that was asked for: that one; the work's first page, since no page was
       * named; `unknown` when nobody knows which page bears the number; `outside` when none does.
       */
      found: 'place' | 'start' | 'unknown' | 'outside'
    }

/** So many PDFs of a work are looked through for a page: the text first, then what else is there. */
const FILES = 3
/** So many files are kept in mind while the writer goes from citation to citation. */
const KEPT = 40

/**
 * The page a citation names, from the PDF the writer's Zotero has of the work, also where nothing is
 * marked in it. What such files hold is asked for when it is needed, by GET, and not kept on disk.
 */
export function createCitedPages(deps: {
  copy: () => ZoteroCopy
  library: (entries: readonly BibEntry[]) => MarkedLibrary
  corrections: (file: string) => readonly PageCorrection[]
  api: ZoteroApi
  pdf: PdfPages
  pictures: ZoteroPictures
}) {
  interface Pdf {
    key: string
    version: number
  }
  const pdfsOf = new Map<string, { version: number | null; files: Pdf[] }>()
  const surveys = new Map<string, { version: number; survey: PageSurvey }>()
  const keep = <T>(all: Map<string, T>, key: string, value: T): void => {
    all.delete(key)
    all.set(key, value)
    for (const old of all.keys()) {
      if (all.size <= KEPT) break
      all.delete(old)
    }
  }

  /** The PDFs of a work, the one with the most marks first; null while Zotero does not say. */
  async function filesOf(entries: readonly BibEntry[], key: string): Promise<Pdf[] | null> {
    const work = deps.library(entries).works.find((one) => one.key === key)
    if (!work) return []
    const { version } = deps.copy()
    let files = pdfsOf.get(work.item)
    if (!files || files.version !== version) {
      const answer = await deps.api.get(`/items/${work.item}/children`)
      if (answer.kind !== 'ok') return null
      const pdfs = readItems(answer.body)
        .map(readFile)
        .filter((file) => file?.kind === 'pdf')
      files = { version, files: pdfs.map((file) => ({ key: file!.key, version: file!.version })) }
      keep(pdfsOf, work.item, files)
    }
    const order = work.files.map((file) => file.key)
    const placeOf = ({ key: file }: Pdf): number =>
      order.includes(file) ? order.indexOf(file) : order.length
    return [...files.files].sort((a, b) => placeOf(a) - placeOf(b))
  }

  /** What is known of the pages of a file, and the way to know more of them; null when it is not here. */
  async function openFile({ key: file, version }: Pdf, item: string) {
    const path = await deps.api.locate(file)
    if (path === null) return null
    const copy = deps.copy()
    const known = [copy.surveys.get(file), surveys.get(file)].flatMap((one) =>
      one?.version === version ? [one.survey] : [],
    )
    let survey: PageSurvey = {
      total: known[0]?.total ?? 0,
      numbers: new Map(known.flatMap((one) => [...one.numbers])),
      wide: new Map(known.flatMap((one) => [...one.wide])),
    }
    const readPages = async (pages: readonly number[]): Promise<boolean> => {
      const read = await deps.pdf.read(path, { pages, places: [] })
      if (!read) return false
      survey = {
        total: read.survey.total,
        numbers: new Map([...survey.numbers, ...read.survey.numbers]),
        wide: new Map([...survey.wide, ...read.survey.wide]),
      }
      keep(surveys, file, { version, survey })
      return true
    }
    if (survey.total === 0 && !(await readPages([0]))) return null
    const marks = [...copy.marks.values()].filter((mark) => mark.file === file)
    const range = readRange(copy.works.get(item)?.pages ?? null)
    const question = () => ({ marks, survey, range, corrections: deps.corrections(file) })
    return {
      file,
      marks,
      range,
      total: survey.total,
      question,
      printed: (page: number) => printedOn(question())(page),
      /** Reads what is printed around a page, where that was not read yet. */
      async around(page: number): Promise<void> {
        const pages = Array.from({ length: 2 * REACH + 1 }, (_, i) => page - REACH + i)
        const open = pages.filter((at) => at >= 0 && at < survey.total && !survey.numbers.has(at))
        if (open.length > 0) await readPages(open)
      },
    }
  }
  type OpenFile = NonNullable<Awaited<ReturnType<typeof openFile>>>

  /** Where a printed page may be in a file: as far as marks, the writer and the work's own pages say. */
  function guessesOf({ marks, range, question, file }: OpenFile, number: number): number[] {
    const offsets = [
      ...deps.corrections(file),
      ...offsetsOfMarks(marks, pagesOfMarks(question())),
    ].map(({ page, offset }) => ({ guess: number - offset - 1, away: page }))
    // The nearer to where something is known, the better the guess.
    offsets.sort((a, b) => Math.abs(a.guess - a.away) - Math.abs(b.guess - b.away))
    return [
      ...offsets.slice(0, 3).map(({ guess }) => guess),
      ...(range ? [number - range.from] : []),
      number - 1,
    ]
  }

  async function show(
    pdf: OpenFile,
    index: number,
    found: Extract<CitedAnswer, { state: 'page' }>['found'],
    quoted: string[],
  ): Promise<CitedAnswer> {
    const [opened] = await Promise.all([deps.pictures.pageAt(pdf.file, index), pdf.around(index)])
    if (!opened) return { state: 'away' }
    const { shown, notes } = opened
    return {
      state: 'page',
      file: pdf.file,
      shown,
      notes,
      quoted: quoted.filter((key) => shown.marks.some((mark) => mark.key === key)),
      printed: pdf.printed(index),
      found,
    }
  }

  return {
    /** Whether Zotero has a PDF of a work. */
    async has(entries: readonly BibEntry[], work: string): Promise<'yes' | 'no' | 'away'> {
      const files = await filesOf(entries, work)
      return files === null ? 'away' : files.length > 0 ? 'yes' : 'no'
    },
    async page(entries: readonly BibEntry[], asked: PageAsked): Promise<CitedAnswer> {
      const files = await filesOf(entries, asked.work)
      if (files === null) return { state: 'away' }
      if (files.length === 0) return { state: 'none' }
      const work = deps.library(entries).works.find((one) => one.key === asked.work)!
      if ('file' in asked) {
        const file = files.find((one) => one.key === asked.file)
        const pdf = file && (await openFile(file, work.item))
        return pdf && asked.index < pdf.total
          ? show(pdf, asked.index, 'place', [])
          : { state: 'away' }
      }
      const quoted = work.marks.length > 0 ? markFinder([work]).find(asked.near).words : []
      const { number, label } = citedPage(asked.place)
      let first: { pdf: OpenFile; known: boolean } | null = null
      for (const file of files.slice(0, FILES)) {
        const pdf = await openFile(file, work.item)
        if (!pdf) continue
        if (label !== null) {
          const named = pdf.marks.find((mark: ZoteroMark) => mark.label === label)
          if (named?.page != null) return show(pdf, named.page, 'place', quoted)
        }
        // Without a page, a work that is a part of something begins at the first of its pages, which
        // need not be the first of the PDF.
        const wanted = number ?? (asked.place ? null : (pdf.range?.from ?? null))
        const { page, known } =
          wanted === null
            ? { page: null, known: false }
            : await findPage({
                number: wanted,
                total: pdf.total,
                guesses: guessesOf(pdf, wanted),
                read: pdf.around,
                printed: pdf.printed,
              })
        if (page !== null) return show(pdf, page, number === null ? 'start' : 'place', quoted)
        first ??= { pdf, known }
      }
      if (!first) return { state: 'away' }
      const { pdf, known } = first
      if (number === null) return show(pdf, 0, 'start', quoted)
      if (known) return show(pdf, 0, 'outside', quoted)
      // The writer is asked what is printed there: rather on a page of the text than on the title.
      const guess = number - 1 < pdf.total ? number - 1 : Math.min(1, pdf.total - 1)
      return show(pdf, guess, 'unknown', quoted)
    },
    clear(): void {
      pdfsOf.clear()
      surveys.clear()
    },
  }
}
