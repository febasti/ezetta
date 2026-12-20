import { Facet } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorSelection } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, TooltipView, ViewUpdate } from '@codemirror/view'
import type { TextEdit } from '@core/typst/figures'
import { findTargets, inBookOrder, placeAmong } from '@core/typst/targetSearch'
import {
  TARGET_KINDS,
  crossRefSource,
  isPart,
  labelEdit,
  labelsIn,
  newLabel,
  referenceText,
} from '@core/typst/targets'
import type { NumberedTarget, TargetKind } from '@core/typst/targets'
import { citePlace } from '../../editor/citeState'
import { el } from '../../editor/dom'
import { codeField } from '../../editor/codeState'
import { assetUrl, figureField, figureGridField } from '../../editor/figureState'
import { tableField } from '../../editor/tableState'
import { TARGET_ICONS, icon } from '../../editor/icons'
import { lineCard, onRelease, pointerPressed } from '../../editor/lineCard'
import type { LineCard } from '../../editor/lineCard'
import { showSourceFacet } from '../../editor/markup'
import { svgElement } from '../../editor/mathDraw'
import { mathConfig } from '../../editor/mathState'
import { centered, keepTab } from '../../editor/popover'
import {
  activeCrossRef,
  activeNewRef,
  activeRefField,
  closeRef,
  refConfig,
  refField,
  resolve,
} from '../../editor/refState'
import { scrollbar } from '../../ui/scrollbar'

export type RefTab = 'all' | TargetKind

/** Labels of the card, supplied by the editor (it has the i18n layer). */
export interface RefEditorLabels {
  editor: string
  search: string
  /** Nothing in the project can be referenced yet. */
  empty: string
  /** Nothing found for the words: `query`. */
  none: (query: string) => string
  /** Nothing found in this tab, but in others, which follow as links. */
  elsewhere: (tab: string, query: string) => string
  tabs: Record<RefTab, string>
  /** The line in the list where the writer is. */
  here: string
  /** The tag of the target the reference has now. */
  now: string
  /** Where the target is: in the open sheet, or in another one. */
  inSheet: string
  inOther: (sheet: string) => string
  goTo: string
  remove: string
  /** `{label}`: the reference points at something that no sheet has. */
  missing: string
  /** `{label}`: it points into a sheet outside the export. */
  excluded: string
  /** The reference could not be set up because the other sheet changed or could not be written. */
  failed: string
}

export const refLabelsFacet = Facet.define<RefEditorLabels, RefEditorLabels | undefined>({
  combine: (values) => values[0],
})

const TABS: readonly RefTab[] = ['all', ...TARGET_KINDS]
const MAX_FOUND = 60

/** Every label of the project and of the text, so a new one is free. */
export function takenLabels(view: EditorView): Set<string> {
  const taken = labelsIn(view.state.doc.toString())
  for (const target of view.state.field(refField).targets) if (target.label) taken.add(target.label)
  return taken
}

/**
 * Makes a reference to a target: gives the target its label if it has none, and returns the label
 * and the edit that writes the label (null if it has one already or lies in another sheet, which
 * is written to its file first). Null when the label could not be made.
 */
export async function labelFor(
  view: EditorView,
  target: NumberedTarget,
): Promise<{ label: string; edit: TextEdit | null } | null> {
  if (target.label !== null) return { label: target.label, edit: null }
  const config = view.state.facet(refConfig)
  const taken = takenLabels(view)
  if (target.path === config.livePath) {
    const label = newLabel(target.kind, target.title, taken)
    return { label, edit: labelEdit(target, label) }
  }
  const label = await config.labelOther(target, taken)
  return label === null ? null : { label, edit: null }
}

