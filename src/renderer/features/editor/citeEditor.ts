import { syntaxTree } from '@codemirror/language'
import { Annotation, Facet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range, TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, runScopeHandlers, showTooltip, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, PluginValue, TooltipView, ViewUpdate } from '@codemirror/view'
import type { BibEntry } from '@core/bib/bibtex'
import { authorText, chipText, entryDetail, shortFormName, yearText } from '@core/bib/cite'
import { isSomebody, searchWorks } from '@core/bib/search'
import { afterText, placeText } from '@core/cite/compose'
import { lineOf, partsOf, workSign } from '@core/cite/line'
import type { LinePart, LineWork } from '@core/cite/line'
import { kindWord, LOCATOR_KINDS } from '@core/cite/locator'
import type { LocatorKind } from '@core/cite/locator'
import {
  checkSource,
  citationGroups,
  firstInGroup,
  groupExtent,
  groupForm,
  groupParts,
  insertCitations,
  insertMissing,
  isCitableKey,
  removeFromGroup,
  removeMissing,
  resolveMissing,
  scanCitations,
  writeGroup,
} from '@core/typst/citations'
import type { Citation, GroupPart, MissingCitation } from '@core/typst/citations'
import type { TextEdit } from '@core/typst/figures'
import { parseTypst } from '@core/typst/parser'
import { addSourceCitations, setAttribution } from '@core/typst/quotes'
import { drawnField, SlotWidget } from '../../editor/citeDrawn'
import {
  activeCiteField,
  activeGroup,
  activeMissing,
  activeNew,
  activeNewSource,
  citeConfig,
  citeField,
  citePlace,
  closeCite,
  closeCiteEffect,
  missingField,
  openCiteEffect,
  openNewCiteEffect,
} from '../../editor/citeState'
import { el } from '../../editor/dom'
import { icon } from '../../editor/icons'
import { showSourceFacet } from '../../editor/markup'
import { centered, keepTab } from '../../editor/popover'
import { quoteField } from '../../editor/quoteState'
import { scrollbar } from '../../ui/scrollbar'
import { menuState, popupContextMenu } from '../../lib/menu.svelte'
import { CiteLine } from './citeLine'

/** Labels of the citation editor, supplied by the editor (it has the i18n layer). */
export interface CiteEditorLabels {
  editor: string
  /** The line of words and works. */
  line: string
  /** What the empty line of a new citation asks for, and the place of a work being replaced. */
  first: string
  other: string
  /** What can be typed where the caret is, in a citation without a work and in one with some. */
  hintFirst: string
  hintMore: string
  notFound: string
  recent: string
  resultsEmpty: string
  resultsNone: (query: string) => string
  /** At the end of a row: the work is in the citation already, or would take another one's place. */
  here: string
  instead: (work: string) => string
  count: (count: number) => string
  missingRow: string
  missingRowDetail: string
  /** The other way round: a place marked so that needs no citation after all. */
  unmarkRow: string
  unmarkRowDetail: string
  place: string
  kind: string
  kinds: Record<LocatorKind, string>
  form: string
  forms: Record<'normal' | 'prose' | 'year' | 'author' | 'none', string>
  check: string
  checkNote: string
  checkNotePlaceholder: string
  remove: string
  /** How many entries could not be read. */
  problems: (count: number) => string
}

export const citeLabelsFacet = Facet.define<CiteEditorLabels, CiteEditorLabels | undefined>({
  combine: (values) => values[0],
})

const FORMS = ['normal', 'prose', 'author', 'year', 'none'] as const
type Form = (typeof FORMS)[number]
const MAX_RESULTS = 60
/** Works that are offered before anything is typed: the ones cited last. */
const MAX_RECENT = 5

type Model =
  | { kind: 'new'; at: number; attributionOf?: number }
  | { kind: 'group'; members: Citation[] }
  | { kind: 'marker'; marker: MissingCitation }

/** A work of the line, by its sign: what the sheet says of it beside its place and its words. */
interface Held {
  key: string
  form: string | null
  extra: readonly string[]
  /** The mark to check it, as it is written behind it; empty without one. */
  check: string
}

type Row =
  { kind: 'work'; entry: BibEntry; here: boolean } | { kind: 'missing' } | { kind: 'unmark' }

/** A change of the sheet that the card made: the line has it already. */
const fromCard = Annotation.define<boolean>()

/** The smallest edit that turns the text of `edit`'s range into its insert. */
function trimmed(doc: string, edit: TextEdit): TextEdit {
  const old = doc.slice(edit.from, edit.to)
  let start = 0
  const shorter = Math.min(old.length, edit.insert.length)
  while (start < shorter && old[start] === edit.insert[start]) start += 1
  let end = 0
  while (
    end < shorter - start &&
    old[old.length - 1 - end] === edit.insert[edit.insert.length - 1 - end]
  )
    end += 1
  return {
    from: edit.from + start,
    to: edit.to - end,
    insert: edit.insert.slice(start, edit.insert.length - end),
  }
}

/**
 * The card a citation is composed in, for one that is in the text and for a new one.
 *
 * Its line holds the citation as text: words, and the works as chips (`citeLine.ts`). What is typed
 * looks for works, and is one only when the writer takes it from the list; everything else stays
 * the words it is. The row under the line is about the work the caret is at, and what is said at
 * the line's end (the form) about the whole citation.
 *
 * Every change goes into the sheet at once as a normal transaction, so nothing is lost with the
 * card and there is one undo history. A citation without a work yet is only here.
 */
