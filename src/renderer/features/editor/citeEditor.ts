import { syntaxTree } from '@codemirror/language'
import { redo, undo } from '@codemirror/commands'
import { Facet } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, TooltipView } from '@codemirror/view'
import type { BibEntry } from '@core/bib/bibtex'
import { chipText, entryLine, matchesQuery } from '@core/bib/cite'
import {
  afterText,
  composeSupplement,
  gapTexts,
  placeParts,
  placeText,
  placeUnder,
  searchIn,
  worksFromGaps,
} from '@core/cite/compose'
import { kindWord, LOCATOR_KINDS, typedKind, typedPlace } from '@core/cite/locator'
import type { LocatorKind } from '@core/cite/locator'
import {
  citationGroups,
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
  setCheck,
  setPrefix,
  unifyGroup,
  updateCitation,
  writeGroup,
} from '@core/typst/citations'
import type { Citation, GroupPart, MissingCitation } from '@core/typst/citations'
import type { TextEdit } from '@core/typst/figures'
import { parseTypst } from '@core/typst/parser'
import { addSourceCitations, setAttribution } from '@core/typst/quotes'
import {
  activeCiteField,
  activeGroup,
  activeMissing,
  activeNew,
  activeNewSource,
  citeConfig,
  citeField,
  closeCite,
  closeCiteEffect,
  missingField,
  openCiteEffect,
  openNewCiteEffect,
} from '../../editor/citeState'
import { icon } from '../../editor/icons'
import { quoteField } from '../../editor/quoteState'
import { centered, keepTab } from '../../editor/popover'
import { el } from '../../editor/dom'

/** Labels of the citation editor, supplied by the editor (it has the i18n layer). */
export interface CiteEditorLabels {
  editor: string
  search: string
  searchMore: string
  searchReplace: string
  notFound: string
  missingRow: string
  missingRowDetail: string
  resultsEmpty: string
  resultsNone: string
  /** The place a citation names (a page, a verse) and the kind of place, both in the work's chip. */
  supplement: string
  supplementPlaceholder: string
  supplementInvalid: string
  kind: string
  kinds: Record<LocatorKind, string>
  /** A field of the words that stand before and after the works, between the chips. */
  words: string
  check: string
  checkNote: string
  checkNotePlaceholder: string
  form: string
  /** The form's label for a group of several works, for their number (the noun in the right form). */
  formGroup: (count: number) => string
  forms: Record<'normal' | 'prose' | 'year' | 'author' | 'none', string>
  /** The remove button on a chip; `{work}` is its text. */
  removeChip: string
  hintSelect: string
  /** The chip of a place that still needs a citation. */
  needed: string
  /** How many entries could not be read. */
  problems: (count: number) => string
}

export const citeLabelsFacet = Facet.define<CiteEditorLabels, CiteEditorLabels | undefined>({
  combine: (values) => values[0],
})

const FORMS = ['normal', 'prose', 'year', 'author', 'none'] as const
const MAX_RESULTS = 60

type Model =
  | { kind: 'new'; at: number; attributionOf?: number }
  | { kind: 'group'; members: Citation[] }
  | { kind: 'marker'; marker: MissingCitation }

type Row = { kind: 'missing' } | { kind: 'work'; entry: BibEntry }

/**
 * The citation editor: one place to compose a citation, for one that is not in the text yet and for
 * one that is.
 *
 * Its field is the citation as a line of text: words, and the works as chips.
 *
 *   vgl. ⟦Kant 1998, S. 7⟧ dort mehr; anders ⟦Arendt 1960⟧
 *
 * - Typing suggests works, searched with the last words typed; Enter or a click takes the one that
 *   is marked and makes it a chip. What is not taken stays words. After an `@` everything typed is
 *   the search, however many words.
 * - The place of a work (a page, a verse) is a chip in its chip: the kind of place as a menu, and
 *   the place as a field. A kind's word typed before the place ("V. 3") chooses the kind.
 * - Words before a chip are the words before that work ("vgl."); behind a semicolon they follow
 *   the work before it, and behind the last chip they follow that one (`core/cite/compose.ts`).
 * - Clicking a chip selects it: a row below names the work in full, with a flag to check it later,
 *   and the next work chosen replaces it. Backspace in the empty field at the end selects and then
 *   removes the last chip.
 *
 * The form is the group's, in a dropdown in front of the field; chosen before the first work, it is
 * the new citation's. Works and places go into the sheet at once, words when the field they are
 * typed in is left, each as a normal transaction, so undo works.
 */
