import { kindWord } from '@core/cite/locator'
import { pagesOfPlace } from '@core/zotero/used'
import type { ZoteroCitedPage } from '@shared/zotero'
import { el } from '../../editor/dom'
import { button, iconButton } from '../../editor/excerptForms'
import { pageSheet } from '../../editor/pageSheet'
import { scrollbar } from '../../ui/scrollbar'

/** The pages of the works in the writer's Zotero, for the card a citation is composed in. */
export interface CitePages {
  /** Whether there is a PDF of a work; `off` while the writer does not use Zotero here. */
  has: (work: string) => Promise<'yes' | 'no' | 'away' | 'off'>
  /** The page a citation names; `near` is the text up to it, to know what is quoted there. */
  find: (work: string, place: string | null, near: string) => Promise<ZoteroCitedPage | null>
  /** Another page of the same file, counted from 0. */
  turn: (work: string, file: string, index: number) => Promise<ZoteroCitedPage | null>
  /** The writer says which number is printed on a page; true when it was kept. */
  setPrinted: (file: string, index: number, printed: number) => Promise<boolean>
  /** Shows a page in Zotero, at a mark on it if one is given. */
  show: (file: string, index: number, mark: string | null) => void
  labels: {
    open: string
    close: string
    noPdf: string
    /** In place of the page. */
    none: string
    away: string
    loading: string
    before: string
    after: string
    whole: string
    onlyPlace: string
    take: string
    home: (place: string) => string
    outside: (place: string) => string
    pdfPage: (count: number) => string
    /** Which number is printed on this page, and on the left one of two. */
    ask: string
    askLeft: string
    printed: string
    takePrinted: string
    show: string
  }
}

type Found = Extract<ZoteroCitedPage, { state: 'page' }>

/** What the page is of: a work of the citation, with its place. */
export interface PageOf {
  work: string
  /** Its place, as it is written; null where it is no page (a passage, cited by a short form). */
  place: string | null
  /** A page can be written there: there is none yet, or another one. */
  settable: boolean
  near: string
}

/** A place that is being typed is looked up after a pause. */
const PAUSE_MS = 400
/** About so much of a page's width is its margin. */
const MARGIN = 0.1

/**
 * The page of the PDF a citation is about, under the card's row. It is always as high, whatever
 * work it is of, so the text under the card stands still while one goes from work to work.
 */