class CiteCard {
  readonly dom = el('div', 'cm-cite-card')
  private readonly lineHost = el('div', 'cm-cite-line')
  private readonly line: CiteLine
  private readonly formButton = el('button', 'k-button k-button-plain cm-cite-form')
  private readonly list = el('div', 'cm-cite-results')
  private readonly foot = el('div', 'cm-cite-foot')
  private readonly reference = el('div', 'cm-cite-reference')
  private readonly note = el('input', 'k-field cm-cite-note')
  private readonly check = el('button', 'k-icon-button cm-cite-check')
  private readonly remove = el('button', 'k-icon-button')
  private readonly problems = el('div', 'cm-cite-problems')
  private readonly bar: ReturnType<typeof scrollbar>

  private readonly works = new Map<string, Held>()
  private nextSign = 0
  private rows: Row[] = []
  private rowsKey = ''
  private active = -1
  /** The list keeps the height it had at first, as long as one thing is looked for. */
  private listHeight = 0
  /** The form of a citation that is not in the sheet yet. */
  private newForm: string | null = null
  /** The work the row under the line is about. */
  private current: LineWork | null = null
  private adopting = false
  private destroyed = false

  constructor(
    private readonly view: EditorView,
    private readonly labels: CiteEditorLabels,
    /** The card has another height. */
    private readonly resized: () => void,
  ) {
    this.dom.setAttribute('role', 'dialog')
    this.dom.setAttribute('aria-label', labels.editor)
    const button = (target: HTMLButtonElement, name: string): void => {
      target.type = 'button'
      target.title = name
      target.setAttribute('aria-label', name)
      // The caret stays in the line.
      target.addEventListener('mousedown', (event) => event.preventDefault())
    }
    button(this.check, labels.check)
    this.check.append(icon('flag', 16, 'off'), icon('flag-filled', 16, 'on'))
    button(this.remove, labels.remove)
    this.remove.append(icon('trash', 16))
    button(this.formButton, labels.form)
    this.note.type = 'text'
    this.note.placeholder = labels.checkNotePlaceholder
    this.note.setAttribute('autocomplete', 'off')
    this.note.setAttribute('aria-label', labels.checkNote)
    this.list.id = 'cm-cite-results'
    this.list.setAttribute('role', 'listbox')
    this.bar = scrollbar(this.list)
    this.foot.append(this.reference, this.note, this.check, this.remove)
    const head = el('div', 'cm-cite-head')
    head.append(this.formButton)
    this.dom.append(this.lineHost, head, this.foot, this.list, this.problems)

    this.line = new CiteLine(this.lineHost, {
      labels: {
        line: labels.line,
        place: labels.place,
        kind: labels.kind,
        first: labels.first,
        other: labels.other,
      },
      name: (sign) => this.nameOf(sign),
      plain: (sign) => this.isPassage(sign),
      checked: (sign) => (this.works.get(sign)?.check ?? '') !== '',
      inSentence: () => this.form() === 'prose',
      language: () => this.config.language,
      finds: (query) => searchWorks(this.citable(), query).length > 0,
      named: (word) => isSomebody(this.config.all(), word),
      changed: (text) => {
        if (this.adopting) return
        if (text) this.write()
        this.draw()
      },
      enter: () => this.enter(),
      escape: () => this.leave(),
      step: (by) => this.step(by),
      kinds: (work, anchor) => this.chooseKind(work, anchor),
      undo: (redo) => this.undo(redo),
    })
    this.listen()
    this.adopt()
    const at = this.startAt()
    if (at !== null) this.line.set(this.line.text(), at)
    this.draw()
  }

  private get config() {
    return this.view.state.facet(citeConfig)
  }
  private get doc(): string {
    return this.view.state.doc.toString()
  }
  private model(): Model {
    const { state } = this.view
    const at = activeNew(state)
    if (at !== null) {
      const attributionOf = activeNewSource(state)
      return attributionOf === null ? { kind: 'new', at } : { kind: 'new', at, attributionOf }
    }
    const members = activeGroup(state)
    if (members && members.length > 0) return { kind: 'group', members }
    const marker = activeMissing(state)
    return marker ? { kind: 'marker', marker } : { kind: 'new', at: state.selection.main.to }
  }
  private form(): string | null {
    const model = this.model()
    return model.kind === 'group' ? groupForm(model.members) : this.newForm
  }
  private entryOf(sign: string): BibEntry | undefined {
    return this.config.lookup(this.works.get(sign)?.key ?? '')
  }
  /** A work cited by a short form: its place is what its brackets hold, whatever it is. */
  private isPassage(sign: string): boolean {
    return this.entryOf(sign)?.shortForm !== undefined
  }
  private citable(): BibEntry[] {
    return this.config.all().filter((entry) => isCitableKey(entry.key))
  }
  private nameOf(sign: string): { text: string; found: boolean; key: string } {
    const key = this.works.get(sign)?.key ?? ''
    const entry = this.config.lookup(key)
    if (!entry) return { text: key, found: false, key }
    const { language } = this.config
    const form = this.form()
    const text =
      entry.shortForm !== undefined
        ? shortFormName(entry, language)
        : form === 'prose'
          ? `${authorText(entry, language)} (${yearText(entry, language)}`
          : chipText(entry, { language, form })
    return { text, found: true, key }
  }

  // --- between the line and the sheet

  private hold(work: Held): string {
    const sign = workSign(this.nextSign)
    this.nextSign += 1
    this.works.set(sign, work)
    return sign
  }
  private split = (sign: string, supplement: string | null) => {
    const passage = this.isPassage(sign)
    return { place: placeText(supplement, passage), after: afterText(supplement, passage) }
  }
  /** What the line says of the citation, as the sheet writes it. */
  private said(): LinePart[] {
    const replaced = this.line.replaced()
    // While a work is being replaced the sheet keeps it: what is typed only looks for another.
    if (replaced) return []
    const seek = this.line.seek()
    let text = this.line.text()
    // The @ that begins a search is no word of the citation.
    if (seek && text[seek.from] === '@') text = text.slice(0, seek.from) + text.slice(seek.from + 1)
    return partsOf(text, (sign) => this.isPassage(sign))
  }
  private asGroup(parts: readonly LinePart[], form: string | null): GroupPart[] {
    return parts.map((part) => {
      const work = this.works.get(part.sign)!
      return {
        key: work.key,
        supplement: part.supplement,
        form,
        extra: work.extra,
        check: work.check,
        before: part.before,
      }
    })
  }

