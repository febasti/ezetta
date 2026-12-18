<script lang="ts">
  import { ELEMENTS, GROUPS, isListed } from '@core/export/elements'
  import { tick } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import { preview } from './preview.svelte'
  import PropertiesPanel from '../templates/PropertiesPanel.svelte'
  import ExportPanel from './ExportPanel.svelte'
  import PreviewPane from './PreviewPane.svelte'
  import { EXPORT, FOLDER, MAIN, OPTIONS, STARTER, TEMPLATES, exporting } from './export.svelte'
  import FolderPanel from './FolderPanel.svelte'
  import {
    EXPORT_ICON,
    FOLDER_ICON,
    GROUP_ICONS,
    MAIN_ICON,
    OPTIONS_ICON,
    STARTER_ICON,
    TYPST_ICON,
  } from './groupIcons'
  import StarterPanel from './StarterPanel.svelte'
  import MainPanel from './MainPanel.svelte'
  import TemplateList from './TemplateList.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  const lang = $derived(i18n.locale)
  const detail = $derived(exporting.detail)
  const panel = $derived(exporting.elementId)
  /** The template the dialog is about: the export's, and the one whose elements are listed. */
  const template = $derived(exporting.list.find((t) => t.id === exporting.selectedId))

  /** The group that is open in the list: one at a time, or none. The group of the chosen element opens. */
  let expanded = $state<string | null>(null)
  $effect(() => {
    const group = ELEMENTS.find((e) => e.id === exporting.elementId)?.group
    if (group) expanded = group
  })

  // The pages follow the profile: another template, an option, the citation style.
  $effect(() => {
    if (!exporting.open) return
    void JSON.stringify(exporting.profile)
    exporting.refreshPreview()
  })

  // Another panel is read from its top, wherever the one before was left.
  let properties = $state<HTMLDivElement>()
  $effect(() => {
    void exporting.elementId
    if (properties) properties.scrollTop = 0
  })

  /** A row of the list works as a button: a click, Return, or the space bar. */
  const press =
    (action: () => void) =>
    (event: KeyboardEvent): void => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      action()
    }

  type Field = HTMLInputElement | HTMLTextAreaElement
  const isField = (node: unknown): node is Field =>
    (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
    !node.closest('.cm-editor')
  let columns = $state<HTMLDivElement>()
  /** The field that has the focus, with the text it had when it got it. */
  let entered: { field: Field; text: string } | null = null
  /** The fields that were typed in since they got the focus or wrote their value. */
  const typedIn = new WeakSet<Field>()

  /** Whether this dialog is the one on top: a question or a small window over it has the keys. */
  function onTop(target: EventTarget | null): boolean {
    const own = columns?.closest('[role="dialog"]')
    const around =
      target instanceof Element ? target.closest('[role="dialog"], [role="alertdialog"]') : null
    if (around) return around === own
    return (
      document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]')
        .length === 1
    )
  }

  /**
   * Cmd+Z takes the last change to the template back, and with Shift (or Cmd+Y) it is made again.
   * A field that is being typed in keeps the keys for its own text, and so does the main file of
   * a Typst template, which has its own steps.
   */
  function onKeydown(event: KeyboardEvent): void {
    if (!exporting.open || !(event.metaKey || event.ctrlKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    const target = event.target
    if (target instanceof Element && target.closest('.cm-editor')) return
    if (!onTop(target) || (isField(target) && typedIn.has(target))) return
    const again = key === 'y' || event.shiftKey
    if (again ? !exporting.canRedo : !exporting.canUndo) return
    event.preventDefault()
    void (again ? exporting.redoValues() : exporting.undoValues())
  }

  /**
   * Escape in a field that was typed in gives the field back what it had, and the dialog stays:
   * a half-typed value is not written by the closing. Escape again, or anywhere else, closes.
   */
  function onEscape(): void {
    const active = document.activeElement
    if (isField(active) && entered?.field === active && active.value !== entered.text) {
      active.value = entered.text
      active.dispatchEvent(new Event('input', { bubbles: true }))
      typedIn.delete(active)
      return
    }
    void exporting.close()
  }

  /** What the last export did, while no other one is running. */
  const outcome = $derived(exporting.busy ? null : exporting.result)

  /** The footer's word on a failed export leads to what the compiler said, at the panel's top. */
  function showResult(): void {
    exporting.elementId = EXPORT
    if (properties) properties.scrollTop = 0
  }
  // An export that failed is read at once: its panel shows from the top, where the reasons are.
  $effect(() => {
    const result = exporting.result
    if (result && !result.ok && result.reason !== 'cancelled' && properties)
      properties.scrollTop = 0
  })

  /** The summary in the footer leads to the list of what is open, in the panel of the export. */
  async function showOpen(): Promise<void> {
    exporting.elementId = EXPORT
    await tick()
    document
      .querySelector(`.properties section[aria-label="${i18n.t('export.warnings')}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
</script>

{#snippet row(
  icon: IconName | undefined,
  label: string,
  selected: boolean,
  extra: string | number | null,
  onclick: () => void,
)}
  <ListRow
    {icon}
    title={label}
    {selected}
    role="button"
    tabindex={0}
    aria-selected={undefined}
    aria-current={selected ? 'true' : undefined}
    {onclick}
    onkeydown={press(onclick)}
  >
    {#snippet accessory()}
      {#if extra !== null}
        <span class="count" title={i18n.t('export.open', { count: Number(extra) })}>{extra}</span>
      {/if}
    {/snippet}
  </ListRow>
{/snippet}

<svelte:window onkeydown={onKeydown} />

{#if exporting.open && exporting.info && exporting.profile && detail}
  <Dialog
    title={i18n.t('export.title')}
    closeLabel={i18n.t('export.close')}
    width="workspace"
    height="workspace"
    position="center"
    onclose={() => void exporting.close()}
    onescape={onEscape}
  >
    {#snippet footer()}
      <!-- What the writer needs to know before pressing the button, in view on every panel. -->
      <div class="status">
        {#if exporting.info?.warnings}
          {#if exporting.openCount > 0}
            <span class="mark open"><Icon name="warning" size={16} /></span>
            <Link onclick={() => void showOpen()}>
              {i18n.t('export.open', { count: exporting.openCount })}
            </Link>
          {:else}
            <span class="mark"><Icon name="circle-check" size={16} /></span>
            <span>{i18n.t('export.none')}</span>
          {/if}
        {/if}
        {#if preview.busy}
          <span class="quiet">· {i18n.t('preview.loading')}</span>
        {:else if preview.status === 'ready'}
          <span class="quiet">· {i18n.t('export.pages', { count: preview.pages })}</span>
        {/if}
      </div>
      <!-- What the last export did stands beside the button that started it: the panel that says
           more may be another one, or scrolled away. -->
      {#if outcome?.ok}
        <div class="outcome" data-outcome="saved">
          <span class="mark"><Icon name="circle-check" size={16} /></span>
          <span class="saved" title={outcome.path}>{i18n.t('export.result.saved')}</span>
          <Button size="sm" onclick={() => void exporting.showFile('open')}>
            {i18n.t('export.result.open')}
          </Button>
          <Button size="sm" onclick={() => void exporting.showFile('reveal')}>
            {i18n.t('export.result.reveal')}
          </Button>
        </div>
      {:else if outcome && outcome.reason !== 'cancelled'}
        <div class="outcome" data-outcome="failed">
          <span class="mark failed"><Icon name="warning" size={16} /></span>
          <Link onclick={showResult}>{i18n.t('export.result.failed')}</Link>
        </div>
      {/if}
      <Button
        variant="primary"
        size="lg"
        disabled={exporting.busy || !exporting.info?.compiler}
        onclick={() => void exporting.run()}
      >
        {exporting.busy ? i18n.t('export.running') : i18n.t('export.run')}
      </Button>
    {/snippet}

    <div
      class="columns"
      bind:this={columns}
      onfocusin={(event) => {
        if (!isField(event.target)) return
        entered = { field: event.target, text: event.target.value }
        typedIn.delete(event.target)
      }}
      oninput={(event) => {
        if (isField(event.target) && event.isTrusted) typedIn.add(event.target)
      }}
      onchange={(event) => {
        if (!isField(event.target)) return
        typedIn.delete(event.target)
        if (entered?.field === event.target)
          entered = { field: event.target, text: event.target.value }
      }}
    >
      <!-- One list leads to everything: the template at its top, the document's settings, then the
           elements of the template in groups. -->
      <nav class="sidebar" use:scrollbar aria-label={i18n.t('templates.elements')}>
        {#if template}
          {@const chosen = panel === TEMPLATES}
          {@const show = () => (exporting.elementId = TEMPLATES)}
          <ListRow
            title={template.name[lang]}
            subtitle={i18n.t('templates.current')}
            selected={chosen}
            role="button"
            tabindex={0}
            aria-selected={undefined}
            aria-current={chosen ? 'true' : undefined}
            aria-label={i18n.t('templates.choose', { name: template.name[lang] })}
            onclick={show}
            onkeydown={press(show)}
          >
            {#snippet leading()}
              <span class="taster" class:waiting={!exporting.thumbnails[template.id]}>
                {#if exporting.thumbnails[template.id]}
                  <img src={exporting.thumbnails[template.id]} alt="" draggable="false" />
                {/if}
              </span>
            {/snippet}
            {#snippet accessory()}
              <span class="chevron">
                {#if template.builtin}<Icon name="lock" size={12} />{:else if template.typst}<Icon
                    name={TYPST_ICON}
                    size={12}
                  />{/if}
                <Icon name="chevron-right" size={14} />
              </span>
            {/snippet}
          </ListRow>
        {/if}
        <h3>{i18n.t('export.group')}</h3>
        {@render row(
          EXPORT_ICON,
          i18n.t('export.panel'),
          panel === EXPORT,
          exporting.openCount > 0 ? exporting.openCount : null,
          () => (exporting.elementId = EXPORT),
        )}
        {#if exporting.isTypst}
          <!-- With a Typst template the project can also be saved as a Typst folder. -->
          {@render row(
            FOLDER_ICON,
            i18n.t('templates.typst.save.short'),
            panel === FOLDER,
            null,
            () => (exporting.elementId = FOLDER),
          )}
          <!-- A Typst template has no elements to set: its own main file stands for all of them. -->
          <h3>{i18n.t('templates.typst.group')}</h3>
          {@render row(
            MAIN_ICON,
            i18n.t('templates.typst.main'),
            panel === MAIN,
            exporting.mainProblems.some((p) => p.severity === 'error')
              ? exporting.mainProblems.filter((p) => p.severity === 'error').length
              : null,
            () => (exporting.elementId = MAIN),
          )}
          {@render row(
            STARTER_ICON,
            i18n.t('templates.typst.starter.short'),
            panel === STARTER,
            null,
            () => (exporting.elementId = STARTER),
          )}
        {:else}
          <h3>{i18n.t('templates.elements')}</h3>
          {#each GROUPS as group (group.id)}
            {@const entries = ELEMENTS.filter((e) => e.group === group.id && isListed(e.id))}
            {@const open = expanded === group.id}
            {@const icon = GROUP_ICONS[group.id] ?? 'file'}
            {#if entries.length === 1}
              {@const e = entries[0]!}
              {@render row(icon, e[lang], e.id === panel, null, () => (exporting.elementId = e.id))}
            {:else}
              {@const toggle = () => (expanded = open ? null : group.id)}
              <ListRow
                {icon}
                title={group[lang]}
                role="button"
                tabindex={0}
                aria-selected={undefined}
                aria-expanded={open}
                onclick={toggle}
                onkeydown={press(toggle)}
              >
                {#snippet accessory()}
                  <span class="chevron"
                    ><Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} /></span
                  >
                {/snippet}
              </ListRow>
              {#if open}
                <div class="entries" role="group" aria-label={group[lang]}>
                  {#each entries as e (e.id)}
                    <ListRow
                      title={e[lang]}
                      depth={1}
                      selected={e.id === panel}
                      role="button"
                      tabindex={0}
                      aria-selected={undefined}
                      aria-current={e.id === panel ? 'true' : undefined}
                      onclick={() => (exporting.elementId = e.id)}
                      onkeydown={press(() => (exporting.elementId = e.id))}
                    />
                  {/each}
                </div>
              {/if}
            {/if}
          {/each}
          <h3>{i18n.t('templates.options.group')}</h3>
          {@render row(
            OPTIONS_ICON,
            i18n.t('templates.options'),
            panel === OPTIONS,
            null,
            () => (exporting.elementId = OPTIONS),
          )}
        {/if}
      </nav>

      <div class="properties" use:scrollbar bind:this={properties}>
        {#if panel === TEMPLATES}
          <TemplateList />
        {:else if panel === EXPORT}
          <ExportPanel />
        {:else if panel === MAIN}
          <MainPanel />
        {:else if panel === STARTER}
          <StarterPanel />
        {:else if panel === FOLDER}
          <FolderPanel />
        {:else}
          <PropertiesPanel />
        {/if}
      </div>

      <PreviewPane />
    </div>
  </Dialog>
{/if}

<style>
  /* Three parts: the list of what can be set, the values of the one chosen, and the pages, which
     have the most room. */
  .columns {
    display: flex;
    gap: var(--sp-16);
    height: 100%;
    min-height: 0;
  }
  /* The list lies on the sidebar's ground, as the list of a window does. */
  .sidebar {
    flex: none;
    width: 224px;
    min-height: 0;
    overflow-y: auto;
    padding: var(--sp-8);
    border-radius: var(--r-lg);
    background: var(--color-sidebar);
  }
  h3 {
    margin: var(--sp-16) 0 var(--sp-4);
    padding: 0 var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* The template at the top of the list: a small picture of it before its name. */
  .taster {
    display: block;
    width: var(--control-lg);
    overflow: hidden;
    border-radius: 2px;
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
  }
  /* Every picture has the shape of a taster; of a whole page (a Typst template's) the top shows. */
  .taster {
    aspect-ratio: 90 / 63;
  }
  .taster img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
    pointer-events: none;
  }
  .status {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--sp-8);
    min-width: 0;
    color: var(--color-label);
    font: var(--type-body);
  }
  .mark {
    display: inline-flex;
    color: var(--color-success);
  }
  .mark.open {
    color: var(--color-warning);
  }
  .mark.failed {
    color: var(--color-danger);
  }
  .outcome {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    color: var(--color-label);
    font: var(--type-body);
  }
  .saved {
    margin-right: var(--sp-4);
  }
  .quiet {
    color: var(--color-label-secondary);
  }
  .chevron {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    color: var(--color-label-tertiary);
  }
  /* What is still open in the export: a number the eye is drawn to, not one among the others. */
  .count {
    display: inline-flex;
    color: var(--color-warning);
    font: var(--type-emphasis);
  }
  /* The values take as much as their names and fields need; the pages keep the rest. */
  .properties {
    flex: none;
    width: clamp(416px, 32vw, 480px);
    min-height: 0;
    overflow-y: auto;
    /* Room for the scrollbar, clear of the buttons in the panels' right margin. */
    padding-right: var(--sp-8);
  }
</style>
