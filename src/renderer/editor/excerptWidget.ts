import { EditorView, WidgetType } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { pageOf } from '@core/excerpts/edit'
import { placeInPart } from '@core/excerpts/read'
import type { ExcerptContext, ExcerptPassage, PassageRun } from '@core/excerpts/read'
import { colorOf, HAND } from '@core/excerpts/write'
import type { TextMatch } from '@core/search/search'
import { el } from './dom'
import { button, iconButton } from './excerptForms'
import { choose, excerptField, layoutOf } from './excerptState'
import type { ExcerptConfig, ExcerptForm } from './excerptState'
import { askPlace, byHand, leaveOut, runPassageTool, togglePage } from './excerptTools'
import type { PassageTool } from './excerptTools'
import type { Block } from './excerptLayout'
import { icon } from './icons'

/** A stretch of a passage that looks the same: its colour, whether it stands around, a match. */
interface Words {
  text: string
  color: string | null
  /** Typed in by the writer, not marked in Zotero. */
  byHand: boolean
  around: boolean
  match: 'match' | 'current' | null
}
/** A picture among the marks, by its file. */
interface Picture {
  picture: string
  color: string | null
}
type Shown = Words | Picture | 'gap'

/** The runs of a passage, cut where a match of the search begins and ends. */
export function wordsOf(
  doc: string,
  runs: readonly PassageRun[],
  matches: readonly TextMatch[],
  current: TextMatch | undefined,
): Shown[] {
  return runs.flatMap((run): Shown[] => {
    if ('gap' in run) return ['gap']
    const { text, part, skip, around } = run
    const color = run.color === null ? null : colorOf(run.color)
    if (part.picture) return [{ picture: part.picture, color }]
    const byHand = run.color === HAND
    const out: Shown[] = []
    let at = 0
    const add = (to: number, match: Words['match']): void => {
      if (to > at) out.push({ text: text.slice(at, to), color, byHand, around, match })
      at = Math.max(at, to)
    }
    for (const match of matches) {
      if (match.from >= part.to || match.to <= part.from) continue
      const place = (pos: number): number =>
        Math.min(text.length, Math.max(0, placeInPart(doc, part, pos) - skip))
      add(place(match.from), null)
      add(place(match.to), match === current ? 'current' : 'match')
    }
    add(text.length, null)
    return out
  })
}

interface PassageLook {
  words: readonly Shown[]
  place: string | null
  label: string
  chosen: boolean
  readOnly: boolean
  corrected: boolean
  /** Its page can be shown. */
  hasPage: boolean
  /** What can be done with it; empty while it is not chosen, or something is open that is typed in. */
  tools: readonly PassageTool[]
}

/**
 * A passage: the marked words on their colour, what stands around them quieter, a rule at its left
 * and the page beside that. A press chooses it, as the arrow keys do. Space around it is padding:
 * CodeMirror leaves margins out of a block's height.
 */
export class PassageWidget extends WidgetType {
  constructor(
    private readonly look: PassageLook,
    private readonly config: ExcerptConfig,
    /** What is open at it, with an element of its own. */
    private readonly form: ExcerptForm | null,
  ) {
    super()
  }