  /** Writes what the line says into the sheet. */
  private write(): void {
    if (this.line.replaced()) return
    const model = this.model()
    const parts = this.said()
    if (model.kind !== 'group') {
      if (parts.length > 0) this.writeFirst(model, parts)
      return
    }
    if (parts.length === 0) {
      this.dispatch(this.withoutCitation(model.members, true))
      return
    }
    const doc = this.doc
    const extent = groupExtent(model.members)
    const edit = writeGroup(doc, extent, this.asGroup(parts, groupForm(model.members)))
    if (!edit) return
    const from = edit.from + firstInGroup(edit.insert)
    this.dispatch({
      changes: trimmed(doc, edit),
      effects: openCiteEffect.of({ from, focusAt: from, keep: true }),
    })
  }

  /** The first work of a new citation: from here on the sheet has it, with its words. */
  private writeFirst(model: Exclude<Model, { kind: 'group' }>, parts: LinePart[]): void {
    const doc = this.doc
    const form = this.newForm
    const options = { keys: [this.works.get(parts[0]!.sign)!.key], form }
    let edit: TextEdit | undefined
    let start: number
    if (model.kind === 'marker') {
      edit = resolveMissing(doc, model.marker, options)
      start = edit.from + (edit.insert.startsWith(' ') ? 1 : 0)
    } else if (model.attributionOf !== undefined) {
      // A block quote's source: written in its attribution, not in the quoted text.
      const quote = this.view.state.field(quoteField).find((q) => q.from === model.attributionOf)
      const added = quote && addSourceCitations(doc, quote, options)
      edit = added?.edit
      start = added?.start ?? 0
    } else {
      const { at } = model
      const tree = syntaxTree(this.view.state)
      edit = insertCitations({ doc, tree, from: at, to: at }, options).changes[0]
      start = at + (edit?.insert.startsWith(' ') ? 1 : 0)
      // Put in right before a word, it stands a space apart from it.
      if (edit && /[\p{L}\p{N}]/u.test(doc[at] ?? '') && !/[\p{L}\p{N}]/u.test(doc[at - 1] ?? ''))
        edit = { ...edit, insert: `${edit.insert} ` }
    }
    if (!edit) return
    // The words and the place, in the same step. A citation right beside it is one with it.
    const after = doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to)
    const groups = citationGroups(scanCitations(parseTypst(after), after), after)
    const group = groups.find((g) => g.some((citation) => citation.from === start))
    const at = group?.findIndex((citation) => citation.from === start) ?? -1
    if (!group || at < 0) return
    const all = groupParts(after, group)
    all.splice(at, 1, ...this.asGroup(parts, group.length > 1 ? groupForm(group) : form))
    const whole = writeGroup(after, groupExtent(group), all)
    const from = whole ? whole.from + firstInGroup(whole.insert) : group[0]!.from
    const { state } = this.view
    const first = state.changes(edit)
    this.dispatch({
      changes: whole ? first.compose(state.update({ changes: first }).state.changes(whole)) : first,
      effects: openCiteEffect.of({ from, focusAt: from, keep: true }),
    })
    if (group.length > 1) this.adopt()
  }

  private dispatch(spec: TransactionSpec): void {
    this.view.dispatch({ userEvent: 'input.type', annotations: fromCard.of(true), ...spec })
  }

  /**
   * Takes the citation out of the sheet. The card stays for another one at its place (`stay`), as
   * after Backspace, or is done.
   */
  private withoutCitation(members: Citation[], stay: boolean): TransactionSpec {
    const doc = this.doc
    const first = members[0]!
    const quote =
      first.attributionOf === undefined
        ? undefined
        : this.view.state.field(quoteField).find((q) => q.from === first.attributionOf)
    const { from, to } = groupExtent(members)
    const end = Math.max(to, members.at(-1)!.end)
    // A source with nothing left in it goes too, so no empty `attribution: []` stays behind.
    const emptied =
      quote?.attribution &&
      (
        doc.slice(quote.attribution.innerFrom, from) + doc.slice(end, quote.attribution.innerTo)
      ).trim() === ''
    const cleared = quote && emptied ? setAttribution(doc, quote, null) : null
    return {
      changes:
        cleared ??
        (members.length === 1 ? removeFromGroup(doc, members, 0) : { from, to: end, insert: '' }),
      effects: stay
        ? openNewCiteEffect.of({
            at: from,
            keep: true,
            ...(quote ? { attributionOf: quote.from } : {}),
          })
        : closeCiteEffect.of(null),
    }
  }

  /** Takes what the sheet has into the line, where the line says something else. */
  private adopt(): void {
    const model = this.model()
    if (model.kind !== 'group') {
      // The citation is gone from the sheet, or was never there: the line has only its words.
      if (this.works.size > 0 && this.said().length > 0) this.set('')
      return
    }
    const parts = groupParts(this.doc, model.members)
    const old = this.line.works().map((work) => work.sign)
    const signs = parts.map((part, i) => {
      const sign = old[i]
      const held = sign === undefined ? undefined : this.works.get(sign)
      if (!held || held.key !== part.key)
        return this.hold({ key: part.key, form: part.form, extra: part.extra, check: part.check })
      Object.assign(held, { form: part.form, extra: part.extra, check: part.check })
      return sign!
    })
    const wanted = parts.map((part, i) => ({
      sign: signs[i]!,
      supplement: part.supplement,
      before: part.before,
    }))
    const said = this.said()
    const same =
      said.length === wanted.length &&
      said.every(
        (part, i) =>
          part.sign === wanted[i]!.sign &&
          part.supplement === (wanted[i]!.supplement?.trim() || null) &&
          part.before === wanted[i]!.before,
      )
    if (same) this.redraw()
    else this.set(lineOf(wanted, this.split))
  }
  private set(text: string): void {
    this.adopting = true
    this.line.set(text)
    this.adopting = false
  }
  private redraw(): void {
    this.adopting = true
    this.line.redraw()
    this.adopting = false
  }

  /** Which work of the citation was pressed: that one is chosen when the card opens. */
  private startAt(): number | null {
    const active = this.view.state.field(activeCiteField)
    const model = this.model()
    if (active?.kind !== 'group' || model.kind !== 'group') return null
    return Math.max(
      model.members.findIndex((member) => member.from === active.focusAt),
      0,
    )
  }

  private lost(): boolean {
    const { state } = this.view
    return (
      state.field(activeCiteField)?.kind === 'group' && !activeGroup(state) && !activeMissing(state)
    )
  }

  /** The sheet changed, or what the card shows of the bibliography did. */
  update(update: ViewUpdate): void {
    const other = update.transactions.some((tr) => tr.docChanged && !tr.annotation(fromCard))
    if (other && this.lost()) {
      // The citation it was for is gone (an undo of its first work, a change from outside).
      queueMicrotask(() => !this.destroyed && this.lost() && closeCite(this.view))
      return
    }
    if (other) this.adopt()
    else if (update.startState.facet(citeConfig) !== update.state.facet(citeConfig)) this.redraw()
    else return
    this.draw()
  }

  // --- keys and buttons

  private listen(): void {
    const { dom, view, note } = this
    this.check.addEventListener('click', () => this.mark(this.checkOf() === null ? '' : null))
    note.addEventListener('input', () => this.mark(note.value))
    note.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      this.line.focus()
    })
    this.remove.addEventListener('click', () => this.takeOut())
    this.formButton.addEventListener('click', () => this.chooseForm())
    dom.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        this.leave()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        this.undo(event.shiftKey)
      }
      // Nothing typed here is for what the card stands in (a table, the card of a note).
      event.stopPropagation()
    })
    dom.addEventListener('mousedown', (event) => event.stopPropagation())
    dom.addEventListener('focusout', (event) => {
      const next = event.relatedTarget as Node | null
      if (next && dom.contains(next)) return
      const opening = view.state.field(activeCiteField)?.opening
      const done = (): void => {
        const active = view.state.field(activeCiteField)
        if (this.destroyed || active?.opening !== opening) return
        if (!dom.contains(document.activeElement) && menuState.current === null) closeCite(view)
      }
      // A press somewhere in the text: the lines come back together when it is done, so that it is
      // not a press and a move over what has moved.
      queueMicrotask(() => (pressed ? onRelease(done) : done()))
    })
    keepTab(dom)
  }

  focus(): void {
    this.line.focus()
  }
  destroy(): void {
    this.destroyed = true
    this.bar.destroy()
    this.line.destroy()
    this.dom.remove()
  }

  /** Undo is the sheet's, or what the sheet's own is (a note's goes on to the sheet it is in). */
  private undo(redo: boolean): void {
    const key = new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      shiftKey: redo,
      metaKey: /Mac/.test(navigator.platform),
      ctrlKey: !/Mac/.test(navigator.platform),
    })
    runScopeHandlers(this.view, key, 'editor')
  }

  private enter(): void {
    const row = this.rows[this.active]
    if (row) this.choose(row)
    // Words that look for a work which is not there: not yet done.
    else if (this.line.works().length === 0 && this.line.text().trim() !== '') return
    else this.leave()
  }
  private step(by: 1 | -1): void {
    if (this.list.hidden || this.rows.length === 0) return
    const { length } = this.rows
    this.active = this.active < 0 && by < 0 ? length - 1 : (this.active + by + length) % length
    this.drawRows()
  }

  /**
   * Done, by a key: the caret goes right behind the citation, where the writing goes on. It stood
   * wherever it was before the citation was pressed, maybe out of view. The source of a block quote
   * is drawn at the end of the quoted text, so it goes there.
   */
  private leave(): void {
    const { view } = this
    const model = this.model()
    let end: number | null = null
    if (model.kind === 'marker') end = model.marker.to
    else if (model.kind === 'group') {
      const last = model.members.at(-1)!
      const quote =
        last.attributionOf === undefined
          ? undefined
          : view.state.field(quoteField).find((q) => q.from === last.attributionOf)
      end = quote ? quote.closeFrom : Math.max(groupExtent(model.members).to, last.end)
    }
    view.dispatch({
      effects: closeCiteEffect.of(null),
      ...(end === null ? {} : { selection: { anchor: end }, scrollIntoView: true }),
    })
    view.focus()
  }

  private takeOut(): void {
    const { view, current } = this
    const model = this.model()
    if (!current) return
    if (this.line.works().length > 1) this.line.takeOut(current)
    else if (model.kind === 'group') {
      this.dispatch(this.withoutCitation(model.members, false))
      view.focus()
    }
  }

  private checkOf(): string | null {
    const check = this.current && this.works.get(this.current.sign)?.check
    return check ? (/^\/\*#check(?:: ([^]*))?\*\/$/.exec(check)?.[1] ?? '') : null
  }
  /** Marks the work to check later, with a note; null takes the mark off. */
  private mark(note: string | null): void {
    const { current } = this
    const held = current && this.works.get(current.sign)
    if (!held) return
    const before = held.check
    held.check = note === null ? '' : checkSource(note)
    this.write()
    this.redraw()
    this.draw()
    if (before === '') this.note.focus()
    else if (note === null) this.line.focus()
  }

  private chooseForm(): void {
    const { labels, formButton } = this
    const now = this.form() ?? 'normal'
    const works = this.line.works()
    // Passages alone have no author and no year to name: those forms are not offered.
    const passages = works.length > 0 && works.every((work) => this.isPassage(work.sign))
    const box = formButton.getBoundingClientRect()
    void popupContextMenu(
      Math.round(box.left),
      Math.round(box.bottom),
      FORMS.filter((form) => !passages || (form !== 'year' && form !== 'author')).map((form) => ({
        label: labels.forms[form],
        checked: form === now,
        onselect: () => this.setForm(form === 'normal' ? null : form),
      })),
      formButton,
    )
  }
  private setForm(form: string | null): void {
    const model = this.model()
    if (model.kind === 'group') {
      const edit = writeGroup(
        this.doc,
        groupExtent(model.members),
        groupParts(this.doc, model.members).map((part) => ({ ...part, form })),
      )
      if (edit) {
        const from = edit.from + firstInGroup(edit.insert)
        this.dispatch({
          changes: trimmed(this.doc, edit),
          effects: openCiteEffect.of({ from, focusAt: from, keep: true }),
        })
      }
    } else this.newForm = form
    this.redraw()
    this.draw()
    this.line.focus()
  }

  private chooseKind(work: LineWork, anchor: HTMLElement): void {
    const { labels } = this
    const { language } = this.config
    const box = anchor.getBoundingClientRect()
    const now = work.kind ?? 'page'
    void popupContextMenu(
      Math.round(box.left),
      Math.round(box.bottom),
      LOCATOR_KINDS.map((kind) => ({
        label:
          labels.kinds[kind] === kindWord(kind, language)
            ? labels.kinds[kind]
            : `${labels.kinds[kind]} (${kindWord(kind, language)})`,
        checked: kind === now,
        onselect: () => {
          const found = this.line.works().find((other) => other.sign === work.sign)
          if (found) this.line.setKind(found, kind)
        },
      })),
      this.line.view.contentDOM,
    )
  }

  // --- the works found

  private find(): { query: string; rows: Row[]; recent: boolean } | null {
    const model = this.model()
    const inLine = new Set(this.line.works().map((work) => this.works.get(work.sign)?.key))
    const replaced = this.line.replaced()
    const seek = this.line.seek()
    const row = (entry: BibEntry): Row => ({ kind: 'work', entry, here: inLine.has(entry.key) })
    const last: Row[] =
      inLine.size > 0 || replaced
        ? []
        : model.kind === 'new'
          ? [{ kind: 'missing' }]
          : model.kind === 'marker'
            ? [{ kind: 'unmark' }]
            : []
    if (seek && seek.query !== '') {
      const found = searchWorks(this.citable(), seek.query)
      // A work that is in the citation already stands last: it is mostly another one that is meant.
      const rows = [
        ...found.filter((entry) => !inLine.has(entry.key)),
        ...found.filter((entry) => inLine.has(entry.key)),
      ]
      return {
        query: seek.query,
        rows: [...rows.slice(0, MAX_RESULTS).map(row), ...last],
        recent: false,
      }
    }
    if (inLine.size > 0 && !seek) return null
    if (replaced) return null
    // No work yet: what was cited last stays in sight, so the card keeps its height.
    const cited = this.config
      .recent()
      .flatMap((key) => this.config.lookup(key) ?? [])
      .filter((entry) => isCitableKey(entry.key) && !inLine.has(entry.key))
      .slice(0, MAX_RECENT)
    const offered = cited.length > 0 ? cited : this.citable().slice(0, MAX_RESULTS)
    return { query: '', rows: [...offered.map(row), ...last], recent: cited.length > 0 }
  }

  private choose(row: Row): void {
    const { view } = this
    const model = this.model()
    if (row.kind === 'missing') {
      if (model.kind !== 'new') return
      const doc = this.doc
      const tree = syntaxTree(view.state)
      const result = insertMissing({ doc, tree, from: model.at, to: model.at })
      view.dispatch({
        changes: result.changes,
        ...(result.changes.length > 0 ? { selection: { anchor: result.head } } : {}),
        effects: closeCiteEffect.of(null),
        userEvent: 'input',
      })
      view.focus()
      return
    }
    if (row.kind === 'unmark') {
      if (model.kind !== 'marker') return
      view.dispatch({ changes: removeMissing(model.marker), effects: closeCiteEffect.of(null) })
      view.focus()
      return
    }
    const { key } = row.entry
    const replaced = this.line.replaced()
    const there = this.line.works().find((work) => this.works.get(work.sign)?.key === key)
    if (there) {
      // It is in the citation already: there it is.
      if (replaced) this.line.giveBack()
      this.line.lead(there.sign)
      return
    }
    const before = replaced ? this.works.get(replaced.sign) : undefined
    this.line.take(this.hold({ key, form: this.form(), extra: [], check: before?.check ?? '' }))
  }

  // --- drawing

  private draw(): void {
    if (this.destroyed) return
    const { labels } = this
    const found = this.find()
    const key = found
      ? `${found.query}|${found.rows.length}|${found.rows.map((r) => (r.kind === 'work' ? r.entry.key : r.kind)).join(',')}`
      : ''
    if (key !== this.rowsKey) {
      this.rowsKey = key
      this.rows = found?.rows ?? []
      // The first work found is marked, so Enter takes it. With nothing typed none is.
      this.active = found && found.query !== '' && this.rows[0]?.kind === 'work' ? 0 : -1
    }
    this.list.hidden = !found
    this.foot.hidden = found !== null
    this.drawRows(found ?? undefined)
    this.drawFoot()
    const form = this.form() ?? 'normal'
    const name = form in labels.forms ? labels.forms[form as Form] : form
    if (this.formButton.textContent !== name)
      this.formButton.replaceChildren(name, icon('chevron-down', 12))
    const problems = this.config.problems()
    this.problems.hidden = problems.length === 0 || !found
    this.problems.textContent = labels.problems(problems.length)
    this.problems.title = problems.join('\n')
    this.resized()
  }

  private shown: { query: string; recent: boolean } = { query: '', recent: false }
  private drawRows(found?: { query: string; recent: boolean }): void {
    if (this.list.hidden) {
      this.listHeight = 0
      this.list.style.minHeight = ''
      this.list.replaceChildren()
      return
    }
    if (found) this.shown = found
    const { labels, list, shown } = this
    const { language } = this.config
    const replaced = this.line.replaced()
    const out: HTMLElement[] = []
    if (shown.recent) out.push(el('div', 'cm-cite-caption', labels.recent))
    this.rows.forEach((row, index) => {
      const item = el('div', 'k-row')
      item.id = `cm-cite-row-${index}`
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(index === this.active))
      item.classList.toggle('active', index === this.active)
      if (row.kind === 'work') {
        const { entry } = row
        const uses = this.config.count(entry.key)
        item.append(
          marked(chipText(entry, { language }), shown.query, 'label'),
          marked(entry.title ?? '', shown.query, 'detail'),
          el(
            'span',
            'side',
            row.here
              ? labels.here
              : replaced && index === this.active
                ? labels.instead(this.nameOf(replaced.sign).text)
                : uses > 0
                  ? labels.count(uses)
                  : '',
          ),
        )
        item.title = entry.title ?? ''
      } else {
        item.classList.add('extra')
        const missing = row.kind === 'missing'
        item.append(
          el('span', 'label', missing ? labels.missingRow : labels.unmarkRow),
          el('span', 'detail', missing ? labels.missingRowDetail : labels.unmarkRowDetail),
        )
      }
      item.addEventListener('mousedown', (event) => event.preventDefault())
      item.addEventListener('pointermove', () => {
        if (this.active === index) return
        this.active = index
        this.drawRows()
      })
      item.addEventListener('click', () => this.choose(row))
      out.push(item)
    })
    if (!this.rows.some((row) => row.kind === 'work')) {
      const empty = this.config.all().length === 0
      const text = empty ? labels.resultsEmpty : shown.query ? labels.resultsNone(shown.query) : ''
      if (text) out.unshift(el('div', 'cm-cite-none', text))
    }
    const top = list.scrollTop
    list.replaceChildren(...out)
    list.scrollTop = top
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
    const first = this.works.size === 0
    // What is no work stands at the foot of it then.
    list.style.gridTemplateRows =
      first && out.length > 1 ? `repeat(${out.length - 1}, min-content) 1fr` : ''
    list.style.minHeight = ''
    this.listHeight = Math.max(this.listHeight, list.offsetHeight)
    if (first) list.style.minHeight = `${this.listHeight}px`
    const { contentDOM } = this.line.view
    if (this.active >= 0)
      contentDOM.setAttribute('aria-activedescendant', `cm-cite-row-${this.active}`)
    else contentDOM.removeAttribute('aria-activedescendant')
  }

  private drawFoot(): void {
    const { labels, reference, note, check } = this
    const meant = this.line.meant()
    const held = meant && this.works.get(meant.work.sign)
    this.current = held ? meant.work : null
    this.foot.classList.toggle('idle', !held)
    check.hidden = this.remove.hidden = !held
    if (!held) {
      reference.textContent = this.line.works().length > 0 ? labels.hintMore : labels.hintFirst
      reference.title = ''
      note.hidden = true
      return
    }
    const entry = this.config.lookup(held.key)
    reference.classList.toggle('missing', !entry)
    if (entry) {
      const { authors, title, container, year } = entryDetail(entry, this.config.language)
      // What the chip does not say: the whole names and the title, and where it appeared.
      reference.replaceChildren(
        ...(authors ? [`${authors}, `] : []),
        el('i', '', title),
        container ? `, ${container}` : year ? `, ${year}` : '',
      )
    } else reference.textContent = labels.notFound.replace('{key}', held.key)
    reference.title = reference.textContent ?? ''
    const text = this.checkOf()
    check.setAttribute('aria-pressed', String(text !== null))
    note.hidden = text === null
    // Not what the writer is typing in.
    if (document.activeElement !== note) note.value = text ?? ''
  }

  /** Where the work the row is about stands in the line, for the tip that points at it. */
  mark_(): DOMRect | null {
    const chip = this.lineHost.querySelector('.cm-cite-work.chosen, .cm-cite-work.inside')
    return chip?.getClientRects()[0] ?? null
  }
  lineBottom(): number {
    return this.lineHost.getBoundingClientRect().bottom
  }
  setTip(x: number | null): void {
    this.foot.classList.toggle('pointing', x !== null)
    if (x !== null) this.foot.style.setProperty('--tip', `${x}px`)
  }
}