/** The space a reference needs before it, after a word or a closing mark. */
const spaceBefore = (doc: string, at: number): string => {
  const before = doc[at - 1]
  return before !== undefined && !/[\s([{"„“‚‘-]/.test(before) ? ' ' : ''
}

/**
 * Writes the reference to a target into the text, as one step that undo takes back: at `at` for a
 * new one, in place of the old one when `replace` names it. The target's label is written too when
 * it had none.
 */
export async function writeReference(
  view: EditorView,
  target: NumberedTarget,
  where: { kind: 'new'; at: number } | { kind: 'replace'; from: number; to: number },
  failed: () => void,
): Promise<boolean> {
  const made = await labelFor(view, target)
  if (!made) {
    failed()
    return false
  }
  const doc = view.state.doc.toString()
  // The text may have changed while another sheet was written: the place moves with it.
  const state = view.state
  const changes: TextEdit[] = []
  let end: number
  if (where.kind === 'new') {
    const insert = spaceBefore(doc, where.at) + crossRefSource(made.label, doc.slice(where.at))
    changes.push({ from: where.at, to: where.at, insert })
    end = where.at
  } else {
    const old = activeCrossRef(state)
    const supplement = old && old.from === where.from ? old.supplement : null
    const insert =
      supplement !== null
        ? `@${made.label}[${supplement}]`
        : crossRefSource(made.label, doc.slice(where.to))
    changes.push({ from: where.from, to: where.to, insert })
    end = where.to
  }
  if (made.edit) changes.push(made.edit)
  const mapped = state.changes(changes)
  view.dispatch({
    changes: mapped,
    selection: EditorSelection.cursor(mapped.mapPos(end, 1)),
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}

type Model = { kind: 'new'; at: number } | { kind: 'ref'; from: number; to: number; label: string }

/** A target as the card lists it. */
interface Entry {
  target: NumberedTarget
  /** What the reference prints: "Abbildung 3". */
  text: string
  title: string
  /** The sheet's name. */
  sheet: string
  kind: TargetKind
  /** The chapter it stands in, as "8 Abbildungen, Tabellen und Formeln", or ''. */
  chapter: string
}

/**
 * The card of a cross-reference: a field, a tab for each kind of target, and the list. Under "Alle"
 * and without words the list is the book's table of contents, every chapter open, with a line where
 * the writer is; a tab of one kind lists that kind under the chapters it stands in. Words search
 * the targets of the tab by what they print, their heading or caption and their sheet. Enter or a
 * click writes the reference, at the place for a new one and in place of the old one for a
 * reference that is open; a target without a label gets one then.
 */
class RefCard implements LineCard {
  readonly dom = el('div', 'cm-card cm-ref-card')
  private readonly head = el('div', 'cm-ref-head')
  private readonly chosen = el('span', 'cm-ref-chosen')
  private readonly field = el('input', 'cm-ref-field')
  private readonly tabs = el('div', 'cm-ref-tabs')
  private readonly list = el('div', 'cm-ref-list')
  private readonly note = el('div', 'cm-ref-note')
  private readonly foot = el('div', 'cm-ref-foot')
  private readonly bar: ReturnType<typeof scrollbar>
  private tab: RefTab = 'all'
  private active = -1
  private rows: Entry[] = []
  private armed = false
  private busy = false
  private destroyed = false
  /** The book's targets and the writer's place among them, made when the targets change. */
  private book: {
    entries: Entry[]
    here: number
    made: readonly [readonly NumberedTarget[], object, number]
  } | null = null

  constructor(
    private readonly view: EditorView,
    private readonly labels: RefEditorLabels,
    private readonly resized: () => void,
  ) {
    const { dom, field, list, tabs } = this
    dom.setAttribute('role', 'dialog')
    dom.setAttribute('aria-label', labels.editor)
    field.type = 'text'
    field.spellcheck = false
    field.setAttribute('role', 'combobox')
    field.setAttribute('aria-expanded', 'true')
    field.setAttribute('aria-controls', 'cm-ref-list')
    field.setAttribute('autocomplete', 'off')
    field.setAttribute('aria-label', labels.search)
    tabs.setAttribute('role', 'tablist')
    list.id = 'cm-ref-list'
    list.setAttribute('role', 'listbox')
    this.bar = scrollbar(list)
    this.head.append(this.chosen, field)
    dom.append(this.head, tabs, list, this.note, this.foot)
    this.note.hidden = true
    this.listen()
    this.draw(true)
  }

  private get config() {
    return this.view.state.facet(refConfig)
  }
  private model(): Model {
    const ref = activeCrossRef(this.view.state)
    if (ref) return { kind: 'ref', from: ref.from, to: ref.to, label: ref.label }
    return { kind: 'new', at: activeNewRef(this.view.state) ?? this.view.state.selection.main.to }
  }
  private query(): string {
    return this.field.value.trim()
  }

  /** The targets in book order, with the writer's place among them. */
  private bookNow(): { entries: Entry[]; here: number } {
    const index = this.view.state.field(refField)
    const config = this.config
    const model = this.model()
    const at = model.kind === 'new' ? model.at : model.from
    const made = [index.targets, config, at] as const
    if (this.book?.made.every((value, i) => value === made[i])) return this.book
    const paths = config.sheets.map((sheet) => sheet.path)
    const sorted = inBookOrder(
      index.targets.filter((t) => t.inExport),
      paths,
    )
    let chapter = ''
    const entries = sorted.map((target): Entry => {
      const text = referenceText(target, config.supplements)
      if (target.kind === 'sec' && target.level === 1)
        chapter = `${target.number ? `${target.number} ` : ''}${target.title}`
      return {
        target,
        text,
        title: target.title,
        sheet: config.sheetName(target.path),
        kind: target.kind,
        chapter,
      }
    })
    const here =
      config.livePath === null
        ? -1
        : placeAmong(
            entries.map((e) => e.target),
            paths,
            config.livePath,
            at,
          )
    this.book = { entries, here, made }
    return this.book
  }

  private current(): NumberedTarget | undefined {
    const model = this.model()
    if (model.kind !== 'ref') return undefined
    const resolved = resolve(this.view.state.field(refField), model.label)
    return resolved.state === 'missing' ? undefined : resolved.target
  }

  // --- keys and buttons

  private listen(): void {
    const { dom, field, view } = this
    field.addEventListener('input', () => {
      this.armed = false
      this.active = this.query() ? 0 : -1
      this.draw(this.query() === '')
    })
    field.addEventListener('keydown', (event) => this.key(event))
    dom.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        this.leave()
      }
      // Nothing typed here is for the text under it.
      event.stopPropagation()
    })
    dom.addEventListener('mousedown', (event) => event.stopPropagation())
    dom.addEventListener('focusout', (event) => {
      const next = event.relatedTarget as Node | null
      if (next && dom.contains(next)) return
      const opening = view.state.field(activeRefField)?.opening
      const done = (): void => {
        if (this.destroyed || view.state.field(activeRefField)?.opening !== opening) return
        if (!dom.contains(document.activeElement)) closeRef(view)
      }
      // A press in the text: the lines come back together when it is done.
      queueMicrotask(() => (pointerPressed() ? onRelease(done) : done()))
    })
    keepTab(dom)
  }

  private key(event: KeyboardEvent): void {
    const { rows } = this
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const down = event.key === 'ArrowDown'
      if (rows.length === 0) return
      if (this.active < 0) {
        // From the writer's place: down is the target after it, up the one before.
        const here = this.hereRow()
        this.active = Math.max(0, Math.min(rows.length - 1, down ? here : here - 1))
      } else this.active = Math.max(0, Math.min(rows.length - 1, this.active + (down ? 1 : -1)))
      this.drawActive(true)
    } else if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      const at = TABS.indexOf(this.tab)
      this.setTab(TABS[(at + (event.shiftKey ? TABS.length - 1 : 1)) % TABS.length]!)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[this.active]
      if (row) void this.choose(row.target)
      else if (!this.query()) this.leave()
    } else if (event.key === 'Escape' && this.query()) {
      event.preventDefault()
      event.stopPropagation()
      this.field.value = ''
      this.active = -1
      this.draw(true)
    } else if (event.key === 'Backspace' && this.field.value === '' && this.current()) {
      // The reference goes with a second press, as a chosen work of a citation does.
      event.preventDefault()
      if (this.armed) this.remove()
      else {
        this.armed = true
        this.chosen.classList.add('armed')
      }
    } else if (this.armed) {
      this.armed = false
      this.chosen.classList.remove('armed')
    }
  }

  private setTab(tab: RefTab): void {
    this.tab = tab
    this.active = this.query() ? 0 : -1
    this.draw(true)
  }

  /** Done with a key: the caret goes behind the reference that was open, where the writing goes on. */
  private leave(): void {
    const { view } = this
    const open = activeCrossRef(view.state)
    if (open) view.dispatch({ selection: { anchor: open.to }, scrollIntoView: true })
    closeRef(view)
    view.focus()
  }

  private remove(): void {
    const { view } = this
    const model = this.model()
    if (model.kind !== 'ref') return
    view.dispatch({
      changes: { from: model.from, to: model.to, insert: '' },
      userEvent: 'delete',
    })
    closeRef(view)
    view.focus()
  }

  private goTo(): void {
    const { view } = this
    const target = this.current()
    if (!target) return
    closeRef(view)
    this.config.goTo(view, target.path, target.at)
  }

  private async choose(target: NumberedTarget): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const { view } = this
      const model = this.model()
      const where =
        model.kind === 'new'
          ? ({ kind: 'new', at: model.at } as const)
          : ({ kind: 'replace', from: model.from, to: model.to } as const)
      const done = await writeReference(view, target, where, () => {
        this.note.textContent = this.labels.failed
        this.note.hidden = false
        this.resized()
      })
      if (done) {
        closeRef(view)
        view.focus()
      }
    } finally {
      this.busy = false
    }
  }

  focus(): void {
    this.field.focus({ preventScroll: true })
    // Only now is the list in the page, with a height to scroll in.
    this.toHere()
  }

  /** The list shows the writer's place in its middle (or the target there is now), or its start. */
  private toHere(): void {
    const { list } = this
    const mark = this.query() ? null : list.querySelector<HTMLElement>('.cm-ref-here, .now')
    list.scrollTop = mark ? mark.offsetTop - list.clientHeight / 2 + mark.offsetHeight : 0
  }
  update(update: ViewUpdate): void {
    if (
      update.docChanged ||
      update.startState.field(refField) !== update.state.field(refField) ||
      update.startState.facet(refConfig) !== update.state.facet(refConfig)
    )
      this.draw(false)
  }
  destroy(): void {
    this.destroyed = true
    this.bar.destroy()
    this.dom.remove()
  }

  // --- drawing

  /** The entries of the tab, or what the words found among them. */
  private found(query: string, tab: RefTab): Entry[] {
    const { entries, here } = this.bookNow()
    const near = (_: Entry, index: number): number => (here < 0 ? index : Math.abs(index - here))
    return findTargets(entries, query, tab, near)
  }

  private hereRow(): number {
    const { entries, here } = this.bookNow()
    const after = entries[here]
    const at = after ? this.rows.indexOf(after) : -1
    if (at >= 0) return at
    // The first row of the tab after the writer's place.
    const later = this.rows.findIndex((row) => entries.indexOf(row) >= here)
    return later < 0 ? this.rows.length : later
  }

  private draw(scrollToHere: boolean): void {
    if (this.destroyed) return
    const { labels, list } = this
    const query = this.query()
    const { entries, here } = this.bookNow()
    const current = this.current()
    this.drawTabs(query)
    const out: HTMLElement[] = []
    if (query) {
      this.rows = this.found(query, this.tab).slice(0, MAX_FOUND)
      this.rows.forEach((entry, i) => out.push(this.row(entry, i, query, true, current)))
      if (this.rows.length === 0) out.push(this.nothing(query))
    } else {
      this.rows = []
      const mine = entries[here]?.chapter ?? entries.at(-1)?.chapter ?? ''
      let chapter: string | null = null
      let pending = here >= 0
      const placeHere = (): void => {
        out.push(el('div', 'cm-ref-here', labels.here))
        pending = false
      }
      entries.forEach((entry, index) => {
        if (this.tab !== 'all' && entry.kind !== this.tab) return
        const reached = pending && index >= here
        // In a tab of one kind the writer's place stands in its chapter, or between two.
        if (reached && this.tab !== 'all' && entry.chapter !== mine) placeHere()
        if (this.tab !== 'all' && entry.kind !== 'sec' && entry.chapter !== chapter) {
          chapter = entry.chapter
          if (chapter) out.push(el('div', 'cm-ref-chapter', chapter))
        }
        if (pending && index >= here) placeHere()
        out.push(this.row(entry, this.rows.length, '', this.tab === 'sec', current))
        this.rows.push(entry)
      })
      if (pending && this.rows.length > 0) placeHere()
      if (entries.length === 0) out.push(el('div', 'cm-ref-none', labels.empty))
    }
    if (this.active >= this.rows.length) this.active = this.rows.length - 1
    const top = list.scrollTop
    list.replaceChildren(...out)
    list.scrollTop = top
    this.drawActive(false)
    if (scrollToHere) this.toHere()
    this.drawHead(current)
    this.drawFoot(current)
    this.resized()
  }

  private drawTabs(query: string): void {
    const { labels, tabs } = this
    const { entries } = this.bookNow()
    tabs.replaceChildren(
      ...TABS.map((tab) => {
        const count = query
          ? this.found(query, tab).length
          : entries.filter((e) => tab === 'all' || e.kind === tab).length
        const button = el('button', 'cm-ref-tab')
        button.type = 'button'
        button.tabIndex = -1
        button.setAttribute('role', 'tab')
        button.setAttribute('aria-selected', String(tab === this.tab))
        button.classList.toggle('empty', count === 0)
        if (tab !== 'all') button.append(icon(TARGET_ICONS[tab], 14))
        button.append(el('span', 'name', labels.tabs[tab]))
        if (tab !== 'all' || query) button.append(el('span', 'count', String(count)))
        button.addEventListener('mousedown', (event) => event.preventDefault())
        button.addEventListener('click', () => this.setTab(tab))
        return button
      }),
    )
  }

  /** Nothing in this tab: where there is something, as links. */
  private nothing(query: string): HTMLElement {
    const { labels } = this
    const box = el('div', 'cm-ref-none')
    const elsewhere =
      this.tab === 'all'
        ? []
        : TABS.filter((tab) => tab !== 'all' && tab !== this.tab).flatMap((tab) => {
            const count = this.found(query, tab).length
            return count > 0 ? [{ tab, count }] : []
          })
    if (elsewhere.length === 0) {
      box.textContent = this.view.state.field(refField).targets.some((t) => t.inExport)
        ? labels.none(query)
        : labels.empty
      return box
    }
    box.append(labels.elsewhere(labels.tabs[this.tab], query), ' ')
    elsewhere.forEach(({ tab, count }, i) => {
      if (i > 0) box.append(', ')
      const link = el('button', 'cm-ref-link', `${labels.tabs[tab]} (${count})`)
      link.type = 'button'
      link.addEventListener('mousedown', (event) => event.preventDefault())
      link.addEventListener('click', () => this.setTab(tab))
      box.append(link)
    })
    return box
  }

  private row(
    entry: Entry,
    index: number,
    query: string,
    flat: boolean,
    current: NumberedTarget | undefined,
  ): HTMLElement {
    const { target } = entry
    const row = el('div', `cm-ref-row k-${target.kind}`)
    row.id = `cm-ref-row-${index}`
    row.setAttribute('role', 'option')
    if (current === target) {
      row.classList.add('now')
      row.setAttribute('aria-current', 'true')
    }
    if (target.kind === 'sec') {
      row.classList.add(`l${Math.min(target.level, 3)}`)
      row.append(el('span', 'num', target.number), marked(entry.title, query, 'title'))
    } else {
      if (isPart(target)) row.classList.add('part')
      const words = el('span', 'what')
      words.append(el('span', 'name', entry.text))
      if (target.kind !== 'eq') words.append(marked(entry.title, query, 'title'))
      row.append(this.picture(target), words)
    }
    // What a search found is told where it stands; what stands in its place in the book needs not.
    if (flat && query) row.append(el('span', 'where', entry.chapter || entry.sheet))
    if (current === target) row.append(el('span', 'tag', this.labels.now))
    row.title = target.title
    row.addEventListener('mousedown', (event) => event.preventDefault())
    row.addEventListener('pointermove', () => {
      if (this.active === index) return
      this.active = index
      this.drawActive(false)
    })
    row.addEventListener('click', () => void this.choose(target))
    return row
  }

  /** What a target shows: a figure's picture, a formula as drawn, else its kind's symbol. */
  private picture(target: NumberedTarget): HTMLElement {
    const box = el('span', 'pic')
    const glyph = (): void => box.replaceChildren(icon(TARGET_ICONS[target.kind], 16))
    const url = target.image ? assetUrl(target.image) : null
    if (url) {
      const img = el('img')
      img.alt = ''
      img.loading = 'lazy'
      img.decoding = 'async'
      img.addEventListener('error', glyph)
      img.src = url
      box.append(img)
      return box
    }
    const service = this.view.state.facet(mathConfig).service
    if (target.kind === 'eq' && service) {
      const draw = (outcome: ReturnType<typeof service.peek>): boolean => {
        const svg = outcome?.ok ? svgElement(outcome, false) : null
        if (svg) box.replaceChildren(svg)
        return svg !== null
      }
      if (!draw(service.peek(target.title, true))) {
        glyph()
        void service.get(target.title, true).then((outcome) => !this.destroyed && draw(outcome))
      }
      box.classList.add('math')
      return box
    }
    glyph()
    return box
  }

  private drawActive(reveal: boolean): void {
    const { list, field, active } = this
    for (const row of list.querySelectorAll('.cm-ref-row')) {
      const on = row.id === `cm-ref-row-${active}`
      row.classList.toggle('active', on)
      row.setAttribute('aria-selected', String(on))
    }
    if (active >= 0) field.setAttribute('aria-activedescendant', `cm-ref-row-${active}`)
    else field.removeAttribute('aria-activedescendant')
    if (reveal) list.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  }

  private drawHead(current: NumberedTarget | undefined): void {
    const { chosen, field, labels } = this
    const shown = current !== undefined && field.value === ''
    chosen.hidden = !shown
    chosen.textContent = current ? referenceText(current, this.config.supplements) : ''
    chosen.classList.toggle('armed', this.armed)
    field.placeholder = shown ? '' : labels.search
  }

  /** The reference that is there: what it points at, the way to it, and the bin. */
  private drawFoot(current: NumberedTarget | undefined): void {
    const { foot, labels } = this
    const model = this.model()
    foot.hidden = model.kind !== 'ref' || this.query() !== ''
    if (model.kind !== 'ref') return
    const resolved = resolve(this.view.state.field(refField), model.label)
    const what = el('span', 'what')
    if (resolved.state === 'missing')
      what.append(el('span', 'warn', labels.missing.replace('{label}', model.label)))
    else if (resolved.state === 'excluded')
      what.append(el('span', 'warn', labels.excluded.replace('{label}', model.label)))
    else if (current) {
      if (current.kind === 'eq') what.append(this.picture(current))
      else what.append(el('i', '', current.title))
      const config = this.config
      what.append(
        el(
          'span',
          'where',
          current.path === config.livePath
            ? labels.inSheet
            : labels.inOther(config.sheetName(current.path)),
        ),
      )
    }
    const buttons: HTMLElement[] = []
    if (current) buttons.push(this.iconButton('arrow-up-right', labels.goTo, () => this.goTo()))
    buttons.push(this.iconButton('trash', labels.remove, () => this.remove()))
    foot.replaceChildren(what, ...buttons)
  }

  private iconButton(
    name: 'arrow-up-right' | 'trash',
    label: string,
    run: () => void,
  ): HTMLElement {
    const button = el('button', 'k-icon-button')
    button.type = 'button'
    button.title = label
    button.setAttribute('aria-label', label)
    button.append(icon(name, 16))
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', run)
    return button
  }
}

