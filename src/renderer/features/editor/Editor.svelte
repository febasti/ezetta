<script lang="ts">
  import {
    defaultKeymap,
    history,
    historyField,
    historyKeymap,
    redoDepth,
    undoDepth,
  } from '@codemirror/commands'
  import { syntaxTree } from '@codemirror/language'
  import {
    Annotation,
    Compartment,
    EditorSelection,
    EditorState,
    Prec,
    Transaction,
  } from '@codemirror/state'
  import type { Extension } from '@codemirror/state'
  import { EditorView, keymap, placeholder } from '@codemirror/view'
  import { readExcerpt } from '@core/excerpts/read'
  import { textInDocument } from '@core/excerpts/sheet'
  import { citationOverview } from '@core/typst/citations'
  import { blockQuoteWords, quoteMarks } from '@core/typst/quotes'
  import { codeAt } from '@core/typst/code'
  import { commentInputRule, formatsAt, paragraphStyleAt, urlAt } from '@core/typst/edit'
  import { typeOnGap } from '@core/typst/paragraphs'
  import { parseTypst } from '@core/typst/parser'
  import { isExcerpt } from '@core/project/paths'
  import { mount, onMount, unmount } from 'svelte'
  import { askedText } from '../../editor/asked'
  import { fits } from '../passages/fits.svelte'
  import { figureConfig, figureField, figureGridField } from '../../editor/figureState'
  import { citeConfig, citeField, missingField } from '../../editor/citeState'
  import { questionInput } from '../../editor/questionInput'
  import { questionConfig, questionField } from '../../editor/questionState'
  import { refConfig, refField } from '../../editor/refState'
  import { tableConfig, tableField } from '../../editor/tableState'
  import { mathConfig, mathField } from '../../editor/mathState'
  import { quoteConfig, quoteField } from '../../editor/quoteState'
  import { quoteInput } from '../../editor/quoteInput'
  import { codeConfig } from '../../editor/codeState'
  import { codeSettings } from './codeSettings'
  import { footnoteConfig, footnoteField } from '../../editor/footnoteState'
  import { excerptEditing, excerptConfig, excerptView, unlocked } from '../../editor/excerptState'
  import { justPut } from '../../editor/justPut'
  import { excerptTheme } from '../../editor/excerptWidget'
  import { excerptDesk } from './excerptDesk.svelte'
  import ExcerptOverview from './ExcerptOverview.svelte'
  import { excerptSettings, excerptTools } from './excerptSettings'
  import { passageUses } from './passageUses.svelte'
  import { sheetPassages } from './sheetPassages.svelte'
  import { sorting } from './sorting.svelte'
  import { excerptToolKeys } from '../../editor/excerptTools'
  import { marginNotes } from '../../editor/marginNotes'
  import { commentConfig } from '../../editor/commentState'
  import { markupExtension } from '../../editor/markup'
  import { sourceText } from '../../editor/source'
  import { focusExtension } from '../../editor/focus'
  import { cspNonceExtension, noBrowserProofing, writingTheme } from '../../editor/theme'
  import { overlayScrollbars } from '../../editor/overlayScrollbars'
  import { typstLanguage } from '../../editor/typst'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import { markupLabels } from '../../lib/markupLabels'
  import { keybindings } from '../../lib/keybindings.svelte'
  import { proofActive, ui } from '../../lib/ui.svelte'
  import { project } from '../sidebar/project.svelte'
  import { termInput } from './termInput'
  import {
    codeKeymap,
    editorKeymap,
    listKeymap,
    paragraphKeymap,
    quoteKeymap,
    tabKeymap,
  } from './editorCommands'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { tableLabelsFacet, tableToolbar } from './tableToolbar'
  import { editorCompletion } from './completion'
  import { proof } from '../proof/proof.svelte'
  import { proofConfig, proofing } from './proofing'
  import { searchExtension } from '../../editor/search'
  import { limitedSearch } from '../../lib/limitedSearch'
  import { search } from './search.svelte'
  import { unifyCitationGroups } from './citeGroups'
  import { citeEditor, citeLabelsFacet } from './citeEditor'
  import { recentWorks } from '@core/bib/search'
  import { literature } from '../literature/literature.svelte'
  import { crossRefSettings } from './crossRefs'
  import { headingNumbering } from '../export/numbering.svelte'
  import { refEditor, refLabelsFacet } from './refEditor'
  import { mathEditor } from './mathEditor'
  import { mathLabels } from './mathLabels'
  import { mathService } from './mathService'
  import { showPlace } from '../../editor/scrollPlace'
  import { textSelection } from '../../editor/textSelection'
  import { footnoteEditor, mountNoteEditor, noteKeymapFacet } from './footnoteEditor'
  import { countSelectedWords } from './selectedWords.svelte'
  import { mountNoteText } from './noteText'
  import { openEditorContextMenu } from './editorContextMenu'
  import { citePages } from './citePages'
  import { citeLabels } from './citeLabels'
  import { figureLabels } from './figureLabels'
  import { placeFigure } from '../../editor/figureWidget'
  import { placeGrid } from '../../editor/figureGridWidget'
  import { GRID_ROLES } from '@core/typst/figureGrids'
  import { rolePicker } from './roleMenu'
  import { footnoteLabels } from './footnoteLabels'
  import { questionSettings, questions } from '../questions/questions.svelte'
  import { questionCard } from './questionCard'
  import { quoteLabels } from './quoteLabels'
  import { tableLabels } from './tableLabels'
  import { mountCellEditor } from './cellEditor'
  import {
    chooseAndPutBeside,
    chooseAndReplace,
    imageFilesOf,
    importFiles,
    pictureOfText,
  } from './images'
  import { pasteText, rememberCopies } from './pasteText'
  import { skipGaps } from '../../editor/paragraphCaret'
  import { editor } from './editorSession.svelte'
  import type { EditorHandle } from './editorSession.svelte'

  interface Props {
    initial: string
    label: string
    lang: string
    /** Offset to place the cursor at, when the sheet was opened from the continuous view. */
    cursor?: number
  }
  let { initial, label, lang, cursor }: Props = $props()

  let host = $state<HTMLDivElement>()
  let view: EditorView | undefined
  /** Marks changes that come from outside (a reload), so they are not saved again as edits. */
  const external = Annotation.define<boolean>()
  // The undo history, emptied when the text is read again from disk (`setContent`).
  const undoHistory = new Compartment()
  const markup = new Compartment()
  const notes = new Compartment()
  const comments = new Compartment()
  const figures = new Compartment()
  const tables = new Compartment()
  const quotes = new Compartment()
  const codes = new Compartment()
  const cites = new Compartment()
  const refs = new Compartment()
  const asks = new Compartment()
  const proofC = new Compartment()
  const shortcuts = new Compartment()
  /**
   * The keys of the text's commands: in the sheet, and in a note that is open for writing, where
   * they go through `editor.run`, which knows what a note takes.
   */
  const shortcutKeys = (): Extension => [
    keymap.of(editorKeymap()),
    noteKeymapFacet.of(editorKeymap((_view, command) => editor.run(command.id))),
  ]
  const focus = new Compartment()
  const excerpts = new Compartment()
  /** An excerpt: its passages are locked, and with Quelltext on nothing of it is typed into. */
  const isExcerptSheet = isExcerpt(editor.path ?? '')
  if (isExcerptSheet) {
    excerptDesk.follow()
    passageUses.follow()
  } else sheetPassages.follow()
  /** What stands under an excerpt's title: a part of the page that its text only makes room for. */
  const overview = document.createElement('div')
  const labels = new Compartment()

  /**
   * Gives `compartment` what `make` returns whenever `key` (the settings it is made from, compared
   * as JSON) or the language of the interface changes: what is made holds words in that language.
   * Before the editor exists there is nothing to change: it is created with the settings of the
   * moment.
   */
  function reconfigureWhen(compartment: Compartment, key: () => unknown, make: () => Extension) {
    let last: string | undefined
    $effect(() => {
      const next = JSON.stringify([key(), i18n.locale])
      if (next === last) return
      last = next
      view?.dispatch({ effects: compartment.reconfigure(make()) })
    })
  }

  /** The words of the windows over the text (cross-references, citations, tables, formulas). */
  function labelSettings(): Extension {
    return [
      refLabelsFacet.of({
        editor: i18n.t('xref.editor'),
        search: i18n.t('xref.search'),
        empty: i18n.t('xref.empty'),
        none: (query) => i18n.t('xref.none', { query }),
        elsewhere: (tab, query) => i18n.t('xref.elsewhere', { tab, query }),
        tabs: {
          all: i18n.t('xref.tab.all'),
          sec: i18n.t('xref.tab.sec'),
          fig: i18n.t('xref.tab.fig'),
          tbl: i18n.t('xref.tab.tbl'),
          eq: i18n.t('xref.tab.eq'),
          lst: i18n.t('xref.tab.lst'),
        },
        here: i18n.t('xref.here'),
        now: i18n.t('xref.now'),
        inSheet: i18n.t('xref.inSheet'),
        inOther: (sheet) => i18n.t('xref.inOther', { sheet }),
        goTo: i18n.t('xref.goTo'),
        remove: i18n.t('xref.remove'),
        missing: i18n.t('xref.missingNote', { label: '{label}' }),
        excluded: i18n.t('xref.excludedNote', { label: '{label}' }),
        failed: i18n.t('xref.failed'),
      }),
      citeLabelsFacet.of({
        pages: citePages(),
        editor: i18n.t('cite.editor'),
        line: i18n.t('cite.line'),
        first: i18n.t('cite.first'),
        other: i18n.t('cite.other'),
        hintFirst: i18n.t('cite.hintFirst'),
        hintMore: i18n.t('cite.hintMore'),
        notFound: i18n.t('cite.notFound'),
        recent: i18n.t('cite.recent'),
        resultsEmpty: i18n.t('cite.resultsEmpty'),
        resultsNone: (query) => i18n.t('cite.resultsNone', { query }),
        here: i18n.t('cite.here'),
        instead: (work) => i18n.t('cite.instead', { work }),
        count: (count) => i18n.t('cite.count', { count }),
        missingRow: i18n.t('cite.needed'),
        missingRowDetail: i18n.t('cite.neededDetail'),
        unmarkRow: i18n.t('cite.unmark'),
        unmarkRowDetail: i18n.t('cite.unmarkDetail'),
        place: i18n.t('cite.supplement'),
        kind: i18n.t('cite.kind'),
        kinds: {
          page: i18n.t('cite.kind.page'),
          chapter: i18n.t('cite.kind.chapter'),
          section: i18n.t('cite.kind.section'),
          paragraph: i18n.t('cite.kind.paragraph'),
          volume: i18n.t('cite.kind.volume'),
          book: i18n.t('cite.kind.book'),
          part: i18n.t('cite.kind.part'),
          verse: i18n.t('cite.kind.verse'),
          line: i18n.t('cite.kind.line'),
          column: i18n.t('cite.kind.column'),
          folio: i18n.t('cite.kind.folio'),
          note: i18n.t('cite.kind.note'),
          figure: i18n.t('cite.kind.figure'),
          table: i18n.t('cite.kind.table'),
          issue: i18n.t('cite.kind.issue'),
          opus: i18n.t('cite.kind.opus'),
          'sub-verbo': i18n.t('cite.kind.sub-verbo'),
        },
        form: i18n.t('cite.form'),
        forms: {
          normal: i18n.t('cite.form.normal'),
          prose: i18n.t('cite.form.prose'),
          year: i18n.t('cite.form.year'),
          author: i18n.t('cite.form.author'),
          none: i18n.t('cite.form.none'),
        },
        check: i18n.t('cite.check'),
        checkNote: i18n.t('cite.checkNoteLabel'),
        checkNotePlaceholder: i18n.t('cite.checkNotePlaceholder'),
        remove: i18n.t('cite.remove'),
        problems: (count) => i18n.t('cite.problems', { count }),
      }),
      tableLabelsFacet.of({
        toolbar: i18n.t('table.toolbar'),
        rows: (count) => i18n.t('table.rows', { count }),
        columns: (count) => i18n.t('table.columns', { count }),
        rowAbove: i18n.t('table.rowAbove'),
        rowBelow: i18n.t('table.rowBelow'),
        columnLeft: i18n.t('table.columnLeft'),
        columnRight: i18n.t('table.columnRight'),
        deleteRows: (count) => i18n.t('table.deleteRows', { count }),
        deleteColumns: (count) => i18n.t('table.deleteColumns', { count }),
        stretch: (count) => i18n.t('table.stretch', { count }),
        fit: i18n.t('table.fit'),
        align: i18n.t('table.align'),
        alignLeft: i18n.t('table.alignLeft'),
        alignCenter: i18n.t('table.alignCenter'),
        alignRight: i18n.t('table.alignRight'),
        header: { word: i18n.t('table.header.word'), name: i18n.t('table.header') },
        merge: { word: i18n.t('table.merge.word'), name: i18n.t('table.merge') },
        split: { word: i18n.t('table.split.word'), name: i18n.t('table.split') },
        footer: { word: i18n.t('table.footer.word'), name: i18n.t('table.footer') },
        subhead: i18n.t('table.subhead'),
        plainRow: i18n.t('table.plainRow'),
        headerRows: i18n.t('table.headerRows'),
        footerRows: i18n.t('table.footerRows'),
        caption: { word: i18n.t('table.caption.word'), name: i18n.t('table.caption') },
        remove: i18n.t('table.remove'),
      }),
      mathConfig.of({ service: mathService, labels: mathLabels() }),
    ]
  }

  function focusSettings() {
    return focusExtension({ typewriter: ui.typewriter })
  }

  /** How footnotes are shown and numbered here, from the project and the display setting. */
  function noteSettings() {
    return footnoteConfig.of({
      mode: ui.footnoteMode,
      mountEditor: mountNoteEditor,
      drawText: (target, host, source, wrap, onSize) =>
        mountNoteText(host, target, source, { wrap, onSize }),
      restart: project.snapshot?.footnoteRestart ?? 'continuous',
      offsets: editor.path ? project.footnoteOffsets(editor.path) : { offset: 0, chapterOffset: 0 },
      labels: footnoteLabels(),
      onLayout: ({ layout, left, width }) => {
        editor.setNotesLayout(layout)
        ui.column = layout === 'margin' ? { left, width } : null
      },
    })
  }

  function excerptExtension(): Extension {
    if (!isExcerptSheet) return excerptConfig.of(sheetPassages.settings())
    return [
      excerptConfig.of({
        ...excerptSettings(),
        sorting: sorting.settings(),
        tools: excerptTools(overview, {
          workOf: () => excerptDesk.work,
          take: (view, keys) => excerptDesk.take(view, keys),
          setPrinted: (mark, printed) => excerptDesk.setPrinted(mark, printed),
        }),
      }),
      EditorState.readOnly.of(ui.showSource),
    ]
  }

  /** Where comments are shown here: in the text, or beside it in the margin. */
  function commentSettings() {
    return commentConfig.of({
      mode: ui.commentMode,
      labels: {
        marker: (text) => i18n.t('comment.label', { text }),
        card: (text) => i18n.t('comment.edit', { text }),
        field: i18n.t('toolbar.comment'),
        remove: i18n.t('comment.remove'),
        empty: i18n.t('comment.empty'),
      },
    })
  }

  /** How images are numbered and labelled here. The word before the number follows the language of
   * the text (the project's), not of the interface. */
  function figureSettings() {
    return figureConfig.of({
      offset: editor.path ? project.figureOffset(editor.path) : 0,
      supplement: headingNumbering.captionSupplement('fig', project.snapshot?.language ?? 'de'),
      separator: headingNumbering.captionMark('fig'),
      page: headingNumbering.page,
      labels: figureLabels(),
      pick: (target, from) => void chooseAndReplace(target, from),
      pickRole: rolePicker(placeFigure),
      pickBeside: (target, from) => void chooseAndPutBeside(target, from),
      pickGridRole: rolePicker(placeGrid, GRID_ROLES),
    })
  }

  /** The quotation marks of the project's language, and when a quote is long enough to offer a block. */
  function quoteSettings() {
    return quoteConfig.of({
      marks: quoteMarks(project.snapshot?.language ?? 'de', project.snapshot?.quoteStyle),
      blockFromWords: blockQuoteWords(project.snapshot?.citationStyle ?? ''),
      blockMarks: project.snapshot?.quoteBlockMarks ?? false,
      labels: quoteLabels(),
    })
  }

  /** The bibliography, and the language that words such as "und" and "o. J." come from. */
  function citeSettings() {
    return citeConfig.of({
      lookup: bibliography.lookup,
      all: () => bibliography.entries,
      language: project.snapshot?.language ?? 'de',
      problems: () => bibliography.problemTexts(),
      recent: () =>
        recentWorks(editor.liveCitations?.works ?? [], editor.view?.state.selection.main.head ?? 0),
      count: (key) => literature.uses.get(key) ?? 0,
      labels: citeLabels(),
    })
  }

  reconfigureWhen(
    cites,
    () => [bibliography.version, project.snapshot?.language, i18n.locale],
    citeSettings,
  )

  /** What cross-references point at: the project's targets, with this sheet's own as typed. */
  function refSettings() {
    return refConfig.of(crossRefSettings({ livePath: editor.path }))
  }

  /** Spelling and grammar: the settings of the project, the dictionaries, and how to ask the checker. */
  function proofSettings() {
    const settings = proof.settings
    return proofConfig.of({
      enabled: proofActive() && proof.knowsLanguage,
      state: proof.state,
      language: settings.language,
      level: settings.level,
      disabledRules: settings.disabledRules,
      disabledCategories: settings.disabledCategories,
      words: proof.words,
      ignored: proof.ignoredSet(),
      version: proof.version,
      labels: {
        category: {
          spelling: i18n.t('proof.category.spelling'),
          grammar: i18n.t('proof.category.grammar'),
          style: i18n.t('proof.category.style'),
          typography: i18n.t('proof.category.typography'),
        },
        ignore: i18n.t('proof.ignore'),
        disableRule: i18n.t('proof.disableRule'),
        addToProject: i18n.t('proof.addToProject'),
        addToPersonal: i18n.t('proof.addToPersonal'),
        suggestions: i18n.t('proof.suggestions'),
        noSuggestion: i18n.t('proof.noSuggestion'),
        moreActions: i18n.t('proof.moreActions'),
      },
      check: async (units) => {
        const result = await window.api.proof.check({
          language: settings.language,
          level: settings.level,
          disabledRules: [...settings.disabledRules],
          disabledCategories: [],
          units: units.map((unit) => unit.annotation),
        })
        if (!result.ok) return null
        if (!result.value.ok) {
          proof.state = result.value.state
          return null
        }
        return result.value.results
      },
      onIssues: (issues) => editor.setIssues(issues),
      onChecking: (checking) => editor.setProofChecking(checking),
      act: {
        ignore: (issue) => proof.ignore(issue),
        disableRule: (ruleId) => void proof.disableRule(ruleId),
        addWord: (scope, word) => void proof.addWord(scope, word),
      },
    })
  }

  reconfigureWhen(
    proofC,
    () => [
      proofActive(),
      proof.state,
      proof.version,
      proof.settings,
      proof.words.size,
      i18n.locale,
    ],
    () => {
      if (proofActive()) void proof.start()
      return proofSettings()
    },
  )

  reconfigureWhen(
    refs,
    () => [
      project.targetSheets,
      project.snapshot?.language,
      editor.path,
      i18n.locale,
      headingNumbering.current,
      headingNumbering.supplements,
    ],
    refSettings,
  )

  reconfigureWhen(
    asks,
    () => [questions.version, questions.status],
    () => questionConfig.of(questionSettings()),
  )

  /** The questions of the sheet are looked for. */
  function syncQuestions(target: EditorView): void {
    questions.seen(
      'sheet',
      target.state.field(questionField).map(({ question }) => question),
      ui.showSource,
    )
  }

  reconfigureWhen(
    quotes,
    () => [
      project.snapshot?.language,
      project.snapshot?.citationStyle,
      project.snapshot?.quoteBlockMarks,
      project.snapshot?.quoteStyle,
      i18n.locale,
    ],
    quoteSettings,
  )

  reconfigureWhen(
    codes,
    () => [
      i18n.locale,
      headingNumbering.captionSeparators,
      editor.path ? project.listingOffset(editor.path) : 0,
    ],
    () => codeConfig.of(codeSettings(editor.path)),
  )

  /** How tables are numbered and labelled here (the word follows the language of the text). */
  function tableSettings() {
    return tableConfig.of({
      offset: editor.path ? project.tableOffset(editor.path) : 0,
      supplement: headingNumbering.captionSupplement('tbl', project.snapshot?.language ?? 'de'),
      separator: headingNumbering.captionMark('tbl'),
      labels: tableLabels(),
      mountEditor: mountCellEditor,
    })
  }

  reconfigureWhen(
    tables,
    () => [
      project.snapshot?.language,
      editor.path ? project.tableOffset(editor.path) : 0,
      i18n.locale,
      headingNumbering.supplements,
      headingNumbering.captionSeparators,
    ],
    tableSettings,
  )

  reconfigureWhen(
    figures,
    () => [
      project.snapshot?.language,
      editor.path ? project.figureOffset(editor.path) : 0,
      headingNumbering.supplements,
      headingNumbering.captionSeparators,
      headingNumbering.page,
    ],
    figureSettings,
  )

  reconfigureWhen(
    notes,
    () => [
      ui.footnoteMode,
      project.snapshot?.footnoteRestart,
      editor.path ? project.footnoteOffsets(editor.path) : null,
    ],
    noteSettings,
  )

  reconfigureWhen(comments, () => [ui.commentMode, i18n.locale], commentSettings)

  // "Show source" switches hiding of syntax on and off without recreating the editor.
  reconfigureWhen(
    markup,
    () => ui.showSource,
    () => markupExtension({ showSource: ui.showSource, labels: markupLabels }),
  )

  reconfigureWhen(
    excerpts,
    () =>
      isExcerptSheet
        ? [
            ui.excerptContext,
            ui.showSource,
            bibliography.version,
            project.snapshot?.language,
            excerptDesk.work,
            sorting.signature,
          ]
        : sheetPassages.signature,
    excerptExtension,
  )

  reconfigureWhen(focus, () => ui.typewriter, focusSettings)

  reconfigureWhen(labels, () => null, labelSettings)

  // A shortcut the writer sets in the settings applies to the open editor at once.
  reconfigureWhen(shortcuts, () => keybindings.signature, shortcutKeys)

  /** Tells the toolbar and the status bar what is at the caret. */
  function syncToolState(target: EditorView): void {
    const { from, to, head } = target.state.selection.main
    const doc = sourceText(target.state)
    const tree = syntaxTree(target.state)
    editor.setParagraph(paragraphStyleAt(tree, doc, head))
    editor.setToolState(
      formatsAt({ doc, tree, from, to }),
      codeAt({ doc, tree, from, to }),
      undoDepth(target.state) > 0,
      redoDepth(target.state) > 0,
    )
  }

  /** Gives the notes panel the sheet's footnotes. */
  /** Tells the list of cited works what the sheet cites, a moment after typing stops. */
  let citationsTimer: ReturnType<typeof setTimeout> | undefined
  function syncCitations(target: EditorView, delay = 300): void {
    clearTimeout(citationsTimer)
    // What an excerpt names is its own work, which is not cited by that.
    if (isExcerptSheet) return
    citationsTimer = setTimeout(() => {
      const doc = target.state.doc.toString()
      const text = textInDocument(doc, editor.isPrinted)
      editor.setCitations(
        citationOverview(text, text === doc ? syntaxTree(target.state) : parseTypst(text)),
      )
    }, delay)
  }

  function syncNotes(target: EditorView): void {
    editor.setNotes(
      target.state.field(footnoteField).map(({ number, text, contentFrom, contentTo }) => ({
        number,
        text,
        source: target.state.sliceDoc(contentFrom, contentTo),
      })),
    )
  }

  /** Where the caret starts in a sheet opened afresh: before its first word, past the marks of a
   * heading on the first line (at 0 it would stand in front of the faint `=`, apart from the text). */
  const startOf = (text: string): number =>
    /^=+[ \t]+/.exec(text)?.[0].length ?? (isExcerptSheet ? headEnd(text) : 0)

  /** In an excerpt it is the line under what the file says of itself. */
  function headEnd(text: string): number {
    const head = readExcerpt(parseTypst(text), text).head
    return head ? head.to + 1 : 0
  }

  onMount(() => {
    const extensions: Extension[] = [
      undoHistory.of(history()),
      textSelection,
      EditorView.lineWrapping,
      // The first sheet of a project says how to begin, for as long as nothing is written on it.
      project.hasOneSheet ? placeholder(i18n.t('editor.firstSheet')) : [],
      // Our shortcuts win over CodeMirror's defaults (for example Mod-i selects the parent syntax node).
      // The keys follow the writer's choices, also while the editor is open.
      Prec.high(shortcuts.of(shortcutKeys())),
      Prec.high(keymap.of(listKeymap())),
      Prec.high(keymap.of(quoteKeymap())),
      Prec.high(keymap.of(codeKeymap())),
      // Below the markup's own keys (a heading's hidden label, atomic units), above the defaults.
      keymap.of(paragraphKeymap()),
      skipGaps,
      rememberCopies,
      keymap.of([...defaultKeymap, ...historyKeymap]),
      // Last of all: Tab stays in the text where no key map above has a use for it.
      keymap.of(tabKeymap()),
      typstLanguage.extension,
      markup.of(markupExtension({ showSource: ui.showSource, labels: markupLabels })),
      citeField,
      missingField,
      cites.of(citeSettings()),
      citeEditor,
      editorCompletion,
      excerptView,
      excerptEditing,
      excerptToolKeys,
      excerptTheme,
      isExcerptSheet ? excerptDesk.listener : sheetPassages.listener,
      excerpts.of(excerptExtension()),
      refField,
      refs.of(refSettings()),
      refEditor,
      asks.of(questionConfig.of(questionSettings())),
      questionCard,
      proofC.of(proofSettings()),
      proofing,
      searchExtension({ onState: (state) => search.receive(state), limited: limitedSearch }),
      unifyCitationGroups,
      quoteField,
      quotes.of(quoteSettings()),
      codes.of(codeConfig.of(codeSettings(editor.path))),
      tableField,
      tables.of(tableSettings()),
      tableToolbar,
      figures.of(figureSettings()),
      figureField,
      figureGridField,
      mathField,
      labels.of(labelSettings()),
      mathEditor,
      notes.of(noteSettings()),
      footnoteField,
      comments.of(commentSettings()),
      marginNotes,
      footnoteEditor,
      countSelectedWords,
      justPut,
      focus.of(focusSettings()),
      writingTheme,
      overlayScrollbars,
      askedText((view) => fits.follow(view)),
      ...cspNonceExtension(),
      noBrowserProofing(lang, label),
      termInput(),
      // Typing the closing == of ==text== turns it into a comment.
      EditorView.inputHandler.of((target, from, to, text) => {
        if (from !== to || text !== '=') return false
        const change = commentInputRule(
          target.state.doc.toString(),
          from,
          text,
          syntaxTree(target.state),
        )
        if (!change) return false
        target.dispatch({
          changes: change,
          selection: { anchor: change.from + change.insert.length },
          userEvent: 'input.type',
        })
        return true
      }),
      questionInput(() => ui.showSource || !questions.ready),
      // Quotation marks are written as Typst sets them. With Quelltext on, what is typed stays
      // as typed.
      quoteInput(() => ui.showSource),
      // Typing on the empty line after a paragraph starts a paragraph of its own: Typst would
      // join a line that follows with a single line break to the one above. With Quelltext on,
      // what is typed stays as typed.
      EditorView.inputHandler.of((target, from, to, text) => {
        const { state } = target
        // Only an empty line can be such a line: the whole text is read for nothing else.
        if (
          ui.showSource ||
          state.selection.ranges.length !== 1 ||
          state.doc.lineAt(from).length > 0
        )
          return false
        if (text.includes('\n')) return false
        const result = typeOnGap(
          { doc: target.state.doc.toString(), tree: syntaxTree(target.state), from, to },
          text,
        )
        if (!result) return false
        target.dispatch({
          changes: result.changes,
          selection: { anchor: result.anchor },
          userEvent: 'input.type',
        })
        return true
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((tr) => tr.annotation(external)))
          editor.edited()
        if (update.docChanged || update.selectionSet) syncToolState(update.view)
        if (update.docChanged) syncCitations(update.view)
        const found = update.state.field(footnoteField)
        if (found !== update.startState.field(footnoteField)) syncNotes(update.view)
        if (update.state.field(questionField) !== update.startState.field(questionField))
          syncQuestions(update.view)
      }),
      EditorView.domEventHandlers({
        blur: () => void editor.flushOnBlur(),
        // Pasted and dropped images go into the project's assets folder and become figures.
        // Text becomes paragraphs as Typst reads them (`pasteText.ts`), also text that comes with
        // a picture of itself.
        paste: (event, target) => {
          const files = imageFilesOf(event.clipboardData)
          if (files.length === 0 || pictureOfText(event.clipboardData))
            return pasteText(event, target)
          event.preventDefault()
          void importFiles(target, files)
          return true
        },
        dragover: (event) => {
          if (!event.dataTransfer?.types.includes('Files')) return false
          event.preventDefault()
          return true
        },
        drop: (event, target) => {
          const files = imageFilesOf(event.dataTransfer)
          if (files.length === 0) return false
          event.preventDefault()
          const at = target.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined
          void importFiles(target, files, at)
          return true
        },
        contextmenu: (event, target) => {
          openEditorContextMenu(target, event)
          return true
        },
        // Cmd-click (Ctrl-click elsewhere) opens a link in the system browser.
        click: (event, target) => {
          if (!(event.metaKey || event.ctrlKey)) return false
          const pos = target.posAtCoords({ x: event.clientX, y: event.clientY })
          if (pos === null) return false
          const url = urlAt({
            doc: target.state.doc.toString(),
            tree: syntaxTree(target.state),
            from: pos,
            to: pos,
          })
          if (!url) return false
          void call(window.api.app.openExternal({ url }))
          return true
        },
      }),
    ]
    // The sheet comes back (from the other pane, or after a look at another sheet): its undo
    // history comes with it, if its text is the file's text (it was saved when it left). Otherwise
    // it starts fresh from the file. Without a place to go to, the caret is where it was left.
    const kept = editor.takeRestore(initial)
    const anchor = Math.min(cursor ?? kept?.caret ?? startOf(initial), initial.length)
    let state: EditorState | null = null
    if (kept) {
      try {
        state = EditorState.fromJSON(kept.json, { extensions }, { history: historyField }).update({
          selection: EditorSelection.cursor(anchor),
        }).state
      } catch {
        state = null // a state that cannot be read again: the sheet opens fresh from the file
      }
    }
    const created = new EditorView({
      parent: host!,
      state:
        state ??
        EditorState.create({ doc: initial, selection: EditorSelection.cursor(anchor), extensions }),
    })
    view = created
    const handle: EditorHandle = {
      view: created,
      getContent: () => created.state.doc.toString(),
      // The text on disk takes the place of the editor's, and the history starts anew: an edit
      // made before, undone in the new text, would put old words into it.
      setContent: (text) => {
        created.dispatch({
          changes: { from: 0, to: created.state.doc.length, insert: text },
          effects: undoHistory.reconfigure([]),
          annotations: [external.of(true), unlocked.of(true), Transaction.addToHistory.of(false)],
        })
        created.dispatch({ effects: undoHistory.reconfigure(history()) })
      },
      focus: () => created.focus(),
    }
    editor.attach(handle)
    syncToolState(created)
    syncNotes(created)
    syncQuestions(created)
    syncCitations(created, 0)
    // A sheet that was just created is being named; the name field keeps the focus.
    if (project.renaming === null) created.focus()
    const mounted = isExcerptSheet ? mount(ExcerptOverview, { target: overview }) : null
    if (!isExcerptSheet) sheetPassages.attach(created)
    else if (editor.path) excerptDesk.attach(created, editor.path)
    const scroll = editor.initialScroll
    if (scroll === undefined && cursor === undefined && kept) {
      // Back in a sheet that was left: it shows what it showed then.
      if (kept.scroll) showPlace(created, kept.scroll)
    } else if (scroll !== undefined) {
      // It takes the place of a pane that was being read: the text stays where it was.
      showPlace(created, scroll)
    } else if (cursor !== undefined) {
      created.dispatch({
        effects: EditorView.scrollIntoView(created.state.selection.main, { y: 'center' }),
      })
    }
    return () => {
      editor.setNotes([])
      questions.seen('sheet', [])
      editor.setIssues([])
      editor.setNotesLayout('none')
      clearTimeout(citationsTimer)
      editor.setCitations(null)
      ui.column = null
      editor.detach(handle)
      if (mounted) {
        excerptDesk.detach()
        void unmount(mounted)
      } else sheetPassages.detach()
      view = undefined
      created.destroy()
    }
  })
</script>

<div class="editor" bind:this={host}></div>

<style>
  .editor {
    height: 100%;
    min-height: 0;
  }
  .editor > :global(.cm-editor) {
    height: 100%;
  }
</style>