/** A text with the words of the query marked in it. */
function marked(text: string, query: string, className: string): HTMLElement {
  const out = el('span', className)
  const words = query
    .split(/\s+/)
    .filter((word) => word.length > 1)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (words.length === 0) {
    out.textContent = text
    return out
  }
  text.split(new RegExp(`(${words.join('|')})`, 'giu')).forEach((piece, i) => {
    if (piece !== '') out.append(i % 2 === 1 ? el('mark', '', piece) : piece)
  })
  return out
}

// --- a press that is not done yet -----------------------------------------------------------------

let pressed = false
const waiting: (() => void)[] = []
function onRelease(action: () => void): void {
  waiting.push(action)
}
if (typeof window !== 'undefined') {
  const released = (): void => {
    pressed = false
    // After the click that belongs to the press.
    if (waiting.length > 0) setTimeout(() => waiting.splice(0).forEach((action) => action()))
  }
  window.addEventListener('pointerdown', () => (pressed = true), true)
  window.addEventListener('pointerup', released, true)
  window.addEventListener('pointercancel', released, true)
  window.addEventListener('blur', released)
}

// --- the card under its line ----------------------------------------------------------------------

/** The citation editor lies under the line, unless there is no room to make there. */
const underLine = (state: EditorState): boolean =>
  state.facet(citePlace) === 'line' && !state.facet(showSourceFacet)