function createCiteEditor(view: EditorView): TooltipView {
  const labels = view.state.facet(citeLabelsFacet)!
  const config = () => view.state.facet(citeConfig)
  /**
   * True for a work that is cited by a short form: its citation is a passage, and all its brackets
   * hold is the place, as it is written, with no kind and no words after it.
   */
  const whole = (key: string): boolean => config().lookup(key)?.shortForm !== undefined

  const dom = el('div', 'cm-cite-editor k-popover')
  dom.setAttribute('role', 'dialog')
  dom.setAttribute('aria-label', labels.editor)

  // --- the field: words and chips, and at its end the words behind the last chip
  const field = el('div', 'cm-cite-field')
  const tokens = el('span', 'cm-cite-tokens')
  const search = el('input', 'cm-cite-search')
  search.type = 'text'
  search.setAttribute('role', 'combobox')
  search.setAttribute('aria-expanded', 'true')
  search.setAttribute('aria-controls', 'cm-cite-results')
  search.setAttribute('autocomplete', 'off')
  search.setAttribute('aria-label', labels.search)
  search.spellcheck = false
  field.append(tokens, search)

  // --- the form, for the whole group: a dropdown in front of the field
  const formSelect = el('select', 'cm-cite-form')
  for (const form of FORMS) {
    const option = el('option', '', labels.forms[form])
    option.value = form
    formSelect.append(option)
  }
  /** Shows a form the editor has no name for (written by hand), so it is not taken for another. */
  const otherForm = el('option')
  otherForm.disabled = true
  otherForm.hidden = true
  formSelect.append(otherForm)
  const formBox = el('span', 'cm-cite-formbox')
  formBox.append(formSelect, icon('chevron-down', 14, 'cm-cite-form-chevron'))
  const top = el('div', 'cm-cite-top')
  top.append(formBox, field)

  const results = el('ul', 'cm-cite-results')
  results.id = 'cm-cite-results'
  results.setAttribute('role', 'listbox')

  // --- the row of the selected work (built once, so typing in it is not interrupted)
  const detail = el('div', 'cm-cite-detail')
  const hint = el('div', 'cm-cite-hint', labels.hintSelect)
  const selectedWork = el('div', 'cm-cite-work')
  const invalid = el('div', 'cm-cite-error', labels.supplementInvalid)
  invalid.hidden = true
  const check = el('button', 'k-icon-button cm-cite-check')
  check.type = 'button'
  check.title = labels.check
  check.setAttribute('aria-label', labels.check)
  check.append(icon('flag', 16, 'off'), icon('flag-filled', 16, 'on'))
  const memberRow = el('div', 'cm-cite-member-row')
  memberRow.append(selectedWork, check)
  const note = el('input', 'k-field cm-cite-note')
  note.type = 'text'
  note.placeholder = labels.checkNotePlaceholder
  note.setAttribute('autocomplete', 'off')
  note.setAttribute('aria-label', labels.checkNote)
  const selectedBox = el('div', 'cm-cite-member')
  selectedBox.append(memberRow, invalid, note)
  detail.append(hint, selectedBox)

  // --- entries of the bibliography that could not be read: works may be missing from the results
  const problems = el('div', 'cm-cite-problems')

  dom.append(top, results, detail, problems)

  // --- state of this editor
  let active = 0
  /** Index of the selected work in the group. */
  let selected: number | null = null
  /** The next work chosen replaces the selected one: the writer selected it to change it. */
  let replacing = false
  /** Select the work just inserted, once the text shows it. */
  let selectInserted = false
  let rows: Row[] = []
  let resultsKey = ''
  /** The form chosen before the first work: the new citation is written with it. */
  let pendingForm: (typeof FORMS)[number] = 'normal'
  /** The fields of the words before each chip; the words behind the last chip are in `search`. */
  let gaps: HTMLInputElement[] = []
  /** The chips, and in each the chip of its place: the kind's menu, the kind's word, the field. */
  let chips: HTMLElement[] = []
  let subs: HTMLElement[] = []
  let kindSelects: HTMLSelectElement[] = []
  let kindLabels: HTMLElement[] = []
  let places: HTMLInputElement[] = []
  /**
   * The kind of each work's place and the word it is written with: as the sheet has them, or as
   * chosen while the place is still empty.
   */
  let kinds: LocatorKind[] = []
  let kindWords: string[] = []
  /**
   * The words after the work whose place is being typed, as they were when the typing began. The
   * place is written with them, whatever the brackets read as words after it meanwhile.
   */
  let held: { index: number; after: string } | null = null
  /** The chips are being built: nothing is drawn from their events. */
  let building = false
  /** What the chips were built for: they are built anew only when the works change. */
  let tokenKey = ''
  /** The field the writer types words or a search in: one of `gaps`, or `search`. */
  let typing: HTMLInputElement = search
  /** The fields whose words are not in the sheet yet. */
  const unsaved = new Set<HTMLInputElement>()

  function current(): Model {
    const at = activeNew(view.state)
    if (at !== null) {
      const attributionOf = activeNewSource(view.state)
      return attributionOf === null ? { kind: 'new', at } : { kind: 'new', at, attributionOf }
    }
    const members = activeGroup(view.state)
    if (members && members.length > 0) return { kind: 'group', members }
    const marker = activeMissing(view.state)
    return marker ? { kind: 'marker', marker } : { kind: 'new', at: view.state.selection.main.to }
  }

  const doc = (): string => view.state.doc.toString()
  const input = (from: number, to = from) => ({
    doc: doc(),
    tree: syntaxTree(view.state),
    from,
    to,
  })
  const dispatchEdit = (change: TextEdit | TextEdit[]): void =>
    view.dispatch({ changes: change, userEvent: 'input.type' })
  /**
   * An edit that writes a whole group anew (its block comes, goes, gains or loses a work): the
   * editor stays open on the group at its new place, which the old one does not map to.
   */
  const dispatchGroup = (change: TextEdit, index: number | null): void => {
    const before = doc()
    const after = before.slice(0, change.from) + change.insert + before.slice(change.to)
    const group = citationGroups(scanCitations(parseTypst(after), after), after).find(
      (g) => groupExtent(g).from === change.from,
    )
    const focus = group?.[Math.min(index ?? 0, group.length - 1)]
    view.dispatch({
      changes: change,
      effects:
        group && focus ? openCiteEffect.of({ from: group[0]!.from, focusAt: focus.from }) : [],
      userEvent: 'input.type',
    })
  }
  /** Every field of words, in the order of the line. */
  const wordFields = (): HTMLInputElement[] => [...gaps, search]

  // --- the words between the chips
  /** A group's works with the words the fields have for them, as the group is written from. */
  function partsWith(members: readonly Citation[], texts: readonly string[]): GroupPart[] | null {
    const words = worksFromGaps(texts)
    if (words.length !== members.length) return null
    return groupParts(doc(), members).map((part, index) => ({
      ...part,
      before: words[index]!.before,
      supplement: composeSupplement(
        placeText(part.supplement, whole(part.key)),
        words[index]!.after,
      ),
    }))
  }

  /** Writes the words that were typed into the sheet. */
  function saveWords(): void {
    if (unsaved.size === 0) return
    const model = current()
    if (model.kind !== 'group') return
    unsaved.clear()
    const parts = partsWith(
      model.members,
      wordFields().map((field_) => field_.value),
    )
    const change = parts && writeGroup(doc(), groupExtent(model.members), parts)
    if (change) dispatchGroup(change, selected)
  }

  /** The works that can still be chosen: every one that is not in the citation already. */
  function candidates(model: Model): BibEntry[] {
    const taken = new Set(model.kind === 'group' ? model.members.map((c) => c.key) : [])
    return config()
      .all()
      .filter((e) => isCitableKey(e.key) && !taken.has(e.key))
  }

  /** What of the typed text searches for a work, and the words before it; null when nothing searches. */
  function searching(model: Model): { query: string; lead: string } | null {
    const text = typing.value
    // The empty field at the end lists every work, as a place to begin.
    if (text.trim() === '') return typing === search ? { query: '', lead: '' } : null
    // Behind the last work, a number or a kind's word is that work's place and no search: nearly
    // every number is some work's year, and Enter would take that work.
    if (model.kind === 'group' && typing === search && !/[;@]/.test(text) && typedPlace(text))
      return null
    const works = candidates(model)
    const found = searchIn(
      text,
      (query) => query !== '' && works.some((e) => matchesQuery(e, query)),
    )
    if (found) return found
    // Without a work yet, words have nothing to belong to: all that is typed is the search.
    return model.kind === 'group' ? null : { query: text.trim(), lead: '' }
  }

  // --- choosing a work
  function choose(row: Row | undefined): void {
    if (!row) return
    const model = current()
    if (row.kind === 'missing') {
      if (model.kind !== 'new') return
      const result = insertMissing(input(model.at))
      if (result.changes.length > 0)
        view.dispatch({
          changes: result.changes,
          selection: { anchor: result.head },
          userEvent: 'input',
        })
      closeCite(view)
      view.focus()
      return
    }
    const key = row.entry.key
    const lead = searching(model)?.lead ?? typing.value
    /** The words typed before the search become the words before the work just put in. */
    const giveWords = (): void => {
      const words = lead.replaceAll(';', ' ').trim()
      const now = current()
      const at = view.state.field(activeCiteField)
      if (words === '' || now.kind !== 'group' || at?.kind !== 'group') return
      const index = Math.max(
        now.members.findIndex((c) => c.from === at.focusAt),
        0,
      )
      const change = setPrefix(doc(), now.members, index, words)
      if (change) dispatchGroup(change, index)
    }
    if (model.kind !== 'group') search.value = ''
    if (model.kind === 'new' && model.attributionOf !== undefined) {
      // A block quote's source: written in its attribution, not in the quoted text.
      const quote = view.state.field(quoteField).find((q) => q.from === model.attributionOf)
      const added = quote && addSourceCitations(doc(), quote, { keys: [key], form: pendingForm })
      if (!added) return
      selectInserted = true
      view.dispatch({
        changes: added.edit,
        effects: openCiteEffect.of({ from: added.start, focusAt: added.start }),
        userEvent: 'input',
      })
      giveWords()
    } else if (model.kind === 'new') {
      const result = insertCitations(input(model.at), { keys: [key], form: pendingForm })
      const change = result.changes[0]
      if (!change) return
      // The citation is in the text and the editor goes on with it, in one step: with the text
      // changed first, the editor would briefly have nothing to show, and close.
      const start = change.from + (change.insert.startsWith(' ') ? 1 : 0)
      selectInserted = true
      view.dispatch({
        changes: result.changes,
        effects: openCiteEffect.of({ from: start, focusAt: start }),
        userEvent: 'input',
      })
      giveWords()
    } else if (model.kind === 'marker') {
      const edit = resolveMissing(doc(), model.marker, { keys: [key], form: pendingForm })
      const start = edit.from + (edit.insert.startsWith(' ') ? 1 : 0)
      selectInserted = true
      view.dispatch({
        changes: edit,
        effects: openCiteEffect.of({ from: start, focusAt: start }),
        userEvent: 'input',
      })
      giveWords()
    } else if (selected !== null && replacing) {
      // The selected work is replaced: its place, its words and its check mark stay. What was
      // typed before the search stays where it was typed, as words.
      replacing = false
      typing.value = lead
      if (lead.trim() === '') unsaved.delete(typing)
      const edit = updateCitation(doc(), model.members[selected]!, { key })
      if (edit) dispatchEdit(edit)
    } else {
      // The work goes in where it was typed: the field's words before the search are its words
      // (and, before a semicolon, the words after the work before it).
      const at = wordFields().indexOf(typing)
      const texts = wordFields().map((field_) => field_.value)
      texts.splice(at, 1, lead, '')
      const works = groupParts(doc(), model.members)
      works.splice(at, 0, {
        key,
        supplement: null,
        form: groupForm(model.members),
        extra: [],
        check: '',
        before: '',
      })
      const words = worksFromGaps(texts)
      const parts = works.map((part, index) => ({
        ...part,
        before: words[index]!.before,
        supplement: composeSupplement(
          placeText(part.supplement, whole(part.key)),
          words[index]!.after,
        ),
      }))
      unsaved.clear()
      typing.value = ''
      const change = writeGroup(doc(), groupExtent(model.members), parts)
      if (change) dispatchGroup(change, null)
    }
    typing = search
    search.focus()
    sync()
  }

  // --- taking works out
  function removeAt(index: number): void {
    saveWords()
    const model = current()
    if (model.kind === 'marker') {
      view.dispatch({ changes: removeMissing(model.marker), effects: closeCiteEffect.of(null) })
      view.focus()
      return
    }
    if (model.kind !== 'group' || !model.members[index]) return
    const change = removeFromGroup(doc(), model.members, index)
    selected = null
    replacing = false
    if (model.members.length === 1) {
      // The last work: the citation is gone, and the editor stays for a new one at its place.
      const only = model.members[0]!
      const quote =
        only.attributionOf === undefined
          ? undefined
          : view.state.field(quoteField).find((q) => q.from === only.attributionOf)
      // A source with nothing left in it goes too, so no empty `attribution: []` stays behind.
      const { from, to } = groupExtent(model.members)
      const emptied =
        quote?.attribution &&
        (
          doc().slice(quote.attribution.innerFrom, from) +
          doc().slice(Math.max(to, only.end), quote.attribution.innerTo)
        ).trim() === ''
      const clear = quote && emptied ? setAttribution(doc(), quote, null) : null
      // With its block, if it stood in one: the new citation goes where the block began.
      view.dispatch({
        changes: clear ?? change,
        effects: openNewCiteEffect.of(
          quote ? { at: from, attributionOf: quote.from } : { at: from },
        ),
        userEvent: 'input.type',
      })
    } else if (model.members[0]!.block) dispatchGroup(change, null)
    else dispatchEdit(change)
    search.focus()
  }

  // --- the place of a work, in its chip
  function writePlace(index: number): void {
    const model = current()
    const field_ = places[index]
    if (model.kind !== 'group' || !model.members[index] || !field_) return
    const member = model.members[index]
    const passage = whole(member.key)
    // A kind's word typed before the place ("V. 3") chooses the kind, and leaves the field. A
    // passage has no kind: what is typed is its place.
    const typed = passage ? null : typedKind(field_.value)
    if (typed) {
      kinds[index] = typed.kind
      kindWords[index] = typed.word
      field_.value = typed.rest
    }
    // The space typed behind the kind's word is no part of the place.
    if (/^\s/.test(field_.value)) field_.value = field_.value.trimStart()
    const after = held?.index === index ? held.after : afterText(member.supplement, passage)
    const supplement = composeSupplement(
      placeUnder(kindWords[index] ?? '', field_.value, config().language, passage),
      after,
    )
    const result = updateCitation(doc(), member, { supplement })
    if (result) dispatchEdit(result)
    else renderTokens(current())
    const ok = result !== null || (supplement ?? '') === (member.supplement ?? '')
    field_.setAttribute('aria-invalid', String(!ok))
    invalid.hidden = ok
    view.requestMeasure()
  }

  // --- drawing
  /** A field for the words before a chip. */
  function wordsField(): HTMLInputElement {
    const field_ = el('input', 'cm-cite-words')
    field_.type = 'text'
    field_.setAttribute('autocomplete', 'off')
    field_.setAttribute('aria-label', labels.words)
    field_.addEventListener('focus', () => {
      typing = field_
      renderResults(current())
    })
    field_.addEventListener('input', () => {
      typing = field_
      unsaved.add(field_)
      renderResults(current())
    })
    field_.addEventListener('blur', saveWords)
    field_.addEventListener('keydown', typingKey)
    return field_
  }

  function buildTokens(model: Model): void {
    const out: HTMLElement[] = []
    building = true
    gaps = []
    chips = []
    subs = []
    kindSelects = []
    kindLabels = []
    places = []
    held = null
    const count = model.kind === 'group' ? model.members.length : 0
    kinds = Array.from({ length: count }, () => 'page')
    kindWords = Array.from({ length: count }, () => kindWord('page', config().language))
    const token = (missing: boolean, index: number, onRemove: () => void): HTMLElement => {
      const chip = el('span', 'cm-cite-token' + (missing ? ' missing' : ''))
      chip.setAttribute('role', 'button')
      chip.append(el('span', 'cm-cite-token-text'))
      const x = el('button', 'cm-cite-token-remove', '×')
      x.type = 'button'
      x.tabIndex = -1
      x.addEventListener('mousedown', (event) => event.preventDefault())
      x.addEventListener('click', (event) => {
        event.stopPropagation()
        onRemove()
      })
      // A click on the work selects it; the field of words keeps the focus, so typing replaces it.
      // A click in the chip of its place is for writing there, or for the kind's menu.
      const control = (target: EventTarget | null): boolean =>
        target instanceof HTMLInputElement || target instanceof HTMLSelectElement
      chip.addEventListener('mousedown', (event) => {
        if (!control(event.target)) event.preventDefault()
      })
      chip.addEventListener('click', (event) => {
        if ((event.target as Element).closest('.cm-cite-sub')) {
          if (!control(event.target)) places[index]?.focus()
          return
        }
        selected = selected === index ? null : index
        replacing = selected !== null
        typing = search
        search.focus()
        sync()
      })
      chips.push(chip)
      out.push(chip)
      return chip.appendChild(x)
    }
    if (model.kind === 'group') {
      model.members.forEach((citation, index) => {
        const gap = wordsField()
        gaps.push(gap)
        out.push(gap)
        const x = token(!config().lookup(citation.key), index, () => removeAt(index))
        // The place: a chip in the chip, with the kind of place as a menu and the place as a field.
        const sub = el('span', 'cm-cite-sub')
        const kindBox = el('span', 'cm-cite-sub-kind')
        const kindLabel = el('span', 'cm-cite-sub-word')
        const kindSelect = el('select', 'cm-cite-sub-select')
        for (const kind of LOCATOR_KINDS) {
          const option = el('option', '', labels.kinds[kind])
          option.value = kind
          kindSelect.append(option)
        }
        kindSelect.setAttribute('aria-label', `${labels.kind}: ${citation.key}`)
        kindSelect.title = labels.kind
        kindBox.append(kindLabel, icon('chevron-down', 10, 'cm-cite-sub-chevron'), kindSelect)
        const place = el('input', 'cm-cite-token-place')
        place.type = 'text'
        place.placeholder = labels.supplementPlaceholder
        place.setAttribute('aria-label', `${labels.supplement}: ${citation.key}`)
        place.setAttribute('autocomplete', 'off')
        place.spellcheck = false
        sub.append(kindBox, place)
        /** Its row shows below; the next work chosen is added, not put in its place. */
        const attend = (): void => {
          if (selected === index && !replacing) return
          selected = index
          replacing = false
          sync()
        }
        // The kind shows while the place is written or worked on; else the chip only says "Stelle".
        sub.addEventListener('focusin', () => {
          sub.classList.add('open')
          place.placeholder = ''
        })
        sub.addEventListener('focusout', (event) => {
          if (sub.contains(event.relatedTarget as Node | null)) return
          sub.classList.remove('open')
          place.placeholder = labels.supplementPlaceholder
        })
        kindSelect.addEventListener('focus', attend)
        kindSelect.addEventListener('change', () => {
          const kind = kindSelect.value as LocatorKind
          kinds[index] = kind
          kindWords[index] = kindWord(kind, config().language)
          writePlace(index)
          place.focus()
        })
        place.addEventListener('focus', () => {
          const now = current()
          const member = now.kind === 'group' ? now.members[index] : undefined
          held = {
            index,
            after: afterText(member?.supplement ?? null, member ? whole(member.key) : false),
          }
          attend()
        })
        place.addEventListener('blur', () => {
          if (held?.index === index) held = null
          // What the sheet has now: words typed after the place stand behind the chip.
          if (!building) sync()
        })
        place.addEventListener('input', () => writePlace(index))
        place.addEventListener('keydown', (event) => {
          const at = place.selectionStart === place.selectionEnd ? place.selectionStart : null
          if (event.key === 'ArrowLeft' && at === 0) gaps[index]?.focus()
          else if (event.key === 'ArrowRight' && at === place.value.length)
            (gaps[index + 1] ?? search).focus()
          else return
          event.preventDefault()
        })
        subs.push(sub)
        kindSelects.push(kindSelect)
        kindLabels.push(kindLabel)
        places.push(place)
        x.before(sub)
      })
    } else if (model.kind === 'marker') {
      token(true, 0, () => removeAt(0))
    }
    const focused = dom.contains(document.activeElement)
    tokens.replaceChildren(...out)
    unsaved.clear()
    typing = search
    if (focused && !dom.contains(document.activeElement)) search.focus()
    building = false
  }

  function renderTokens(model: Model): void {
    const members = model.kind === 'group' ? model.members : []
    const key = `${model.kind}|${members.map((c) => c.key).join('\u0000')}`
    if (key !== tokenKey) {
      tokenKey = key
      buildTokens(model)
    }
    const cfg = config()
    if (model.kind === 'marker') {
      const chip = chips[0]!
      chip.firstElementChild!.textContent = labels.needed
      chip.setAttribute('aria-pressed', String(selected === 0))
      chip.classList.toggle('selected', selected === 0)
      chip
        .querySelector('.cm-cite-token-remove')!
        .setAttribute('aria-label', labels.removeChip.replace('{work}', labels.needed))
    }
    members.forEach((citation, index) => {
      const chip = chips[index]!
      const entry = cfg.lookup(citation.key)
      const text = entry ? chipText(entry, { language: cfg.language }) : citation.key
      chip.firstElementChild!.textContent = text
      chip.classList.toggle('missing', !entry)
      chip.classList.toggle('selected', selected === index)
      // Clicked, the next work takes its place; just taken, the next one goes in beside it.
      chip.classList.toggle('replacing', selected === index && replacing)
      chip.setAttribute('aria-pressed', String(selected === index))
      chip
        .querySelector('.cm-cite-token-remove')!
        .setAttribute('aria-label', labels.removeChip.replace('{work}', text))
      // The place and its kind, as the sheet has them. Not what the writer is typing in.
      const place = places[index]!
      if (document.activeElement !== place) {
        const parts = placeParts(citation.supplement, whole(citation.key))
        place.value = parts.place
        if (parts.place !== '') {
          kinds[index] = parts.kind
          kindWords[index] = parts.word
        }
      }
      const kind = kinds[index] ?? 'page'
      kindLabels[index]!.textContent = kindWords[index] || kindWord(kind, cfg.language)
      kindSelects[index]!.value = kind
      subs[index]!.classList.toggle('placed', place.value !== '')
      // A passage's place has no kind to choose.
      subs[index]!.classList.toggle('whole', whole(citation.key))
    })
    // The words between the chips, as the sheet has them; not where the writer is typing them, and
    // not what the brackets read as words while a place is half typed.
    const words = gapTexts(
      members.map((c, index) => ({
        before: c.prefix ?? '',
        after: held?.index === index ? held.after : afterText(c.supplement, whole(c.key)),
      })),
    )
    wordFields().forEach((field_, index) => {
      if (document.activeElement !== field_ && !unsaved.has(field_))
        field_.value = words[index] ?? ''
    })
  }

  function computeRows(model: Model, query: string | null): Row[] {
    if (query === null) return []
    const out: Row[] = []
    if (model.kind === 'new') out.push({ kind: 'missing' })
    const found = candidates(model)
      .filter((e) => matchesQuery(e, query))
      .slice(0, MAX_RESULTS)
    for (const entry of found) out.push({ kind: 'work', entry })
    return out
  }

  function renderResults(model: Model): void {
    const cfg = config()
    const query = searching(model)?.query ?? null
    const members = model.kind === 'group' ? model.members.map((c) => c.key).join(',') : model.kind
    const key = `${query === null ? 'words' : `search:${query}`}|${members}|${cfg.all().length}|${cfg.language}`
    if (key !== resultsKey) {
      resultsKey = key
      rows = computeRows(model, query)
      // The first work found is marked, so Enter takes it. With nothing typed the list is every
      // work, as a place to begin: none is marked, and Enter closes the editor.
      active =
        query === ''
          ? -1
          : Math.min(model.kind === 'new' && rows.length > 1 ? 1 : 0, Math.max(rows.length - 1, 0))
    }
    const items = rows.map((row, index) => {
      const li = el('li', 'k-row')
      li.id = `cm-cite-row-${index}`
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', String(index === active))
      if (index === active) li.classList.add('active')
      if (row.kind === 'missing') {
        li.classList.add('missing')
        li.append(
          el('span', 'label', labels.missingRow),
          el('span', 'detail', labels.missingRowDetail),
        )
      } else {
        li.append(
          el('span', 'label', chipText(row.entry, { language: cfg.language })),
          el('span', 'detail', row.entry.title ?? ''),
          el('kbd', '', row.entry.key),
        )
      }
      li.addEventListener('mousedown', (event) => event.preventDefault())
      li.addEventListener('pointermove', () => {
        if (active === index) return
        active = index
        renderResults(current())
      })
      li.addEventListener('click', () => choose(row))
      return li
    })
    if (query !== null && rows.filter((r) => r.kind === 'work').length === 0) {
      const none = el(
        'li',
        'k-row none',
        cfg.all().length === 0 ? labels.resultsEmpty : query.trim() ? labels.resultsNone : '',
      )
      if (none.textContent) items.push(none)
    }
    results.replaceChildren(...items)
    typing.setAttribute('aria-activedescendant', rows[active] ? `cm-cite-row-${active}` : '')
    results.querySelector('.active')?.scrollIntoView?.({ block: 'nearest' })
  }

  function renderDetail(model: Model): void {
    const member = model.kind === 'group' && selected !== null ? model.members[selected] : undefined
    hint.hidden = !(model.kind === 'group' && !member)
    selectedBox.hidden = !member
    if (!member || model.kind !== 'group') return
    const cfg = config()
    const entry = cfg.lookup(member.key)
    selectedWork.textContent = entry
      ? entryLine(entry, cfg.language)
      : labels.notFound.replace('{key}', member.key)
    selectedWork.title = selectedWork.textContent
    selectedWork.classList.toggle('missing', !entry)
    check.setAttribute('aria-pressed', String(member.check !== null))
    note.hidden = member.check === null
    // Do not overwrite what the writer is typing in.
    if (document.activeElement !== note) note.value = member.check?.note ?? ''
  }

  function renderForm(model: Model): void {
    // Passages alone have no author and no year to name: those forms are not offered.
    const passages = model.kind === 'group' && model.members.every((member) => whole(member.key))
    for (const option of formSelect.options)
      if (option !== otherForm)
        option.hidden = passages && (option.value === 'year' || option.value === 'author')
    if (model.kind !== 'group') {
      formSelect.value = pendingForm
      formSelect.setAttribute('aria-label', labels.form)
      formSelect.title = labels.form
      return
    }
    pendingForm = 'normal'
    const form = groupForm(model.members) ?? 'normal'
    const known = form in labels.forms
    otherForm.textContent = known ? '' : form
    otherForm.hidden = known
    if (known) formSelect.value = form
    else formSelect.selectedIndex = FORMS.length
    // With several works it says that the choice is for all of them, also as the tooltip.
    const name = model.members.length > 1 ? labels.formGroup(model.members.length) : labels.form
    formSelect.setAttribute('aria-label', name)
    formSelect.title = name
  }

  function renderProblems(): void {
    const found = config().problems()
    problems.hidden = found.length === 0
    problems.textContent = labels.problems(found.length)
    problems.title = found.join('\n')
  }

  function sync(): void {
    const model = current()
    if (model.kind !== 'group') selected = null
    else if (selectInserted) {
      const at = view.state.field(activeCiteField)
      const index =
        at?.kind === 'group' ? model.members.findIndex((c) => c.from === at.focusAt) : -1
      selected = index >= 0 ? index : null
      selectInserted = false
    } else if (selected !== null && selected >= model.members.length) selected = null
    search.placeholder =
      selected !== null && replacing
        ? labels.searchReplace
        : model.kind === 'group' || model.kind === 'marker'
          ? labels.searchMore
          : labels.search
    renderTokens(model)
    renderResults(model)
    renderDetail(model)
    renderForm(model)
    renderProblems()
  }

  /**
   * Done, by a key: what was typed is written, and the caret goes right behind the chip, where the
   * writing goes on. It stood wherever it was before the chip was clicked, maybe out of view. The
   * source of a block quote is drawn at the end of the quoted text, so it goes there.
   */
  function leave(): void {
    saveWords()
    const model = current()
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

  // --- events
  /** A key in a field of words: the list of works, taking one, and, at the end, the chips. */
  function typingKey(event: KeyboardEvent): void {
    const field_ = event.target as HTMLInputElement
    const model = current()
    const members = model.kind === 'group' ? model.members.length : 0
    const caret = field_.selectionStart === field_.selectionEnd ? field_.selectionStart : null
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length > 0) {
      active = Math.max(0, Math.min(rows.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
      renderResults(model)
    } else if (event.key === 'Enter') {
      // The work that is marked is taken. With none, what is typed stays words, and the editor is done.
      if (rows[active]) choose(rows[active])
      else leave()
    } else if (
      field_ === search &&
      event.key === 'Backspace' &&
      search.value === '' &&
      members > 0
    ) {
      // The first press selects the last work, the second takes it out.
      if (selected === null) {
        selected = members - 1
        replacing = true
        sync()
      } else removeAt(selected)
    } else if (
      field_ === search &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      search.value === '' &&
      members > 0
    ) {
      if (event.key === 'ArrowLeft')
        selected = selected === null ? members - 1 : Math.max(0, selected - 1)
      else selected = selected === null || selected >= members - 1 ? null : selected + 1
      replacing = selected !== null
      sync()
    } else if (event.key === 'Escape' && selected !== null && replacing) {
      selected = null
      replacing = false
      sync()
    } else if (field_ !== search && event.key === 'ArrowLeft' && caret === 0) {
      // From the words into the place of the chip before them, and on from the place into the words.
      const before = places[gaps.indexOf(field_) - 1]
      if (!before) return
      before.focus()
    } else if (field_ !== search && event.key === 'ArrowRight' && caret === field_.value.length) {
      const after = places[gaps.indexOf(field_)]
      if (!after) return
      after.focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  search.addEventListener('focus', () => {
    typing = search
    renderResults(current())
  })
  search.addEventListener('input', () => {
    typing = search
    unsaved.add(search)
    renderResults(current())
  })
  search.addEventListener('blur', saveWords)
  search.addEventListener('keydown', typingKey)

  formSelect.addEventListener('change', () => {
    const form = formSelect.value as (typeof FORMS)[number]
    const model = current()
    if (model.kind !== 'group') {
      pendingForm = form
      search.focus()
      return
    }
    const edits = unifyGroup(doc(), model.members, form === 'normal' ? null : form)
    if (edits.length > 0) dispatchEdit(edits)
  })
  check.addEventListener('click', () => {
    const model = current()
    if (model.kind !== 'group' || selected === null) return
    const member = model.members[selected]!
    const marked = member.check !== null
    const edit = setCheck(doc(), member, marked ? false : {})
    if (edit) dispatchEdit(edit)
    if (!marked) queueMicrotask(() => note.focus())
  })
  note.addEventListener('input', () => {
    const model = current()
    if (model.kind !== 'group' || selected === null) return
    const edit = setCheck(doc(), model.members[selected]!, { note: note.value })
    if (edit) dispatchEdit(edit)
  })

  // Escape closes the editor, Enter in a field of the row finishes; one undo history.
  dom.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault()
      leave()
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo(view)
      else undo(view)
    }
  })
  dom.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null
    if (next && dom.contains(next)) return
    queueMicrotask(() => {
      if (view.state.field(activeCiteField) !== null && !dom.contains(document.activeElement))
        closeCite(view)
    })
  })

  sync()
  keepTab(dom)
  return centered(view, {
    dom,
    mount() {
      search.focus()
    },
    update() {
      sync()
    },
  })
}

/** The editor, shown while a citation or a marker is open, or a new citation is being chosen. */
export const citeEditor: Extension = [
  activeCiteField,
  showTooltip.compute([activeCiteField, citeField, missingField], (state) => {
    const at = activeNew(state)
    if (at !== null) return { pos: at, above: false, arrow: false, create: createCiteEditor }
    const group = activeGroup(state)
    if (group) return { pos: group[0]!.from, above: false, arrow: false, create: createCiteEditor }
    const marker = activeMissing(state)
    return marker
      ? { pos: marker.from, above: false, arrow: false, create: createCiteEditor }
      : null
  }),
]