  override eq(other: PassageWidget): boolean {
    return (
      other.form === this.form &&
      other.config.tools?.labels.correct === this.config.tools?.labels.correct &&
      JSON.stringify(other.look) === JSON.stringify(this.look)
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const { label, chosen, readOnly } = this.look
    const { form } = this
    const root = el('div', chosen ? 'cm-passage chosen' : 'cm-passage')
    root.setAttribute('role', 'group')
    root.setAttribute('aria-label', label)
    const body = root.appendChild(el('div', 'cm-passage-body'))
    body.append(...this.gutter(view, root))
    if (form?.kind !== 'wording' && form?.kind !== 'hand') this.drawWords(body)
    if (form) {
      form.dom.classList.toggle('in-words', form.kind !== 'page' && form.kind !== 'place')
      body.append(form.dom)
    }
    if (this.look.tools.length > 0) root.append(this.rail(view))
    if (!readOnly)
      root.addEventListener('mousedown', (event) => {
        const target = event.target as Element
        if (event.button !== 0 || form?.dom.contains(target) || target.closest('button')) return
        event.preventDefault()
        const block = blockAt(view, root)
        if (block) choose(view, block)
        view.focus()
      })
    return root
  }

  /** Beside the words: the page, which opens it, or the way to name it; and that it was corrected. */
  private gutter(view: EditorView, root: HTMLElement): HTMLElement[] {
    const { place, readOnly, corrected, hasPage } = this.look
    const labels = this.config.tools?.labels
    if (this.form?.kind === 'hand') return []
    const run = (act: (view: EditorView, passage: ExcerptPassage) => void) => (): void => {
      const block = blockAt(view, root)
      const passage = block && view.state.field(excerptField)?.passages[block.passage]
      if (passage) act(view, passage)
    }
    const pressed = (text: string, title: string, act: () => void): HTMLElement => {
      const page = el('button', 'cm-passage-page', text)
      page.type = 'button'
      page.tabIndex = -1
      page.title = title
      page.addEventListener('mousedown', (event) => event.preventDefault())
      page.addEventListener('click', act)
      return page
    }
    const out: HTMLElement[] = []
    if (place !== null && hasPage && labels)
      out.push(pressed(pageOf(place), labels.openPage, run(togglePage)))
    else if (place !== null) {
      const page = el('span', 'cm-passage-page', pageOf(place))
      page.setAttribute('aria-hidden', 'true')
      out.push(page)
    } else if (labels && !readOnly) {
      const page = pressed(labels.noNumber, labels.setPage, run(askPlace))
      page.classList.add('unknown')
      out.push(page)
    }
    if (corrected && labels) {
      const sign = el('span', 'cm-passage-sign')
      sign.title = labels.corrected
      sign.setAttribute('role', 'img')
      sign.setAttribute('aria-label', labels.corrected)
      sign.append(icon('pencil', 12))
      out.push(sign)
    }
    return out
  }

  private drawWords(body: HTMLElement): void {
    const { words, label } = this.look
    const { tools } = this.config
    let paragraph: HTMLElement | null = null
    const add = (span: HTMLElement): void => {
      paragraph ??= body.appendChild(el('p', ''))
      paragraph.append(span)
    }
    for (const run of words) {
      if (run === 'gap') {
        add(el('span', 'cm-passage-around', ' […] '))
        continue
      }
      if ('picture' in run) {
        const image = body.appendChild(el('img', 'cm-passage-picture'))
        const url = this.config.assetUrl(run.picture)
        if (url) image.src = url
        image.alt = tools?.labels.picture ?? label
        if (run.color !== null) image.style.setProperty('--flag', run.color)
        paragraph = null
        continue
      }
      // What is being typed off a picture stands in its field.
      if (this.form?.kind === 'typed') continue
      run.text.split('\n\n').forEach((text, i) => {
        if (i > 0) paragraph = null
        if (text === '') return
        const span = el('span', '', text)
        if (run.around || run.color === null) span.classList.add('cm-passage-around')
        if (run.color !== null) {
          span.classList.add('cm-passage-mark')
          span.style.setProperty('--flag', run.color)
          if (run.byHand) span.classList.add('by-hand')
        }
        if (run.match) span.classList.add('cm-search-match')
        if (run.match === 'current') span.classList.add('cm-search-current')
        add(span)
      })
    }
  }

  /** The tools stand in the space over the passage, and stay in sight while it is longer than the view. */
  private rail(view: EditorView): HTMLElement {
    const rail = el('div', 'cm-passage-rail')
    const bar = rail.appendChild(el('div', 'k-popover k-bar k-bar-flat'))
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', this.config.tools!.labels.tools)
    let group = bar.appendChild(el('div', 'k-bar-group'))
    this.look.tools.forEach(({ id, label, icon: name, disabled, apart }, i) => {
      if (apart && i > 0) group = bar.appendChild(el('div', 'k-bar-group'))
      const tool = iconButton(name, label, () => {
        const hadFocus = document.activeElement === tool
        runPassageTool(view, id)
        if (!hadFocus) return
        // The passage was drawn anew: the focus goes to the same tool of it, or into the text.
        const again = view.contentDOM.querySelector<HTMLElement>(
          `.cm-passage.chosen [data-tool="${id}"]:not(:disabled)`,
        )
        if (again) again.focus()
        else if (
          !view.contentDOM.querySelector('.cm-excerpt-form')?.contains(document.activeElement)
        )
          view.focus()
      })
      tool.dataset['tool'] = id
      tool.disabled = disabled
      group.append(tool)
    })
    bar.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        view.focus()
        return
      }
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
      if (step === undefined) return
      event.preventDefault()
      const all = [...bar.querySelectorAll<HTMLElement>('button:not(:disabled)')]
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + step + all.length) % all.length]?.focus()
    })
    return rail
  }

  override get estimatedHeight(): number {
    let length = 0
    let pictures = 0
    for (const run of this.look.words) {
      if (run === 'gap') length += 5
      else if ('picture' in run) pictures += 200
      else length += run.text.length
    }
    return 16 + pictures + Math.ceil(length / 78) * 29
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** Where a passage's element stands now: it may have moved since it was made. */
function blockAt(view: EditorView, root: HTMLElement): Block | undefined {
  const at = view.posAtDOM(root)
  return layoutOf(view.state)?.blocks.find((one) => one.coverFrom <= at && at <= one.coverTo)
}

interface HeadLook {
  title: string
  reference: readonly Piece[]
  /** Null while there is no passage to show more or less of. */
  context: ExcerptContext | null
  config: ExcerptConfig
  /** Marks made in Zotero that the excerpt has not got, and their pages. */
  news: { keys: readonly string[]; pages: string } | null
  /** The fields of a passage that is typed in. */
  form: ExcerptForm | null
}

const CONTEXTS: readonly ExcerptContext[] = ['marks', 'sentence', 'paragraph']

/** What stands over an excerpt: its work, and how much of the passages is shown. */
export class ExcerptHead extends WidgetType {
  constructor(private readonly look: HeadLook) {
    super()
  }

  override eq({ look }: ExcerptHead): boolean {
    return look.context === this.look.context && this.sameBut(look)
  }

  /** The same but for how much of the passages is shown. */
  private sameBut(look: HeadLook): boolean {
    const { title, reference, config, news, form, context } = this.look
    return (
      look.title === title &&
      look.form === form &&
      (look.context === null) === (context === null) &&
      (look.config.tools === undefined) === (config.tools === undefined) &&
      look.config.labels.context === config.labels.context &&
      JSON.stringify([look.reference, look.news]) === JSON.stringify([reference, news])
    )
  }

  override toDOM(view: EditorView): HTMLElement {
    const { title, reference, form } = this.look
    const root = el('div', 'cm-excerpt-head')
    const heading = root.appendChild(el('div', 'cm-excerpt-title', title))
    heading.setAttribute('role', 'heading')
    heading.setAttribute('aria-level', '1')
    if (reference.length > 0) {
      const line = root.appendChild(el('div', 'cm-excerpt-reference'))
      for (const { text, italic } of reference) line.append(el(italic ? 'em' : 'span', '', text))
    }
    const row = el('div', 'cm-excerpt-row')
    const segments = this.contexts()
    if (segments) row.append(segments)
    const { tools } = this.look.config
    if (tools) {
      const { byHand: name, byHandTitle } = tools.labels
      const add = button(name, () => byHand(view), 'cm-excerpt-add')
      add.title = byHandTitle
      add.prepend(icon('plus', 14))
      add.addEventListener('mousedown', (event) => event.preventDefault())
      row.append(add)
    }
    if (row.childElementCount > 0) root.append(row)
    const news = this.newMarks(view)
    if (news) root.append(news)
    if (form) root.append(form.dom)
    return root
  }

  /** The line that offers marks made in Zotero since; nothing is taken in before a press. */
  private newMarks(view: EditorView): HTMLElement | null {
    const { news } = this.look
    const { tools } = this.look.config
    if (!news || !tools) return null
    const { labels } = tools
    const line = el('div', 'cm-excerpt-news')
    line.setAttribute('role', 'status')
    line.append(el('span', '', labels.news(news.keys.length, news.pages)))
    const take = button(labels.take, () => {
      take.disabled = true
      void tools.take(view, news.keys).finally(() => (take.disabled = false))
    })
    const both = line.appendChild(el('div', 'cm-form-buttons'))
    both.append(
      take,
      button(labels.leaveOut, () => leaveOut(view, news.keys), 'k-button-plain'),
    )
    for (const one of line.querySelectorAll('button'))
      one.addEventListener('mousedown', (event) => event.preventDefault())
    return line
  }

  private contexts(): HTMLElement | null {
    const { context, config } = this.look
    const { setContext, labels } = config
    if (context === null || !setContext) return null
    const group = el('div', 'k-segmented k-segmented-sm')
    group.setAttribute('role', 'radiogroup')
    group.setAttribute('aria-label', labels.context)
    const buttons = CONTEXTS.map((one) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = labels.contexts[one]
      button.setAttribute('role', 'radio')
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => pick(one))
      return group.appendChild(button)
    })
    const mark = (chosen: ExcerptContext): void =>
      buttons.forEach((button, i) => {
        button.setAttribute('aria-checked', String(CONTEXTS[i] === chosen))
        button.tabIndex = CONTEXTS[i] === chosen ? 0 : -1
      })
    const pick = (one: ExcerptContext): void => {
      mark(one)
      setContext(one)
    }
    group.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
      if (step === undefined) return
      event.preventDefault()
      const at = buttons.findIndex((button) => button.tabIndex === 0)
      const next = CONTEXTS[(at + step + CONTEXTS.length) % CONTEXTS.length]!
      pick(next)
      buttons[CONTEXTS.indexOf(next)]!.focus()
    })
    mark(context)
    return group
  }

  /** The buttons stay the same ones when another is pressed, so the focus stays where it is. */
  override updateDOM(dom: HTMLElement, _view: EditorView, from: WidgetType): boolean {
    if (!(from instanceof ExcerptHead)) return false
    const { context } = this.look
    if (context === null || !this.sameBut(from.look)) return false
    const buttons = dom.querySelectorAll<HTMLElement>('[role="radio"]')
    if (buttons.length === 0) return false
    buttons.forEach((button, i) => {
      button.setAttribute('aria-checked', String(CONTEXTS[i] === context))
      button.tabIndex = CONTEXTS[i] === context ? 0 : -1
    })
    return true
  }

  override get estimatedHeight(): number {
    return 130
  }

  override ignoreEvent(): boolean {
    return true
  }
}