/** The lines have come back together. */
const roomGoneEffect = StateEffect.define<null>()

/** Where the lines make room: in the line behind the citation, also while the room closes. */
interface Room {
  at: number
  open: boolean
  /** The place of a citation that is not in the text yet. */
  slot: boolean
}

function roomFor(state: EditorState): Room | null {
  const active = state.field(activeCiteField)
  if (!active || !underLine(state)) return null
  const quoteAt = (from: number | undefined): number | undefined =>
    from === undefined
      ? undefined
      : state.field(quoteField, false)?.find((quote) => quote.from === from)?.end
  if (active.kind === 'new')
    return { at: quoteAt(active.attributionOf) ?? active.at, open: true, slot: true }
  const group = activeGroup(state)
  if (group)
    return {
      at: quoteAt(group[0]!.attributionOf) ?? groupExtent(group).to,
      open: true,
      slot: false,
    }
  const marker = activeMissing(state)
  return marker ? { at: marker.to, open: true, slot: false } : null
}

const roomField = StateField.define<Room | null>({
  create: roomFor,
  update(value, tr) {
    const now = roomFor(tr.state)
    if (now)
      return value && value.at === now.at && value.open && value.slot === now.slot ? value : now
    if (!value || tr.effects.some((effect) => effect.is(roomGoneEffect))) return null
    // A change of the text elsewhere, while the lines come together: no need to go on with it.
    if (tr.docChanged && !value.open) return null
    return { at: tr.changes.mapPos(value.at), open: false, slot: false }
  },
  provide: (field) =>
    EditorView.decorations.from(field, (room): DecorationSet => {
      if (!room) return Decoration.none
      const out: Range<Decoration>[] = []
      // Behind the source of a quote and before what is offered at its end.
      if (room.slot) out.push(Decoration.widget({ widget: slot, side: 1.4 }).range(room.at))
      out.push(Decoration.widget({ widget: strut, side: 1.5 }).range(room.at))
      return Decoration.set(out)
    }),
})

