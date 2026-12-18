<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { openContextMenu } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { roving } from '../../lib/roving'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { exporting } from './export.svelte'
  import { TYPST_ICON } from './groupIcons'

  const lang = $derived(i18n.locale)

  type Entry = (typeof exporting.list)[number]
  /** The writer's own templates first, then those that come with the app; each by its name. */
  const sorted = $derived(
    [...exporting.list].sort(
      (a, b) =>
        Number(a.builtin) - Number(b.builtin) || a.name[lang].localeCompare(b.name[lang], lang),
    ),
  )
  /** The template that is chosen: what the buttons under the pictures are about. */
  const current = $derived(exporting.list.find((t) => t.id === exporting.selectedId))
  const own = $derived(current !== undefined && !current.builtin && !exporting.busy)
  /** Nothing is added while an export runs or a template is being fetched. */
  const idle = $derived(!exporting.busy && !exporting.adding)

  /** Makes a template the chosen one, unless it is: what a menu does is done to the chosen one. */
  const chosen = (t: Entry): Promise<void> =>
    t.id === exporting.selectedId ? Promise.resolve() : exporting.select(t.id)

  /** Loading a template from a file: the menu of the list, and the last item of a template's menu. */
  const loadItem = (): MenuItem => ({
    label: i18n.t('templates.file.load'),
    disabled: exporting.busy,
    onselect: () => void exporting.importFile(),
  })

  /**
   * The menu of a template, on a right click: a copy of any template; renaming, saving as a file and
   * deleting only a template of the writer's own (a bundled one is in every copy of the app). The
   * template is chosen first, as a row of the sidebar is.
   */
  function menuOf(t: Entry): MenuItem[] {
    const ready = chosen(t)
    const then = (action: () => Promise<void>) => () => void ready.then(action)
    const own = !t.builtin && !exporting.busy
    return [
      {
        label: i18n.t('templates.duplicate'),
        disabled: exporting.busy,
        onselect: then(() => exporting.duplicate()),
      },
      {
        label: i18n.t('templates.rename'),
        disabled: !own,
        onselect: then(() => exporting.rename()),
      },
      {
        label: i18n.t('templates.file.save'),
        disabled: !own || t.typst,
        onselect: then(() => exporting.exportFile()),
      },
      { separator: true },
      loadItem(),
      { separator: true },
      {
        label: i18n.t('templates.remove'),
        disabled: !own,
        danger: true,
        onselect: then(() => exporting.remove()),
      },
    ]
  }

  /** F2 renames a template of the writer's own and Delete deletes it, as in the sidebar. */
  function onKey(event: KeyboardEvent, t: Entry): void {
    if (t.builtin || exporting.busy) return
    if (event.key === 'F2') void chosen(t).then(() => exporting.rename())
    else if (event.key === 'Delete' || event.key === 'Backspace')
      void chosen(t).then(() => exporting.remove())
    else return
    event.preventDefault()
  }
</script>

<!-- All templates in the place of the pages: a picture of each, the chosen one marked, and under them
     what can be done with the chosen one, as buttons (a right click on a picture offers the same),
     and the ways to more. A double click, or the button, leads back to the pages. -->