/** A text with the words of the query marked in it. */
function marked(text: string, query: string, className: string): HTMLElement {
  const out = el('span', className)
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1 && !/^\(?\d/.test(w))
  const lower = text.toLowerCase()
  let at = 0
  const spans: [number, number][] = []
  for (const word of words) {
    const found = lower.indexOf(word)
    if (found >= 0) spans.push([found, found + word.length])
  }
  spans.sort((a, b) => a[0] - b[0])
  for (const [from, to] of spans) {
    if (from < at) continue
    out.append(text.slice(at, from), el('mark', '', text.slice(from, to)))
    at = to
  }
  out.append(text.slice(at))
  return out
}

/**
 * True where the place is inside a block the editor draws as a whole (a table's cell, a caption):
 * its lines are not the text's, and no room can be made in them.
 */
function inBlock(state: EditorState, at: number): boolean {
  const inside = (from: number, to: number): boolean => from < at && at < to
  return (
    (state.field(tableField, false) ?? []).some((t) => inside(t.from, t.to)) ||
    (state.field(figureField, false) ?? []).some((f) => inside(f.from, f.to)) ||
    (state.field(figureGridField, false) ?? []).some((g) => inside(g.from, g.to)) ||
    (state.field(codeField, false) ?? []).some((c) => inside(c.outerFrom, c.outerTo))
  )
}