/** A strut in the line, as high as the line and the card under it: it moves no word sideways. */
class StrutWidget extends SlotWidget {
  override toDOM(): HTMLElement {
    return el('span', 'cm-cite-room')
  }
}
const slot = new SlotWidget()
const strut = new StrutWidget()

/** The space over the card and under it. */
const ABOVE = 8
const BELOW = 12
/** The card reaches this much over the text at both sides, where there is room. */
const BLEED = 12
const CLOSING_MS = 150

interface Placed {
  top: number
  left: number
  width: number
  height: number
  tip: number
  work: number | null
}

class CardPlugin implements PluginValue {
  /**
   * A few pixels under the text while there is a card. At the very end of a sheet the editor holds on
   * to the end when a line above it grows, and would move the line away from under the writer.
   */
  private readonly below = el('div', 'cm-cite-below')
  /** How high the card was when it was last put in its place. */
  private height = 0
  private card: { of: object; card: CiteCard } | null = null
  private readonly sizes = new ResizeObserver(() => this.place())
  private closing: ReturnType<typeof setTimeout> | undefined
  private gone = false

  constructor(private readonly view: EditorView) {
    this.sync()
  }

  update(update: ViewUpdate): void {
    this.sync()
    this.card?.card.update(update)
    const room = update.state.field(roomField)
    if (room !== update.startState.field(roomField) || update.geometryChanged) this.place()
    if (room && !room.open && this.closing === undefined) {
      this.view.dom.style.setProperty('--cite-room', '0px')
      this.follow()
      this.closing = setTimeout(() => {
        this.closing = undefined
        if (this.gone) return
        this.below.remove()
        this.view.dispatch({ effects: roomGoneEffect.of(null) })
      }, CLOSING_MS)
    }
  }

