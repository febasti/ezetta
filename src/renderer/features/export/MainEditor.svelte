<script lang="ts">
  import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
  import { EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
  import { Decoration, EditorView, keymap, lineNumbers } from '@codemirror/view'
  import type { DecorationSet } from '@codemirror/view'
  import { onMount } from 'svelte'
  import { overlayScrollbars } from '../../editor/overlayScrollbars'
  import { cspNonceExtension } from '../../editor/theme'
  import { mainTokens } from './mainTokens'

  /**
   * The field for the main file of a Typst template: lines of code as written, in the mono face,
   * with their numbers, since the compiler names a mistake by its line. The lines it found fault
   * with are marked.
   */
  interface Props {
    value: string
    /** The lines the compiler found fault with, counted from 1. */
    marked?: readonly number[]
    label: string
    disabled?: boolean
    onchange: (text: string) => void
  }
  let { value, marked = [], label, disabled = false, onchange }: Props = $props()

  let host: HTMLDivElement
  let view: EditorView | undefined

  const setMarked = StateEffect.define<readonly number[]>()
  const markedLine = Decoration.line({ class: 'cm-main-marked' })
  const markedLines = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(lines, tr) {
      for (const effect of tr.effects)
        if (effect.is(setMarked)) {
          const builder = new RangeSetBuilder<Decoration>()
          for (const n of [...new Set(effect.value)].sort((a, b) => a - b))
            if (n >= 1 && n <= tr.state.doc.lines)
              builder.add(tr.state.doc.line(n).from, tr.state.doc.line(n).from, markedLine)
          return builder.finish()
        }
      // A mark stays with its line while the text around it changes.
      return lines.map(tr.changes)
    },
    provide: (field) => EditorView.decorations.from(field),
  })

  /** The colours of the words (`mainTokens`), read again when the text changes: the file is a few lines. */
  const colours = (state: EditorState): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>()
    for (const token of mainTokens(state.doc.toString()))
      builder.add(token.from, token.to, Decoration.mark({ class: token.className }))
    return builder.finish()
  }
  const coloured = StateField.define<DecorationSet>({
    create: colours,
    update: (set, tr) => (tr.docChanged ? colours(tr.state) : set),
    provide: (field) => EditorView.decorations.from(field),
  })

  const theme = EditorView.theme({
    // As high as the field, which takes the room of its panel: a long file scrolls in it.
    '&': {
      height: '100%',
      color: 'var(--color-label)',
      backgroundColor: 'transparent',
      fontSize: '12px',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)', lineHeight: '18px' },
    '.cm-content': { padding: 'var(--sp-8) 0', caretColor: 'var(--color-label)' },
    '.cm-line': { padding: '0 var(--sp-8)' },
    '.cm-gutters': {
      border: '0',
      backgroundColor: 'transparent',
      color: 'var(--color-label-tertiary)',
    },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 var(--sp-4) 0 0' },
    '.cm-main-marked': { backgroundColor: 'var(--color-danger-ground)' },
  })

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': label,
            spellcheck: 'false',
            autocapitalize: 'off',
          }),
          EditorView.editable.of(!disabled),
          markedLines,
          coloured,
          overlayScrollbars,
          ...cspNonceExtension(),
          theme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onchange(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.dispatch({ effects: setMarked.of(marked) })
    return () => view?.destroy()
  })

  // A text that comes from outside (the proposal put back, another template) takes the field's place.
  $effect(() => {
    const text = value
    if (!view || view.state.doc.toString() === text) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
  $effect(() => {
    const lines = marked
    view?.dispatch({ effects: setMarked.of(lines) })
  })
</script>

<div class="field" bind:this={host}></div>

<style>
  /* The field is the panel: no frame of its own, the text on the dialog's ground, as high as the
     panel, which scrolls with it. */
  .field {
    flex: 1;
    min-height: 160px;
    overflow: hidden;
  }
</style>