const GUTTER = '(var(--sp-32) * 2 + var(--sp-12))'

/** The look of an excerpt, from design tokens only. */
export const excerptTheme = EditorView.theme({
  // The pages stand left of the rule, in a margin of their own.
  '&.cm-excerpt .cm-content': { paddingLeft: `calc${GUTTER}` },
  // A chosen passage shows by its rule: no caret beside it.
  '&.cm-at-passage .cm-cursorLayer': { display: 'none' },
  '.cm-excerpt-head': { padding: '0 0 var(--sp-12)' },
  '.cm-excerpt-title': {
    fontSize: '1.55em',
    fontWeight: '600',
    lineHeight: '1.3',
    textWrap: 'balance',
  },
  '.cm-excerpt-reference': {
    padding: 'var(--sp-4) 0 var(--sp-12)',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-body)',
  },
  '.cm-passage': { padding: 'var(--sp-8) 0 var(--sp-4)', cursor: 'default' },
  '.cm-passage-body': { position: 'relative' },
  '.cm-passage-body::before': {
    content: '""',
    position: 'absolute',
    top: 'var(--sp-4)',
    bottom: 'var(--sp-4)',
    left: 'calc(-1 * var(--sp-12) - 1px)',
    width: '2px',
    backgroundColor: 'var(--color-separator)',
  },
  '.cm-passage.chosen .cm-passage-body::before': { backgroundColor: 'var(--color-accent)' },
  '.cm-passage p': { margin: '0' },
  '.cm-passage p + p': { paddingTop: 'var(--paragraph-gap-writing)' },
  '.cm-passage-page': {
    position: 'absolute',
    padding: '0',
    border: '0',
    background: 'none',
    left: `calc(-1 * ${GUTTER})`,
    width: `calc(${GUTTER} - var(--sp-24))`,
    color: 'var(--color-label-secondary)',
    font: 'var(--type-body)',
    fontVariantNumeric: 'tabular-nums',
    // On the line of the first words.
    lineHeight: 'calc(var(--text-writing) * var(--line-writing))',
    textAlign: 'right',
  },
  'button.cm-passage-page:hover': { color: 'var(--color-accent)', textDecoration: 'underline' },
  '.cm-passage-page.unknown': { color: 'var(--color-warning)' },
  '.cm-passage.chosen .cm-passage-page': { color: 'var(--color-accent)' },
  '.cm-passage-sign': {
    position: 'absolute',
    top: 'calc(var(--text-writing) * var(--line-writing))',
    left: `calc(-1 * ${GUTTER})`,
    width: `calc(${GUTTER} - var(--sp-24))`,
    color: 'var(--color-label-secondary)',
    lineHeight: '1',
    textAlign: 'right',
  },
  '.cm-passage-around': { color: 'var(--color-label-secondary)' },
  '.cm-passage-mark': {
    padding: '0.1em 0',
    backgroundColor: 'color-mix(in srgb, var(--flag) var(--flag-strength), var(--color-window))',
    boxDecorationBreak: 'clone',
  },
  // No colour of Zotero's: fainter than its grey.
  '.cm-passage-mark.by-hand': { '--flag-strength': '20%' },
  '.cm-passage-mark.cm-search-match': { backgroundColor: 'var(--color-selection)' },
  '.cm-passage-picture': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '40vh',
    margin: 'var(--sp-4) 0',
    borderRadius: 'var(--r-sm)',
    // As the ground of marked words: which colour it has in Zotero.
    boxShadow:
      '0 0 0 2px color-mix(in srgb, var(--flag) var(--flag-strength), var(--color-window))',
    filter: 'var(--image-filter)',
  },
  // The line for a note says so under the pointer and at the caret, and is empty otherwise.
  '.cm-line.cm-note-slot': { position: 'relative' },
  '.cm-line.cm-note-slot::before': {
    // One line, cut where the column is narrower.
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    content: 'attr(data-hint)',
    position: 'absolute',
    color: 'var(--color-label-tertiary)',
    opacity: '0',
    pointerEvents: 'none',
  },
  '.cm-line.cm-note-intro::before, .cm-line.cm-note-slot:hover::before, .cm-line.cm-note-slot.cm-note-here::before':
    { opacity: '1' },
})