  /**
   * The lines are moving: the editor measures with every frame until they are there, so a press or
   * a key meanwhile (End goes by where a line is drawn) finds them where they are.
   *
   * It measures the lines anew only when the text as a whole is of another height, and that of a short
   * sheet is the window's, whatever its lines do. There is no public way to ask for it, so this sets
   * the flag it sets itself; a press in the text under an open card is tested.
   */
  private follow(): void {
    const until = performance.now() + CLOSING_MS + 50
    const tick = (): void => {
      if (this.gone) return
      const inner = this.view as unknown as { viewState?: { mustMeasureContent?: unknown } }
      if (inner.viewState) inner.viewState.mustMeasureContent ||= true
      this.view.requestMeasure()
      if (performance.now() < until) requestAnimationFrame(tick)
    }
    tick()
  }

  /** One card for each opening of the editor. */
  private sync(): void {
    const { view } = this
    const active = view.state.field(activeCiteField)
    const labels = view.state.facet(citeLabelsFacet)
    const of = active && labels && underLine(view.state) ? active.opening : null
    if (this.card?.of === of || (!this.card && !of)) return
    const old = this.card?.card
    this.card = null
    if (old) {
      this.sizes.disconnect()
      // Not during the update: the line's own editor goes with it.
      const held = old.dom.contains(document.activeElement)
      old.dom.remove()
      queueMicrotask(() => old.destroy())
      if (held && !of) view.contentDOM.focus({ preventScroll: true })
    }
    if (!of || !labels) return
    clearTimeout(this.closing)
    this.closing = undefined
    const card = new CiteCard(view, labels, () => this.place())
    this.card = { of, card }
    const { scrollDOM } = view
    if (scrollDOM.scrollHeight > scrollDOM.clientHeight && !this.below.isConnected) {
      this.below.style.top = `${scrollDOM.scrollHeight}px`
      scrollDOM.append(this.below)
    }
    scrollDOM.append(card.dom)
    this.sizes.observe(card.dom)
    queueMicrotask(() => {
      if (this.card?.card !== card) return
      // At its place before it takes the focus, or the sheet would be scrolled to where it is not.
      this.clearTop()
      this.put(this.measure(card), card, false)
      card.focus()
      this.height = 0
      this.place()
    })
  }

