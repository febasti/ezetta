<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { createFlowView } from '../../editor/flowView'
  import type { FlowView } from '../../editor/flowView'
  import { placeInSight, showPlace } from '../../editor/scrollPlace'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import { ui } from '../../lib/ui.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import { questionSettings, questions } from '../questions/questions.svelte'
  import { project } from '../sidebar/project.svelte'
  import { editor } from './editorSession.svelte'
  import { flowSettings } from './flowSettings'
  import { besidePassages } from './sheetPassages.svelte'
  import { split } from './split.svelte'

  /**
   * The pane read beside the editor: a sheet drawn like the text, read-only. A click into it moves
   * the editor here (`split.activate`). It shows the file as it is on disk, and follows it when it
   * changes; when the editor has the same sheet open, it follows the typing instead.
   *
   * The passages of a scrapsheet are for the text beside it: a press chooses one, and it goes in at
   * the caret, as from an excerpt (`gives`).
   */
  interface Props {
    path: string
    gives?: boolean
  }
  let { path, gives = false }: Props = $props()

  let host = $state<HTMLDivElement>()
  let flow: FlowView | null = null
  let ticket = 0
  /** What the editor had here, when the two just traded places. */
  const left = split.left
  const sameAsEditor = $derived(path === editor.path)
  const name = $derived(project.sheetLabel(path))

  if (untrack(() => gives)) besidePassages.follow()
  $effect(() => {
    void besidePassages.signature
    void i18n.locale
    if (gives) untrack(() => flow?.setExcerpt(besidePassages.besideSettings()))
  })
  /** Shows new text of the sheet. */
  function setContent(text: string): void {
    flow?.setContent(text)
    if (gives && flow) besidePassages.attach(flow.view)
  }

  /** Builds the view for the sheet's text. */
  function show(text: string): void {
    flow?.destroy()
    flow = createFlowView({
      ...flowSettings(path),
      ...(gives ? { excerpt: besidePassages.besideSettings() } : {}),
      parent: host!,
      sources: [{ path, title: '', content: text }],
      label: i18n.t('split.label', { name }),
      labels: { meta: () => '', openSheet: () => name },
      single: true,
      handlers: { open: (_path, offset) => void activate(offset) },
    })
    if (left?.scroll) showPlace(flow.view, left.scroll)
    if (gives) besidePassages.attach(flow.view)
    questions.seen('read', flow.asked())
  }

  async function activate(offset: number): Promise<void> {
    await split.activate(offset, (target, cursor, options) =>
      project.openSheet(target, cursor, options),
    )
  }

  // A new sheet in the pane: the text the editor left here, drawn at once where the editor was
  // scrolled to, else the text of the editor when it is the same sheet, else the file.
  $effect(() => {
    const current = path
    if (!host) return
    void untrack(async () => {
      const mine = ++ticket
      const live = left?.text ?? (current === editor.path ? editor.currentText() : null)
      const text =
        live ?? (await call(window.api.project.readSheet({ path: current })))?.content ?? null
      if (mine !== ticket || text === null) return
      show(text)
    })
  })

  // The file changed on disk (another program, a restore): show what it holds now.
  $effect(() => {
    void project.contentStamp
    untrack(() => {
      if (!flow || sameAsEditor) return
      const mine = ++ticket
      void call(window.api.project.readSheet({ path })).then((result) => {
        if (mine !== ticket || !result || !flow) return
        setContent(result.content)
        questions.seen('read', flow.asked())
      })
    })
  })

  // The same sheet as the editor's: follow the typing, a moment after it pauses.
  $effect(() => {
    void editor.liveVersion
    if (!sameAsEditor) return
    const timer = setTimeout(() => {
      const text = editor.currentText()
      if (text !== null) setContent(text)
    }, 300)
    return () => clearTimeout(timer)
  })

  $effect(() => {
    const showSource = ui.showSource
    flow?.setShowSource(showSource)
  })

  // An answer to a question in the text came.
  $effect(() => {
    void questions.version
    flow?.setQuestions(questionSettings())
  })

  split.readScroll = (offset) => (flow ? placeInSight(flow.view, offset) : null)

  onDestroy(() => {
    ticket += 1
    questions.seen('read', [])
    flow?.destroy()
    flow = null
    if (gives) besidePassages.detach()
  })
</script>

<section class="side" aria-label={i18n.t('split.label', { name })}>
  <header class="bar">
    <span class="name" title={name}>{name}</span>
    <span class="hint">{i18n.t('split.hint')}</span>
    <IconButton icon="x" size="sm" label={i18n.t('split.close')} onclick={() => split.close()} />
  </header>
  <div class="view cm-beside" bind:this={host}></div>
</section>

<style>
  .side {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  /* What the pane shows, and that a click makes it the one written in: floating in its corner,
   * so the two texts start level. */
  .side {
    position: relative;
  }
  .bar {
    position: absolute;
    z-index: 2;
    top: var(--sp-12);
    right: var(--sp-16);
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    max-width: calc(100% - 2 * var(--sp-16));
    padding: var(--sp-4) var(--sp-4) var(--sp-4) var(--sp-8);
    border-radius: var(--r-md);
    background: color-mix(in srgb, var(--color-window) 88%, transparent);
    box-shadow: 0 0 0 1px var(--color-separator);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    backdrop-filter: blur(6px);
  }
  .name {
    overflow: hidden;
    color: var(--color-label);
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hint {
    color: var(--color-label-secondary);
    white-space: nowrap;
  }
  .view {
    flex: 1;
    min-height: 0;
  }
  .view > :global(.cm-editor) {
    height: 100%;
  }
</style>