/** Where the reference is, or goes. */
function placeOf(state: EditorState): number | null {
  return activeNewRef(state) ?? activeCrossRef(state)?.from ?? null
}

/** The card lies under the line, unless there is no room to make there. */
function underLine(state: EditorState): boolean {
  if (state.facet(citePlace) !== 'line' || state.facet(showSourceFacet)) return false
  const at = placeOf(state)
  return at === null || !inBlock(state, at)
}

function roomFor(state: EditorState): { of: object; at: number; slot: boolean } | null {
  const active = state.field(activeRefField)
  if (!active || !underLine(state) || !state.facet(refLabelsFacet)) return null
  if (active.kind === 'new') return { of: active.opening, at: active.at, slot: true }
  const ref = activeCrossRef(state)
  return ref ? { of: active.opening, at: ref.to, slot: false } : null
}

/** The same card over the text, where no line can make room for it. */
function createRefWindow(view: EditorView): TooltipView {
  const card = new RefCard(view, view.state.facet(refLabelsFacet)!, () => view.requestMeasure())
  card.dom.classList.add('k-popover', 'window')
  return centered(view, {
    dom: card.dom,
    mount: () => card.focus(),
    update: (update) => card.update(update),
    destroy: () => card.destroy(),
  })
}

/** The card, shown while a reference is open or a new one is being chosen. */
export const refEditor: Extension = [
  activeRefField,
  lineCard({
    open: roomFor,
    create: (view, resized) => new RefCard(view, view.state.facet(refLabelsFacet)!, resized),
    anchor: '.cm-xref.away',
  }),
  showTooltip.compute([activeRefField, refField, showSourceFacet], (state) => {
    if (underLine(state) || !state.facet(refLabelsFacet)) return null
    const at = placeOf(state)
    return at === null ? null : { pos: at, above: false, arrow: false, create: createRefWindow }
  }),
]