  /**
   * Brings a line at the very top of the view down a little. When a line grows, the editor holds on
   * to the first one it takes for visible, and it does not reckon with the space over the text: for a
   * line closer to the top than that it would be the one below, and the line itself would go up.
   */
  private clearTop(): void {
    const { scrollDOM, contentDOM } = this.view
    const line = contentDOM.querySelector('.cm-cite-room')
    if (!line || scrollDOM.scrollTop === 0) return
    const least = parseFloat(getComputedStyle(contentDOM).paddingTop) + ABOVE
    const top = line.getBoundingClientRect().top - scrollDOM.getBoundingClientRect().top
    if (top < least) scrollDOM.scrollTop -= least - top
  }

  /** Puts the card under its line, and makes the room for it. */
  private place(): void {
    if (this.gone || !this.card) return
    const { card } = this.card
    this.view.requestMeasure({
      key: this,
      read: () => this.measure(card),
      write: (placed) => this.put(placed, card),
    })
  }

  private measure(card: CiteCard): Placed | null {
    const { view } = this
    const line = view.contentDOM.querySelector<HTMLElement>('.cm-cite-room')
    if (!line || !card.dom.isConnected) return null
    const scroller = view.scrollDOM
    const origin = scroller.getBoundingClientRect()
    const content = view.contentDOM.getBoundingClientRect()
    const style = getComputedStyle(view.contentDOM)
    const padding = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)] as const
    const bleed = Math.min(BLEED, ...padding)
    const strutBox = line.getBoundingClientRect()
    const lineHeight = parseFloat(getComputedStyle(line).lineHeight)
    const left = content.left + padding[0] - bleed
    const width = content.width - padding[0] - padding[1] + 2 * bleed
    const chip = view.contentDOM.querySelector('.cm-cite.away, .cm-cite-needed.away, .cm-cite-slot')
    const at = chip ? [...chip.getClientRects()].at(-1)! : strutBox
    const work = card.mark_()
    const box = card.dom.getBoundingClientRect()
    return {
      top: strutBox.top - origin.top + scroller.scrollTop + lineHeight + ABOVE,
      left: left - origin.left + scroller.scrollLeft,
      width,
      height: box.height,
      tip: (at.left + at.right) / 2 - left,
      // Only for a work right above the row; with a line between, its ground says which it is.
      work:
        work && card.lineBottom() - work.bottom < 16 ? (work.left + work.right) / 2 - left : null,
    }
  }

  private put(placed: Placed | null, card: CiteCard, room = true): void {
    const { view } = this
    if (!placed) return
    const { style } = card.dom
    style.top = `${placed.top}px`
    style.left = `${placed.left}px`
    style.width = `${placed.width}px`
    card.dom.classList.toggle('narrow', placed.width <= 400)
    const edge = 16
    style.setProperty('--tip', `${Math.max(edge, Math.min(placed.width - edge, placed.tip))}px`)
    card.setTip(placed.work)
    const height = `${Math.round(placed.height + ABOVE + BELOW)}px`
    if (room && view.dom.style.getPropertyValue('--cite-room') !== height) {
      view.dom.style.setProperty('--cite-room', height)
      this.follow()
    }
    card.dom.classList.add('placed')
    // All of it in sight, when it opens and when it grows (works are found).
    if (placed.height > this.height) card.dom.scrollIntoView({ block: 'nearest' })
    this.height = placed.height
  }

  destroy(): void {
    this.gone = true
    clearTimeout(this.closing)
    this.sizes.disconnect()
    this.card?.card.destroy()
    this.card = null
    this.below.remove()
  }
}

/** The same card over the text, where no line can make room for it. */
function createCiteWindow(view: EditorView): TooltipView {
  const card = new CiteCard(view, view.state.facet(citeLabelsFacet)!, () => view.requestMeasure())
  card.dom.classList.add('k-popover', 'window')
  return centered(view, {
    dom: card.dom,
    mount: () => card.focus(),
    update: (update) => card.update(update),
    destroy: () => card.destroy(),
  })
}

/** The editor, shown while a citation or a marker is open, or a new citation is being chosen. */
export const citeEditor: Extension = [
  activeCiteField,
  drawnField,
  roomField,
  ViewPlugin.fromClass(CardPlugin),
  showTooltip.compute([activeCiteField, citeField, missingField, showSourceFacet], (state) => {
    if (underLine(state) || !state.facet(citeLabelsFacet)) return null
    const pos = activeNew(state) ?? activeGroup(state)?.[0]?.from ?? activeMissing(state)?.from
    return pos === undefined ? null : { pos, above: false, arrow: false, create: createCiteWindow }
  }),
]
