/**
 * The thread that reads pages of a PDF for the main process (`services/pdfPages.ts` starts it, and
 * stops it when a file takes too long). A PDF comes from anywhere, so it is read apart from the
 * process that holds the writer's text. A file of its own in the build.
 */
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { parentPort } from 'node:worker_threads'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import type { PageText } from '@core/passages/cut'
import { pageText } from '@core/passages/pageText'
import { pagesFor, passagesAround } from '@core/zotero/around'
import type { ReadPage } from '@core/zotero/around'
import { wordsUnder } from '@core/zotero/lines'
import { numbersOn, widePage } from '@core/zotero/numbers'
import type { PrintedNumber, WidePage } from '@core/zotero/numbers'
import { boxOf } from '@core/zotero/picture'
import type { PageFrame, PictureArea } from '@core/zotero/picture'
import type { PdfJob, PdfJobAnswer } from './services/pdfPages'

// The library would load its second half from a file beside it, which is not there in the build.
Object.assign(globalThis, { pdfjsWorker })

/** Reads only the parts of the file that are asked for: a scanned book has hundreds of megabytes. */
class FileRange extends pdfjs.PDFDataRangeTransport {
  constructor(
    private readonly file: FileHandle,
    length: number,
    private readonly onFail: (cause: unknown) => void,
  ) {
    super(length, null)
  }

  override requestDataRange(begin: number, end: number): void {
    const bytes = new Uint8Array(end - begin)
    this.file
      .read(bytes, 0, bytes.length, begin)
      .then(({ bytesRead }) => this.onDataRange(begin, bytes.subarray(0, bytesRead)))
      .catch(this.onFail)
  }
}

async function read({ path, pages, places, marks, whole }: PdfJob): Promise<PdfJobAnswer> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    let fail: (cause: unknown) => void = () => {}
    const failed = new Promise<never>((_, reject) => (fail = reject))
    // Read to the end or not, a failure of the disk is told once, by the race below.
    failed.catch(() => {})
    const task = pdfjs.getDocument({
      range: new FileRange(file, size, fail),
      rangeChunkSize: 256 * 1024,
      disableAutoFetch: true,
      disableStream: true,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    })
    try {
      const document = await Promise.race([task.promise, failed])
      const numbers: [number, PrintedNumber[]][] = []
      const wide: [number, WidePage][] = []
      const areas: [string, PictureArea][] = []
      const read: PageText[] = []
      const texts: ReadPage[] = []
      const asked = new Set(pages)
      if (whole)
        for (let page = whole.from; page < Math.min(whole.to, document.numPages); page += 1)
          asked.add(page)
      const forText = new Set(marks.flatMap(pagesFor))
      const all = new Set([...asked, ...places.map((place) => place.page), ...forText])
      for (const index of all) {
        if (index >= document.numPages) continue
        const page = await Promise.race([
          // One damaged page does not take the rest of a book with it.
          document.getPage(index + 1).catch((cause: unknown) => {
            if (whole) return null
            throw cause
          }),
          failed,
        ])
        if (!page) continue
        const view = page.getViewport({ scale: 1 })
        const content = await Promise.race([page.getTextContent(), failed]).catch(() => null)
        page.cleanup()
        const pieces = (content?.items ?? []).flatMap((item) => {
          if (!('str' in item)) return []
          const [x, y] = view.convertToViewportPoint(
            item.transform[4] as number,
            item.transform[5] as number,
          ) as [number, number]
          return [{ text: item.str, x, y, width: item.width, height: item.height || 8 }]
        })
        const frame = {
          width: view.width,
          height: view.height,
          matrix: [...view.transform] as unknown as PageFrame['matrix'],
        }
        if (whole && index >= whole.from && index < whole.to) {
          const runs = (content?.items ?? []).flatMap((item) => {
            if (!('str' in item)) return []
            const [x] = view.convertToViewportPoint(
              item.transform[4] as number,
              item.transform[5] as number,
            ) as [number, number]
            return [{ text: item.str, x, width: item.width, ends: item.hasEOL }]
          })
          read.push(...pageText(runs, index, view))
        }
        if (forText.has(index)) {
          const runs = (content?.items ?? []).flatMap((item) => {
            if (!('str' in item)) return []
            const [x, y] = view.convertToViewportPoint(
              item.transform[4] as number,
              item.transform[5] as number,
            ) as [number, number]
            const { str: text, width, height, hasEOL: ends } = item
            return [{ text, x, y, width, height, ends }]
          })
          texts.push({ index, frame, runs })
        }
        if (asked.has(index)) {
          numbers.push([index, numbersOn(pieces, frame)])
          const open = widePage(pieces, frame)
          if (open) wide.push([index, open])
        }
        for (const place of places) {
          if (place.page !== index) continue
          const box = boxOf(place.rect, frame)
          areas.push([place.key, { frame, text: box ? wordsUnder(pieces, box) : '' }])
        }
      }
      // Some PDFs name their pages themselves. It is asked for once, with the first of them.
      const labels =
        whole?.from === 0
          ? await Promise.race([document.getPageLabels(), failed]).catch(() => null)
          : null
      const passages = passagesAround(texts, marks)
      return { total: document.numPages, numbers, wide, areas, passages, texts: read, labels }
    } finally {
      await task.destroy()
    }
  } finally {
    await file.close()
  }
}

parentPort?.on('message', (job: PdfJob) => {
  read(job).then(
    (answer) => parentPort?.postMessage(answer),
    // Damaged, locked with a password, gone meanwhile: a file that cannot be read.
    () => parentPort?.postMessage(null),
  )
})
