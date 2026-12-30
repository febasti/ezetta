import type { Extension } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'
import type { Piece } from '@core/bib/reference'
import { pageOf } from '@core/excerpts/edit'
import { placeInPart } from '@core/excerpts/read'
import type { ExcerptPassage, PassageRun } from '@core/excerpts/read'
import { colorOf, HAND } from '@core/excerpts/write'
import type { TextMatch } from '@core/search/search'
import { el } from './dom'
import { pressPassage } from './excerptBeside'
import { button, iconButton } from './excerptForms'
import { excerptField, layoutOf, linksOf } from './excerptState'
import type { ExcerptConfig, ExcerptForm } from './excerptState'
import { askPlace, runPassageTool, togglePage } from './excerptTools'
import type { PassageTool } from './excerptTaken'
import type { Block } from './excerptLayout'
import { descriptionHeight, dragPassage } from './excerptMove'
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
  /** Whose words they are, where the passages are of several works. */
  author: string | null
  label: string
  chosen: boolean
  /** Whether the line right over it is the free one for its description, or anything else. */
  above: 'text' | 'slot'
  /** Words of the writer's follow right under it, which are no part of it. */
  beforeText: boolean
  /** It has a description, which stands right over it as text. */
  described: boolean
  /** What stands in the place of the description while it has none. */
  hint: string | null
  /** That is pressed, and shows a caret. */
  writing: boolean
  readOnly: boolean
  corrected: boolean
  /** Its page can be shown. */
  hasPage: boolean
  /** Where else it stands: the scrapsheets it is sorted into, and the text that cites it. */
  links: readonly { said: string; name: string; cited: boolean }[]
  /** The words of it that are chosen, counted in what is shown; null for all. */
  picked: { from: number; to: number } | null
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

  /**
   * Where a passage is cited is found a moment after the sheet is open, and changes with what is
   * written elsewhere. A field that is open at it would lose the focus, and what is typed next, if
   * the passage were drawn anew: only the lines that say so are.
   */
  override updateDOM(dom: HTMLElement, view: EditorView, from: WidgetType): boolean {
    if (!this.form || !(from instanceof PassageWidget) || from.form !== this.form) return false
    const { links } = this.look
    if (JSON.stringify({ ...from.look, links }) !== JSON.stringify(this.look)) return false
    const body = this.form.dom.parentElement
    if (!body || !dom.contains(body)) return false
    for (const line of Array.from(body.querySelectorAll(':scope > .cm-passage-use'))) line.remove()
    links.forEach((link, i) => body.append(this.linkLine(view, dom, link, i)))
    return true
  }

  override toDOM(view: EditorView): HTMLElement {
    const { label, chosen, readOnly } = this.look
    const { form } = this
    const root = el('div', chosen ? 'cm-passage chosen' : 'cm-passage')
    const { picked, above, beforeText, described, hint, links } = this.look
    root.classList.toggle('picked', picked !== null)
    root.classList.toggle('under-text', above === 'text' && !described)
    root.classList.toggle('before-text', beforeText)
    root.classList.toggle('hinted', hint !== null)
    root.classList.toggle('described', described)
    root.setAttribute('role', 'group')
    root.setAttribute('aria-label', label)
    if (hint !== null) {
      const line = root.appendChild(el('div', 'cm-passage-hint', hint))
      line.classList.toggle('writing', this.look.writing)
      line.setAttribute('aria-hidden', 'true')
    }
    const body = root.appendChild(el('div', 'cm-passage-body'))
    body.append(...this.gutter(view, root))
    if (form?.kind !== 'wording' && form?.kind !== 'hand') this.drawWords(body)
    if (form) {
      form.dom.classList.toggle('in-words', form.kind !== 'page' && form.kind !== 'place')
      body.append(form.dom)
    }
    links.forEach((link, i) => body.append(this.linkLine(view, root, link, i)))
    if (this.config.sheet && !readOnly) body.append(this.grip(view, root))
    if (this.look.tools.length > 0) root.append(this.rail(view))
    const { beside, sheet } = this.config
    if (readOnly && sheet?.open)
      root.addEventListener('click', () => {
        const block = blockAt(view, root)
        if (block) sheet.open!(block.from)
      })
    if (!readOnly || beside)
      root.addEventListener('mousedown', (event) => {
        const target = event.target as Element
        if (event.button !== 0 || form?.dom.contains(target) || target.closest('button')) return
        event.preventDefault()
        const block = blockAt(view, root)
        if (block) pressPassage(view, root, block, event)
        else view.focus()
      })
    return root
  }

  /** Says where else it stands, and leads there. A mark, so it is not a tick. */
  private linkLine(
    view: EditorView,
    root: HTMLElement,
    { said, name, cited }: PassageLook['links'][number],
    number: number,
  ): HTMLElement {
    const line = el('div', cited ? 'cm-passage-use' : 'cm-passage-use sorted')
    const link = el('button', 'cm-passage-link', name)
    link.type = 'button'
    link.addEventListener('mousedown', (event) => event.preventDefault())
    link.addEventListener('click', () => {
      const block = blockAt(view, root)
      const passage = block && view.state.field(excerptField)?.passages[block.passage]
      if (!passage) return
      linksOf(this.config, passage, block.passage)[number]?.open()
    })
    line.append(icon(cited ? 'book' : 'note', 14), `${said} `, link)
    return line
  }

  /** What the passage is taken by to be put somewhere else in its sheet. */
  private grip(view: EditorView, root: HTMLElement): HTMLElement {
    const grip = el('span', 'cm-passage-grip')
    grip.title = this.config.sheet!.labels.move
    grip.setAttribute('aria-hidden', 'true')
    grip.append(icon('grip-vertical', 16))
    grip.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const block = blockAt(view, root)
      if (block) dragPassage(view, block, event)
    })
    return grip
  }

  /** Beside the words: the page, which opens it, or the way to name it; and that it was corrected. */
  private gutter(view: EditorView, root: HTMLElement): HTMLElement[] {
    const { place, author, readOnly, corrected, hasPage } = this.look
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
    if (author !== null) {
      const source = el('span', 'cm-passage-page')
      const name = source.appendChild(el('span', 'cm-passage-author', author))
      name.title = author
      if (place === null) return [source]
      if (hasPage && labels) {
        const page = pressed(pageOf(place), labels.openPage, run(togglePage))
        page.className = 'cm-passage-number'
        source.append(page)
      } else source.append(el('span', 'cm-passage-number', pageOf(place)))
      return [source]
    }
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
    const { words, label, picked } = this.look
    const { tools } = this.config
    let paragraph: HTMLElement | null = null
    /** Where in the words that are shown the next one stands (`shownText`). */
    let at = 0
    const add = (span: HTMLElement): void => {
      paragraph ??= body.appendChild(el('p'))
      paragraph.append(span)
    }
    for (const run of words) {
      if (run === 'gap') {
        const gap = el('span', 'cm-passage-around', ' […] ')
        gap.dataset['at'] = String(at)
        if (picked && picked.from <= at && at < picked.to) gap.classList.add('cm-passage-picked')
        at += gap.textContent!.length
        add(gap)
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
      const first = at
      at += run.text.length
      let from = 0
      for (const { text, isPicked, isNew } of cutAt(run.text, first, picked)) {
        const start = first + from
        from += text.length + (isNew ? 2 : 0)
        if (isNew) paragraph = null
        if (text === '') continue
        const span = el('span', isPicked ? 'cm-passage-picked' : '', text)
        span.dataset['at'] = String(start + (isNew ? 2 : 0))
        if (run.around || run.color === null) span.classList.add('cm-passage-around')
        if (run.color !== null) {
          span.classList.add('cm-passage-mark')
          span.style.setProperty('--flag', run.color)
          if (run.byHand) span.classList.add('by-hand')
        }
        if (run.match) span.classList.add('cm-search-match')
        if (run.match === 'current') span.classList.add('cm-search-current')
        add(span)
      }
    }
  }

  /** The tools stand in the space over the passage, and stay in sight while it is longer than the view. */
  private rail(view: EditorView): HTMLElement {
    const rail = el('div', 'cm-passage-rail')
    const bar = rail.appendChild(el('div', 'k-popover k-bar k-bar-flat'))
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', this.config.tools!.labels.tools)
    let group = bar.appendChild(el('div', 'k-bar-group'))
    this.look.tools.forEach(({ id, label, icon: name, disabled, apart, named }, i) => {
      if (apart && i > 0) group = bar.appendChild(el('div', 'k-bar-group'))
      const act = (): void => {
        const hadFocus = document.activeElement === tool
        runPassageTool(view, id, tool)
        if (id === 'copy') sayCopied(tool, this.config.tools!.labels)
        // What goes into the text takes the writer there.
        if (!hadFocus || id === 'copy' || id === 'sort' || this.config.beside) return
        // The passage was drawn anew: the focus goes to the same tool of it, or into the text.
        const again = view.contentDOM.querySelector<HTMLElement>(
          `.cm-passage.chosen [data-tool="${id}"]:not(:disabled)`,
        )
        if (again) again.focus()
        else if (
          !view.contentDOM.querySelector('.cm-excerpt-form')?.contains(document.activeElement)
        )
          view.focus()
      }
      const tool = named ? button(label, act, 'k-button-primary') : iconButton(name, label, act)
      if (named) tool.addEventListener('mousedown', (event) => event.preventDefault())
      if (id === 'sort') {
        tool.setAttribute('aria-haspopup', 'menu')
        tool.append(icon(name, 14))
      }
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
    return 16 + pictures + Math.ceil(length / 90) * 24
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** The pieces of a run: a new one begins with each paragraph, and where the chosen words begin and end. */
function cutAt(
  run: string,
  at: number,
  picked: { from: number; to: number } | null,
): { text: string; isPicked: boolean; isNew: boolean }[] {
  const out: { text: string; isPicked: boolean; isNew: boolean }[] = []
  let start = at
  run.split('\n\n').forEach((text, i) => {
    const edges = [0, text.length]
    for (const edge of picked ? [picked.from, picked.to] : [])
      if (edge > start && edge < start + text.length) edges.push(edge - start)
    edges.sort((a, b) => a - b)
    for (let n = 0; n + 1 < edges.length; n += 1) {
      const from = start + edges[n]!
      const isPicked = picked !== null && picked.from <= from && from < picked.to
      out.push({ text: text.slice(edges[n], edges[n + 1]), isPicked, isNew: i > 0 && n === 0 })
    }
    start += text.length + 2
  })
  return out
}

/** The symbol of the tool says for a moment that something is on the clipboard. */
function sayCopied(tool: HTMLElement, labels: { copy: string; copied: string }): void {
  const say = (name: 'check' | 'copy', label: string): void => {
    tool.replaceChildren(icon(name, 16))
    tool.title = label
    tool.setAttribute('aria-label', label)
  }
  say('check', labels.copied)
  setTimeout(() => say('copy', labels.copy), 1600)
}

/** Where a passage's element stands now: it may have moved since it was made. */
function blockAt(view: EditorView, root: HTMLElement): Block | undefined {
  const at = view.posAtDOM(root)
  return layoutOf(view.state)?.blocks.find((one) => one.coverFrom <= at && at <= one.coverTo)
}

interface HeadLook {
  title: string
  reference: readonly Piece[]
  /** What stands under them while the excerpt is worked on; it has an element of its own. */
  overview: HTMLElement | null
  /** The fields of a passage that is typed in. */
  form: ExcerptForm | null
}

/** What stands over an excerpt: its work, and what there is of it. */
export class ExcerptHead extends WidgetType {
  constructor(private readonly look: HeadLook) {
    super()
  }

  override eq({ look }: ExcerptHead): boolean {
    const { title, reference, overview, form } = this.look
    return (
      look.title === title &&
      look.overview === overview &&
      look.form === form &&
      JSON.stringify(look.reference) === JSON.stringify(reference)
    )
  }

  override toDOM(): HTMLElement {
    const { title, reference, overview, form } = this.look
    const root = el('div', 'cm-excerpt-head')
    const heading = root.appendChild(el('div', 'cm-excerpt-title', title))
    heading.setAttribute('role', 'heading')
    heading.setAttribute('aria-level', '1')
    if (reference.length > 0) {
      const line = root.appendChild(el('div', 'cm-excerpt-reference'))
      for (const { text, italic } of reference) line.append(el(italic ? 'em' : 'span', '', text))
    }
    if (overview) root.append(overview)
    if (form) root.append(form.dom)
    return root
  }

  override get estimatedHeight(): number {
    return 160
  }

  override ignoreEvent(): boolean {
    return true
  }
}

/** It is narrower where the excerpt stands beside a sheet (`excerpts.css`). */
const GUTTER = '(var(--excerpt-gutter, calc(var(--sp-32) * 2 + var(--sp-12))))'

/** The look of an excerpt, from design tokens only. */
const theme = EditorView.theme({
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
  // A source is set smaller than what the writer says of it, as a long quotation in a book is.
  '&.cm-excerpt': {
    '--text-passage': 'calc(var(--text-writing) * 0.87)',
    '--line-note': 'calc(var(--text-writing) * var(--line-writing))',
  },
  '.cm-passage-body, .cm-excerpt-field': {
    '--text-writing': 'var(--text-passage)',
    '--line-writing': '1.55',
    fontSize: 'var(--text-writing)',
    lineHeight: 'var(--line-writing)',
  },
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
  // Its words can be chosen, as those of a text.
  '.cm-passage p': { margin: '0', cursor: 'text' },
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
  // A description is the writer's text, right over the passage; the rule beside both is one.
  '.cm-line.cm-passage-note': { position: 'relative' },
  '.cm-line.cm-passage-note::before': {
    content: '""',
    position: 'absolute',
    top: '0',
    bottom: '0',
    left: 'calc(-1 * var(--sp-12) - 1px)',
    width: '2px',
    backgroundColor: 'var(--color-separator)',
  },
  '.cm-line.cm-passage-note.chosen::before, .cm-line.cm-passage-note.writing::before': {
    backgroundColor: 'var(--color-accent)',
  },
  // A note that is written in has the ground of what is worked on, as every field in the text.
  '.cm-line.cm-passage-note, .cm-line.cm-note-slot, .cm-passage-hint': { isolation: 'isolate' },
  '&.cm-focused .cm-line.cm-passage-note.writing::after, &.cm-focused .cm-line.cm-note-describe.cm-note-here::after, &.cm-focused .cm-passage-hint.writing::after':
    {
      content: '""',
      position: 'absolute',
      zIndex: '-1',
      inset: '0 calc(-1 * var(--sp-4))',
      borderRadius: 'var(--r-sm)',
      backgroundColor: 'var(--color-selection)',
    },
  '&.cm-focused .cm-line.cm-passage-note.writing.first::after': {
    top: 'calc(var(--control-sm) + var(--sp-8))',
  },
  '&.cm-focused.cm-sheet-passages .cm-line.cm-passage-note.writing.first::after': {
    top: 'var(--sp-24)',
  },
  '.cm-passage.described': { paddingTop: 'var(--sp-8)' },
  '.cm-passage.described .cm-passage-body::before': { top: 'calc(-1 * var(--sp-8) - 1px)' },
  // The tools of the passage have their room over it.
  '.cm-line.cm-passage-note.first': { paddingTop: 'calc(var(--control-sm) + var(--sp-8))' },
  '.cm-line.cm-passage-note.first::before': { top: 'calc(var(--control-sm) + var(--sp-12))' },
  '.cm-passage-hint': {
    position: 'absolute',
    top: 'calc(-1 * var(--control-sm) + var(--sp-4))',
    right: '0',
    left: '0',
    color: 'var(--color-label-tertiary)',
    cursor: 'text',
    lineHeight: 'var(--control-sm)',
  },
  // The passage is what is chosen, so the caret over it is drawn here.
  '&.cm-focused .cm-passage-hint.writing::before': {
    content: '""',
    position: 'absolute',
    top: '10%',
    bottom: '10%',
    left: '0',
    borderLeft: '1px solid var(--color-label)',
    animation: 'cm-prompt-caret 1.2s steps(1) infinite',
  },
  // The rule goes on beside what a description would be written on.
  '.cm-passage.hinted .cm-passage-body::before': { top: 'calc(-1 * var(--control-sm))' },
  '.cm-line.cm-note-slot:not(.cm-note-intro):has(+ .cm-passage.hinted)::before': {
    visibility: 'hidden',
  },
  // Its description and its tools have their room over a passage, whatever stands there.
  '.cm-passage.under-text': { paddingTop: 'calc(var(--control-sm) + var(--sp-12))' },
  '.cm-passage.under-text > .cm-passage-hint, .cm-passage.under-text > .cm-passage-rail': {
    top: 'var(--sp-8)',
  },
  // Words under a passage that are not its own stand as far from it as from the next one.
  '.cm-passage.before-text': { paddingBottom: 'calc(var(--sp-32) + var(--sp-8))' },
  // In a sheet of the writer's the gap between two paragraphs is part of that room.
  '&.cm-sheet-passages': { '--excerpt-gutter': '136px' },
  '&.cm-sheet-passages .cm-passage': { paddingBottom: 'var(--sp-16)' },
  '&.cm-sheet-passages .cm-line.cm-passage-note.first': { paddingTop: 'var(--sp-24)' },
  '&.cm-sheet-passages .cm-line.cm-passage-note.first::before': { top: 'var(--sp-24)' },
  '&.cm-sheet-passages .cm-passage.under-text': { paddingTop: 'var(--sp-24)' },
  // Over a description they begin in the gap above it, and end where its words begin.
  '&.cm-sheet-passages .cm-passage.described > .cm-passage-rail': {
    top: 'calc(-1 * var(--over, 0px) - var(--sp-4))',
  },
  '&.cm-sheet-passages .cm-passage.under-text > .cm-passage-hint, &.cm-sheet-passages .cm-passage.under-text > .cm-passage-rail':
    { top: '0' },
  '&.cm-sheet-passages .cm-passage-page': {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 'var(--sp-4)',
    boxSizing: 'border-box',
    paddingLeft: 'var(--sp-24)',
  },
  '.cm-passage-author': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-passage-number': {
    flex: 'none',
    padding: '0',
    border: '0',
    background: 'none',
    color: 'inherit',
    font: 'inherit',
  },
  'button.cm-passage-number:hover': { color: 'var(--color-accent)', textDecoration: 'underline' },
  '.cm-passage-grip': {
    position: 'absolute',
    top: '0',
    left: `calc(-1 * ${GUTTER})`,
    color: 'var(--color-label-tertiary)',
    cursor: 'grab',
  },
  // It stands at the first thing of the whole, which is the description.
  '.cm-passage.described .cm-passage-grip': {
    top: 'calc(-1 * var(--line-note) - var(--sp-4))',
  },
  '.cm-passage-grip:hover': { color: 'var(--color-label)' },
  '.cm-passage-grip svg': { verticalAlign: '-0.15em' },
  // While one is moved it is faint, and a line says where it will stand.
  '&.cm-moving .cm-content': { cursor: 'grabbing' },
  '&.cm-moving .cm-passage.chosen, &.cm-moving .cm-passage-note.chosen': { opacity: '0.35' },
  '.cm-passage-target': {
    position: 'absolute',
    zIndex: '3',
    height: '2px',
    borderRadius: '1px',
    backgroundColor: 'var(--color-accent)',
    pointerEvents: 'none',
  },
  // The free line says what it is for under the pointer and at the caret, and is empty otherwise.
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
export const excerptTheme: Extension = [theme, descriptionHeight]