export class CitePage {
  readonly dom = el('div', 'cm-cite-page')
  private readonly frame = el('div', 'cm-page-frame')
  private readonly foot = el('div', 'cm-page-row')
  private readonly bar: ReturnType<typeof scrollbar>
  private of: PageOf | null = null
  private found: Found | null = null
  /** The page the citation names, to come back to; null where it names none that is known. */
  private home: { file: string; index: number } | null = null
  /** The number was asked for and nobody knows where it is printed: the writer is asked. */
  private asking = false
  private asked = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly pages: CitePages,
    private readonly options: {
      language: () => string
      /** Writes a place into the citation. */
      take: (place: string) => void
      resized: () => void
      /** The caret goes back into the line. */
      back: () => void
    },
  ) {
    this.frame.tabIndex = 0
    this.frame.setAttribute('role', 'group')
    this.bar = scrollbar(this.frame)
    this.dom.append(this.frame, this.foot)
  }

  destroy(): void {
    this.asked += 1
    clearTimeout(this.timer)
    this.bar.destroy()
  }

  /** Follows the citation: to another work at once, to another place once it is typed. */
  follow(next: PageOf): void {
    const { of } = this
    this.of = next
    if (of?.work === next.work && of.place === next.place) return
    clearTimeout(this.timer)
    if (of?.work !== next.work) {
      void this.find()
      return
    }
    const [now] = pagesOfPlace(next.place ?? '')
    const printed = this.found?.printed
    if (now && printed && now[0] >= printed.from && now[0] <= printed.to) {
      // The page that lies open became the citation's.
      this.home = { file: this.found!.file, index: this.found!.page.index }
      this.asked += 1
      this.drawFoot()
      return
    }
    this.timer = setTimeout(() => void this.find(), PAUSE_MS)
  }

  private async find(): Promise<void> {
    const { of, pages } = this
    if (!of) return
    const asked = (this.asked += 1)
    // Another work's page does not stay under this one's row, also not while this one is fetched.
    const slow = setTimeout(() => this.say(pages.labels.loading), 120)
    const answer = await pages.find(of.work, of.place, of.near)
    clearTimeout(slow)
    if (asked !== this.asked) return
    if (answer?.state !== 'page') {
      this.say(answer?.state === 'none' ? pages.labels.none : pages.labels.away)
      return
    }
    const { file, page, found } = answer
    this.home = found === 'place' ? { file, index: page.index } : null
    this.asking = found === 'unknown'
    this.draw(answer)
  }

  private async turnTo(file: string, index: number): Promise<void> {
    const { of, pages, found } = this
    if (!of) return
    const asked = (this.asked += 1)
    const answer = await pages.turn(of.work, file, index)
    if (asked !== this.asked) return
    if (answer?.state !== 'page') return
    // Back at the citation's page, what is quoted there is told from the rest again.
    const quoted = found?.quoted ?? []
    this.draw({
      ...answer,
      quoted: [...new Set([...quoted, ...answer.quoted])],
      found: found?.found ?? 'place',
    })
  }

  /** A sentence in place of the page. */
  private say(text: string): void {
    this.found = null
    this.home = null
    this.asking = false
    this.frame.classList.remove('whole')
    this.frame.replaceChildren(el('p', 'cm-cite-page-note', text))
    this.frame.setAttribute('aria-label', text)
    this.drawFoot()
  }

  private nameOf({ printed, page }: Found): string {
    const { language } = this.options
    return printed
      ? `${kindWord('page', language())} ${this.numberOf(printed)}`
      : this.pages.labels.pdfPage(page.index + 1)
  }
  private numberOf = ({ from, to }: { from: number; to: number }): string =>
    from === to ? String(from) : `${from}–${to}`

  private draw(found: Found): void {
    this.found = found
    const { frame } = this
    const { page, notes, quoted } = found
    const name = this.nameOf(found)
    frame.setAttribute('aria-label', name)
    const sheet = pageSheet(page, name, (mark) => (quoted.includes(mark.key) ? ' own' : ''))
    const beside = el('div', 'cm-cite-page-notes')
    for (const { text } of notes) beside.append(el('p', '', text))
    frame.classList.toggle('noted', notes.length > 0)
    frame.replaceChildren(sheet, ...(notes.length > 0 ? [beside] : []))
    this.drawFoot()
    this.placeNotes(beside)
    this.toPlace()
  }

  /** Each note at the height of its mark, none over another. */
  private placeNotes(beside: HTMLElement): void {
    const { found, frame } = this
    if (!found || getComputedStyle(beside).position === 'sticky') return
    let free = 0
    found.notes.forEach(({ y }, i) => {
      const note = beside.children[i] as HTMLElement
      const top = Math.max(free, y * frame.scrollHeight)
      note.style.top = `${top}px`
      free = top + note.offsetHeight
    })
  }

  /** What is quoted, or else the first mark, comes into the middle; without one the page starts. */
  private toPlace(): void {
    const { frame, found } = this
    if (!found) return
    const { marks } = found.page
    const own = marks.filter((mark) => found.quoted.includes(mark.key))
    const boxes = (own.length > 0 ? own : marks.slice(0, 1)).flatMap((mark) => mark.boxes)
    const sheet = frame.firstElementChild as HTMLElement
    const from = Math.min(...boxes.map((box) => box.y))
    const to = Math.max(...boxes.map((box) => box.y + box.height))
    const { offsetHeight: height, offsetWidth: width } = sheet
    const middle = ((from + to) / 2) * height
    // In a narrow card the notes lie over the foot of the page.
    const notes = frame.querySelector<HTMLElement>('.cm-cite-page-notes')
    const over = notes && getComputedStyle(notes).position === 'sticky' ? notes.offsetHeight : 0
    const seen = frame.clientHeight - over
    // One longer than the window is read from its start.
    const start = Math.min(from * height - 8, middle - seen / 2)
    const long = (to - from) * height > seen
    frame.scrollTop = boxes.length === 0 ? 0 : Math.max(0, long ? from * height - 8 : start)
    // Where the page is wider than its window, its margin is what is left out.
    const left = boxes.length === 0 ? MARGIN : Math.min(...boxes.map((box) => box.x))
    frame.scrollLeft = Math.max(0, left * width - 8)
  }

  private enlarge(): void {
    this.frame.classList.toggle('whole')
    this.toPlace()
    this.drawFoot()
    this.options.resized()
  }

  private drawFoot(): void {
    const { foot, found, of, pages, home } = this
    const { labels } = pages
    // A press on a button that is drawn anew leaves the focus nowhere, and the card would close.
    const held = foot.contains(document.activeElement)
    foot.replaceChildren()
    if (!found || !of) {
      if (held) this.options.back()
      return
    }
    const { file, page, printed, quoted } = found
    const { index, total } = page
    const turn = (by: number) => (): void => void this.turnTo(file, index + by)
    const before = iconButton('chevron-left', labels.before, turn(-1))
    const after = iconButton('chevron-right', labels.after, turn(1))
    before.disabled = index === 0
    after.disabled = index >= total - 1
    foot.append(before, el('span', 'cm-page-name', this.nameOf(found)), after)

    const cited = pagesOfPlace(of.place ?? '')
    const away = home !== null && (home.file !== file || home.index !== index)
    const inCited =
      printed !== null &&
      cited.some(([from, to]) => printed.from <= to && printed.to >= from) &&
      home !== null
    const named = `${kindWord('page', this.options.language())} ${cited[0]?.[0] ?? ''}`
    const put = el('span', 'cm-cite-page-put')
    if (this.asking && printed === null) put.append(this.question(found))
    else if (found.found === 'outside' && home === null) put.append(labels.outside(named))
    if (printed && of.settable && !inCited) {
      const place = `${kindWord('page', this.options.language())} ${this.numberOf(printed)}`
      put.append(this.plain(button(labels.take, () => this.options.take(place))))
    }
    if (away)
      put.append(
        this.plain(
          button(
            labels.home(named),
            () => void this.turnTo(home.file, home.index),
            'k-button-plain',
          ),
        ),
      )
    const whole = this.frame.classList.contains('whole')
    const mark = page.marks.find((one) => quoted.includes(one.key)) ?? page.marks[0] ?? null
    foot.append(
      put,
      el('span', 'cm-page-space'),
      this.plain(
        button(whole ? labels.onlyPlace : labels.whole, () => this.enlarge(), 'k-button-plain'),
      ),
      this.plain(
        button(labels.show, () => pages.show(file, index, mark?.key ?? null), 'k-button-plain'),
      ),
    )
    if (held) this.options.back()
  }
  /** A press leaves the caret in the line. */
  private plain(made: HTMLButtonElement): HTMLButtonElement {
    made.addEventListener('mousedown', (event) => event.preventDefault())
    return made
  }

  /** Asks which number is printed on the page that is seen: once for a file. */
  private question({ file, page }: Found): HTMLElement {
    const { labels } = this.pages
    const box = el('label', 'cm-cite-page-ask')
    const field = el('input', 'k-field')
    field.type = 'text'
    field.inputMode = 'numeric'
    field.setAttribute('aria-label', labels.printed)
    const done = (): void => {
      const printed = Number(field.value.trim())
      if (!/^\d{1,5}$/.test(field.value.trim()) || printed < 1) {
        field.focus()
        return
      }
      void this.pages.setPrinted(file, page.index, printed).then((kept) => {
        if (!kept) return
        this.options.back()
        return this.find()
      })
    }
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      event.stopPropagation()
      done()
    })
    box.append(
      page.wide ? labels.askLeft : labels.ask,
      field,
      this.plain(button(labels.takePrinted, done)),
    )
    return box
  }
}
