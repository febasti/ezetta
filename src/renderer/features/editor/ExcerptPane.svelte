<script lang="ts">
  import { mount, onDestroy, onMount, unmount, untrack } from 'svelte'
  import { createFlowView } from '../../editor/flowView'
  import type { FlowView } from '../../editor/flowView'
  import { unchoose } from '../../editor/excerptBeside'
  import type { ExcerptConfig } from '../../editor/excerptState'
  import { placeInSight, showPlace } from '../../editor/scrollPlace'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import { menuState, openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { ui } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import { bibliography } from '../bibliography/bibliography.svelte'
  import { project } from '../sidebar/project.svelte'
  import BesideOverview from './BesideOverview.svelte'
  import { besideDesk } from './excerptBeside.svelte'
  import { excerptSettings, excerptTools } from './excerptSettings'
  import { flowSettings } from './flowSettings'
  import { split } from './split.svelte'

  /**
   * An excerpt beside the sheet that is written in: the source next to the text. It is read here,
   * and unlike a sheet a press does not move the editor over: it chooses a passage, whose words go
   * into the text at the caret.
   */
  interface Props {
    path: string
  }
  let { path }: Props = $props()

  const name = $derived(project.sheetLabel(path))
  const overview = document.createElement('div')
  let host = $state<HTMLDivElement>()
  let which = $state<HTMLElement>()
  let flow: FlowView | null = null
  let ticket = 0
  /** What the editor had here, when the two just traded places. */
  const left = split.left

  besideDesk.begin()
  besideDesk.follow()

  function config(): ExcerptConfig {
    const tools = excerptTools(overview, {
      workOf: () => besideDesk.work,
      take: null,
      setPrinted: (mark, printed) => besideDesk.setPrinted(mark, printed),
    })
    return { ...excerptSettings(), tools, beside: besideDesk.config() }
  }

  /** Reads the file, and shows it. */
  async function load(): Promise<void> {
    const mine = ++ticket
    const read = await call(window.api.project.readSheet({ path }))
    if (mine !== ticket || !read || !host) return
    besideDesk.read(read.content)
    if (flow) return flow.setContent(read.content)
    flow = createFlowView({
      ...flowSettings(path),
      excerpt: config(),
      showSource: false,
      parent: host,
      sources: [{ path, title: '', content: read.content }],
      label: i18n.t('excerpt.beside', { name }),
      labels: { meta: () => '', openSheet: () => name },
      single: true,
      // A press beside the passages only lets go of the chosen one.
      handlers: { open: () => flow && unchoose(flow.view) },
    })
    if (left?.scroll) showPlace(flow.view, left.scroll)
  }
  $effect(() => {
    void project.contentStamp
    untrack(() => void load())
  })

  // What the passages say of themselves, and which are shown.
  $effect(() => {
    void ui.excerptContext
    void bibliography.version
    void project.snapshot?.language
    void i18n.locale
    const { work, uses, uncitedOnly, color, chosen } = besideDesk
    void [work, uses, uncitedOnly, color, chosen]
    untrack(() => flow?.setExcerpt(config()))
  })

  onMount(() => {
    const mounted = mount(BesideOverview, {
      target: overview,
      props: { view: () => flow?.view ?? null },
    })
    return () => void unmount(mounted)
  })

  split.readScroll = (offset) => (flow ? placeInSight(flow.view, offset) : null)
  onDestroy(() => {
    ticket += 1
    flow?.destroy()
    flow = null
  })

  const others = (): MenuItem[] =>
    project.excerpts.map((one) => ({
      label: one.title,
      ...(one.preview[1] ? { name: one.preview[1][1] } : {}),
      detail: i18n.t('excerpt.passages', { count: one.passageCount }),
      checked: one.path === path,
      onselect: () => split.openBeside(one.path),
    }))
</script>

<section class="beside" aria-label={i18n.t('excerpt.beside', { name })}>
  <header>
    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the name of what is shown, which opens the menu to choose another -->
    <button
      type="button"
      class="which"
      aria-haspopup="menu"
      aria-expanded={menuState.current !== null && menuState.current.opener === which}
      title={i18n.t('excerpt.other')}
      bind:this={which}
      onclick={(event) => openDropdown(event.currentTarget, others)}
    >
      <span>{name}</span><Icon name="chevron-down" size={14} />
    </button>
    <Button size="sm" onclick={() => void besideDesk.edit()}>{i18n.t('excerpt.edit')}</Button>
    <IconButton icon="x" size="sm" label={i18n.t('split.close')} onclick={() => split.close()} />
  </header>
  <div class="view" bind:this={host}></div>
</section>

<style>
  /* The source stands on the ground of the sidebar and a size smaller: the chapter is the page. */
  .beside {
    --text-writing: 16px;
    --line-writing: 1.55;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    background: var(--color-sidebar);
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
    height: var(--bar-height);
    padding: 0 var(--sp-8);
    border-bottom: 1px solid var(--color-separator);
  }
  .which {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
    height: var(--control-sm);
    margin-right: auto;
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: none;
    color: var(--color-label);
    font: var(--type-emphasis);
    cursor: default;
  }
  .which span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .which :global(svg) {
    color: var(--color-label-secondary);
  }
  .which:hover,
  .which[aria-expanded='true'] {
    background: var(--color-control);
  }
  .which:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .view {
    flex: 1;
    min-height: 0;
  }
  .view > :global(.cm-editor) {
    height: 100%;
  }
</style>