<section class="templates" aria-label={i18n.t('templates.title')}>
  <header class="head">
    <h3>{i18n.t('templates.pick')}</h3>
  </header>
  <!-- The empty part of the list has a menu of its own: a template from a file. -->
  <div
    class="grid"
    use:scrollbar
    use:roving={{ items: '.card', direction: 'grid', chosen: ['[aria-current="true"]'] }}
    role="group"
    aria-label={i18n.t('templates.list')}
    oncontextmenu={(e) => e.target === e.currentTarget && openContextMenu(e, [loadItem()])}
  >
    {#each sorted as t (t.id)}
      {@const selected = t.id === exporting.selectedId}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a template is a taster of its page, a control of its own -->
      <button
        type="button"
        class="card"
        class:selected
        aria-current={selected ? 'true' : undefined}
        title={t.builtin
          ? `${t.name[lang]} · ${i18n.t('templates.builtin')}`
          : t.typst
            ? `${t.name[lang]} · ${i18n.t('templates.typst.kind')}`
            : t.name[lang]}
        disabled={exporting.busy}
        onclick={() => void exporting.select(t.id)}
        ondblclick={() => (exporting.choosingTemplate = false)}
        oncontextmenu={(e) => openContextMenu(e, menuOf(t))}
        onkeydown={(e) => onKey(e, t)}
      >
        <span class="page" class:waiting={!exporting.thumbnails[t.id]}>
          {#if exporting.thumbnails[t.id]}
            <img src={exporting.thumbnails[t.id]} alt="" draggable="false" />
          {/if}
        </span>
        <span class="name">
          <span class="text">{t.name[lang]}</span>
          {#if !t.builtin}<span class="own" aria-hidden="true"
              ><Icon name={t.typst ? TYPST_ICON : 'pencil'} size={12} /></span
            >{/if}
        </span>
      </button>
    {/each}
  </div>

  <footer class="foot">
    {#if current}
      <div class="actions" role="group" aria-label={current.name[lang]}>
        <span class="chosen">{current.name[lang]}</span>
        <Button size="sm" disabled={exporting.busy} onclick={() => void exporting.duplicate()}>
          {i18n.t('templates.duplicate')}
        </Button>
        {#if !current.builtin}
          <Button size="sm" icon="pencil" disabled={!own} onclick={() => void exporting.rename()}>
            {i18n.t('templates.rename')}
          </Button>
          {#if !current.typst}
            <Button size="sm" disabled={!own} onclick={() => void exporting.exportFile()}>
              {i18n.t('templates.file.save')}
            </Button>
          {/if}
          <Button size="sm" icon="trash" disabled={!own} onclick={() => void exporting.remove()}>
            {i18n.t('templates.remove')}
          </Button>
        {/if}
      </div>
    {/if}
    <!-- More templates: from a file, or one that is not made for the app (from Typst Universe, or a
         folder with one). -->
    <div class="actions" role="group" aria-label={i18n.t('templates.more')}>
      <Button
        size="sm"
        variant="plain"
        disabled={exporting.busy}
        onclick={() => void exporting.importFile()}
      >
        {i18n.t('templates.file.load')}
      </Button>
      <Button size="sm" variant="plain" disabled={!idle} onclick={() => void exporting.addTypst()}>
        {i18n.t('templates.typst.add')}
      </Button>
      <Button
        size="sm"
        variant="plain"
        disabled={!idle}
        onclick={() => void exporting.addTypstFolder()}
      >
        {i18n.t('templates.typst.folder')}
      </Button>
    </div>
    <Button variant="primary" onclick={() => (exporting.choosingTemplate = false)}>
      {i18n.t('templates.pick.done')}
    </Button>
  </footer>
</section>

<style>
  .templates {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--color-panel);
  }
  .head {
    display: flex;
    flex: none;
    align-items: center;
    height: 52px;
    padding: 0 var(--sp-16);
  }
  h3 {
    margin: 0;
    font: var(--type-emphasis);
  }
  /* As many pictures in a line as there is room for, so the templates are seen together. */
  .grid {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(auto-fill, minmax(152px, 1fr));
    gap: var(--sp-4) var(--sp-8);
    align-content: start;
    min-height: 0;
    padding: 0 var(--sp-16) var(--sp-16);
    overflow-y: auto;
  }
  /* A template is a small picture of its first page and its name under it; the chosen one lies on
   * the selection's ground. */
  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
    padding: var(--sp-8) var(--sp-4) var(--sp-4);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label);
    font: var(--type-caption);
    cursor: default;
  }
  .card.selected {
    background: var(--color-selection);
  }
  .card:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  /* A taster of the template: a small page cut from its text, its name as the heading
   * (`core/export/miniature.ts`); until it is drawn, a blank one of the same shape. */
  .page {
    display: block;
    width: 148px;
    max-width: 100%;
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
  }
  /* Every picture has the shape of a taster; of a whole page (a Typst template's) the top shows. */
  .page {
    aspect-ratio: 90 / 63;
  }
  .page img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
    pointer-events: none;
  }
  .name {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-4);
    min-width: 0;
  }
  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .own {
    display: inline-flex;
    flex: none;
    color: var(--color-label-tertiary);
  }
  .foot {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: var(--sp-8) var(--sp-16);
    align-items: center;
    justify-content: flex-end;
    padding: var(--sp-12) var(--sp-16);
    border-top: 1px solid var(--color-separator);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-8);
    align-items: center;
  }
  .actions:first-child {
    flex: 1 0 auto;
  }
  .chosen {
    font: var(--type-emphasis);
  }
</style>
