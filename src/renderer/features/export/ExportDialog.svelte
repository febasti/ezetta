<script lang="ts">
  import { ELEMENTS, GROUPS, isListed } from '@core/export/elements'
  import { untrack } from 'svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { preview } from './preview.svelte'
  import PropertiesPanel from '../templates/PropertiesPanel.svelte'
  import ExportPanel from './ExportPanel.svelte'
  import PreviewPane from './PreviewPane.svelte'
  import { FOLDER, MAIN, OPTIONS, PALETTE, STARTER, TEMPLATES, exporting } from './export.svelte'
  import FolderPanel from './FolderPanel.svelte'
  import {
    FOLDER_ICON,
    GROUP_ICONS,
    MAIN_ICON,
    OPTIONS_ICON,
    PALETTE_ICON,
    STARTER_ICON,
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
    const group = ELEMENTS.find((e) => e.id === exporting.elementId && isListed(e.id))?.group
    if (group) expanded = group
  })

  // The pages follow the profile: another template, an option, the citation style.
  $effect(() => {
    if (!exporting.open) return
    void JSON.stringify(exporting.profile)
    exporting.refreshPreview()
  })

  // The pages follow the element that is chosen, once for each choice: where it first stands.
  let followed = ''
  $effect(() => {
    const element = exporting.open && exporting.half === 'design' ? panel : ''
    if (element === '' || element === TEMPLATES) {
      if (!exporting.open) followed = ''
      return
    }
    if (preview.status !== 'ready' || followed === element) return
    followed = element
    untrack(() => preview.showElement(element))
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
  /** Something in the dialog, to find it by. */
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
   * a half-typed value is not written by the closing. From the templates Escape leads back to the
   * pages. Escape again, or anywhere else, closes.
   */
  function onEscape(): void {
    const active = document.activeElement
    if (isField(active) && entered?.field === active && active.value !== entered.text) {
      active.value = entered.text
      active.dispatchEvent(new Event('input', { bubbles: true }))
      typedIn.delete(active)
      return
    }
    if (exporting.choosingTemplate) {
      exporting.choosingTemplate = false
      return
    }
    void exporting.close()
  }

  // What is typed in the fields of both parts is followed on the dialog around them.
  $effect(() => {
    const dialog = columns?.closest<HTMLElement>('[role="dialog"]')
    if (!dialog) return
    const onFocusin = (event: Event): void => {
      if (!isField(event.target)) return
      entered = { field: event.target, text: event.target.value }
      typedIn.delete(event.target)
    }
    const onInput = (event: Event): void => {
      if (isField(event.target) && event.isTrusted) typedIn.add(event.target)
    }
    const onChange = (event: Event): void => {
      if (!isField(event.target)) return
      typedIn.delete(event.target)
      if (entered?.field === event.target)
        entered = { field: event.target, text: event.target.value }
    }
    dialog.addEventListener('focusin', onFocusin)
    dialog.addEventListener('input', onInput)
    dialog.addEventListener('change', onChange)
    return () => {
      dialog.removeEventListener('focusin', onFocusin)
      dialog.removeEventListener('input', onInput)
      dialog.removeEventListener('change', onChange)
    }
  })

  /** What kind a template is, under its name. */
  const kindOf = (t: { builtin: boolean; typst: boolean }): string =>
    i18n.t(
      t.builtin
        ? 'templates.kind.builtin'
        : t.typst
          ? 'templates.typst.kind'
          : 'templates.kind.own',
    )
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
    sideWidth={exporting.half === 'document' ? 'wide' : 'medium'}
    position="center"
    onclose={() => void exporting.close()}
    onescape={onEscape}
  >
    {#snippet side()}
      <div class="halves">
        <Segmented
          stretch
          label={i18n.t('export.title')}
          value={exporting.half}
          options={[
            { value: 'document', label: i18n.t('export.panel') },
            { value: 'design', label: i18n.t('export.design') },
          ]}
          onchange={(half) => exporting.showHalf(half)}
        />
      </div>
      {#if exporting.half === 'document'}
        <ExportPanel />
      {:else}
        <!-- The parts of the template: its elements in groups, its colours and its options. -->
        <nav class="sidebar" use:scrollbar aria-label={i18n.t('templates.elements')}>
          {#if template}
            {@const chosen = panel === TEMPLATES}
            {@const show = () => (exporting.choosingTemplate = !exporting.choosingTemplate)}
            <ListRow
              title={template.name[lang]}
              subtitle={kindOf(template)}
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
                <span class="chevron"><Icon name="selector" size={14} /></span>
              {/snippet}
            </ListRow>
          {/if}
          <div class="parts">
            {#if exporting.isTypst}
              <!-- A Typst template has no elements to set: its own main file stands for all of them. -->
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
              <!-- With a Typst template the project can also be saved as a Typst folder. -->
              {@render row(
                FOLDER_ICON,
                i18n.t('templates.typst.save.short'),
                panel === FOLDER,
                null,
                () => (exporting.elementId = FOLDER),
              )}
            {:else}
              {#each GROUPS as group (group.id)}
                {@const entries = ELEMENTS.filter((e) => e.group === group.id && isListed(e.id))}
                {@const open = expanded === group.id}
                {@const icon = GROUP_ICONS[group.id] ?? 'file'}
                {#if entries.length === 1}
                  {@const e = entries[0]!}
                  {@render row(
                    icon,
                    e[lang],
                    e.id === panel,
                    null,
                    () => (exporting.elementId = e.id),
                  )}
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
              {@render row(
                PALETTE_ICON,
                i18n.t('export.colours'),
                panel === PALETTE,
                null,
                () => (exporting.elementId = PALETTE),
              )}
              {@render row(
                OPTIONS_ICON,
                i18n.t('templates.options'),
                panel === OPTIONS,
                null,
                () => (exporting.elementId = OPTIONS),
              )}
            {/if}
          </div>
        </nav>
      {/if}
    {/snippet}

    <div class="columns" bind:this={columns}>
      {#if panel === TEMPLATES}
        <TemplateList />
      {:else}
        {#if exporting.half === 'design'}
          <div class="properties" use:scrollbar bind:this={properties}>
            {#if panel === MAIN}
              <MainPanel />
            {:else if panel === STARTER}
              <StarterPanel />
            {:else if panel === FOLDER}
              <FolderPanel />
            {:else}
              <PropertiesPanel />
            {/if}
          </div>
        {/if}
        <PreviewPane />
      {/if}
    </div>
  </Dialog>
{/if}

<style>
  /* Which half is shown: the same switch at the same place in both. */
  .halves {
    flex: none;
    width: 196px;
    margin: 0 var(--sp-8) var(--sp-16);
  }
  .columns {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .sidebar {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .parts {
    margin-top: var(--sp-8);
  }
  /* The template at the top of the list: a small picture of it before its name. */
  .taster {
    display: block;
    width: var(--sp-32);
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
  .chevron {
    display: inline-flex;
    align-items: center;
    color: var(--color-label-tertiary);
  }
  /* The errors of a main file: a number the eye is drawn to. */
  .count {
    display: inline-flex;
    color: var(--color-warning);
    font: var(--type-emphasis);
  }
  /* The values take as much as their names and fields need; the pages keep the rest. */
  .properties {
    flex: none;
    box-sizing: border-box;
    width: clamp(376px, 31vw, 460px);
    min-height: 0;
    overflow-y: auto;
    padding: 0 var(--sp-8) var(--sp-16) var(--sp-16);
    border-right: 1px solid var(--color-separator);
  }
</style>
