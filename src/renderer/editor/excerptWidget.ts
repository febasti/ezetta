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
import { choose, excerptField, layoutOf } from './excerptState'
import type { ExcerptConfig, ExcerptForm } from './excerptState'
import { askPlace, runPassageTool, togglePage } from './excerptTools'
import type { PassageTool } from './excerptTaken'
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
  /** Where it stands in the text already, for an excerpt beside a sheet. */
  use: { said: string; name: string } | null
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

  override toDOM(view: EditorView): HTMLElement {
    const { label, chosen, readOnly } = this.look
    const { form } = this
    const root = el('div', chosen ? 'cm-passage chosen' : 'cm-passage')
    if (this.look.use) root.classList.add('used')
    if (this.look.picked) root.classList.add('picked')
    root.setAttribute('role', 'group')
    root.setAttribute('aria-label', label)
    const body = root.appendChild(el('div', 'cm-passage-body'))
    body.append(...this.gutter(view, root))
    if (form?.kind !== 'wording' && form?.kind !== 'hand') this.drawWords(body)
    if (form) {
      form.dom.classList.toggle('in-words', form.kind !== 'page' && form.kind !== 'place')
      body.append(form.dom)
    }
    if (this.look.use) body.append(this.usedLine(view, root, this.look.use))
    if (this.look.tools.length > 0) root.append(this.rail(view))
    const { beside } = this.config
    if (!readOnly || beside)
      root.addEventListener('mousedown', (event) => {
        const target = event.target as Element
        if (event.button !== 0 || form?.dom.contains(target) || target.closest('button')) return
        event.preventDefault()
        const block = blockAt(view, root)
        // Beside a sheet the focus stays there, where the words go.
        if (block && beside) return pressPassage(view, root, block, event)
        if (block) choose(view, block)
        view.focus()
      })
    return root
  }

  /** Says that it stands in the text, and leads there. */
  private usedLine(
    view: EditorView,
    root: HTMLElement,
    { said, name }: { said: string; name: string },
  ): HTMLElement {
    const line = el('div', 'cm-passage-use')
    const link = el('button', 'cm-passage-link', name)
    link.type = 'button'
    link.addEventListener('mousedown', (event) => event.preventDefault())
    link.addEventListener('click', () => {
      const block = blockAt(view, root)
      if (block) this.config.beside?.openUse(block.passage)
    })
    line.append(icon('check', 14), `${said} `, link)
    return line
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
    const { words, label, picked } = this.look
    const { tools } = this.config
    let paragraph: HTMLElement | null = null
    /** Where in the words that are shown the next one stands (`shownText`). */
    let at = 0
    const add = (span: HTMLElement): void => {
      paragraph ??= body.appendChild(el('p', ''))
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
        runPassageTool(view, id)
        if (id === 'copy') sayCopied(tool, this.config.tools!.labels)
        // What goes into the text takes the writer there.
        if (!hadFocus || id === 'copy' || this.config.beside) return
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
