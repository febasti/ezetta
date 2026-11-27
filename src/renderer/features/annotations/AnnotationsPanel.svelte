<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { setAnnotationFilter, setAnnotationScope, ui } from '../../lib/ui.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { annotations } from './annotations.svelte'

  /**
   * What the writer left in the text to come back to: the highlights and the comments of the open
   * sheet, the selected group, or the project, in the order of the text. The line that counts them
   * ends in a filter: its menu lists both kinds, or one of them.
   * Every row is one line, cut where the pane ends (the whole text is its tooltip); a highlight with a
   * comment has the comment on a line under its words. A click opens the sheet at the place.
   */
  const SCOPES = ['sheet', 'group', 'project'] as const

  const counts = $derived(annotations.counts)
  const filter = $derived(ui.annotationFilter)
  const none = $derived(annotations.sheets.length === 0)

  /** What the list can show: both kinds, or one. The chosen one has the check mark. */
  const filterItems = (): MenuItem[] => [
    {
      label: i18n.t('annotations.filter.all'),
      icon: 'list',
      checked: ui.annotationFilter === 'all',
      onselect: () => setAnnotationFilter('all'),
    },
    {
      label: i18n.t('annotations.filter.comments'),
      icon: 'comment',
      checked: ui.annotationFilter === 'comments',
      onselect: () => setAnnotationFilter('comments'),
    },
    {
      label: i18n.t('annotations.filter.highlights'),
      icon: 'highlighter',
      checked: ui.annotationFilter === 'highlights',
      onselect: () => setAnnotationFilter('highlights'),
    },
  ]
  /** Looking at one sheet with none open: there is nothing to look at yet. */
  const noSheet = $derived(ui.annotationScope === 'sheet' && editor.path === null)

  const open = (path: string, at: number): void => void project.openSheet(path, at)
</script>

<div class="notes" role="tabpanel" aria-label={i18n.t('annotations.title')}>
  <header>
    <Segmented
      label={i18n.t('literature.scope')}
      size="sm"
      stretch
      options={SCOPES.map((scope) => ({
        value: scope,
        label: i18n.t(`literature.scope.${scope}`),
      }))}
      value={ui.annotationScope}
      onchange={setAnnotationScope}
    />
    <div class="line">
      <p class="summary">
        {#if filter === 'comments'}
          {i18n.t('annotations.comments', { count: counts.comments })}
        {:else if filter === 'highlights'}
          {i18n.t('annotations.highlights', { count: counts.highlights })}
        {:else}
          {i18n.t('annotations.comments', { count: counts.comments })} ·
          {i18n.t('annotations.highlights', { count: counts.highlights })}
        {/if}
      </p>
      <!-- Pressed while the list leaves a kind out, so a short list is not taken for all there is. -->
      <IconButton
        icon="filter"
        size="sm"
        label={i18n.t('annotations.filter')}
        pressed={filter !== 'all'}
        onclick={(e) => openDropdown(e.currentTarget as HTMLElement, filterItems)}
      />
    </div>
  </header>

  <div class="body" use:scrollbar>
    {#if none}
      <EmptyState
        icon="comment"
        title={noSheet ? i18n.t('stats.noSheet') : i18n.t(`annotations.empty.${filter}`)}
        text={noSheet || filter !== 'all' ? undefined : i18n.t('annotations.emptyHint')}
      />
    {:else}
      {#each annotations.sheets as sheet (sheet.path)}
        <!-- One sheet needs no name over its list; several are told apart by theirs. -->
        <Section
          title={ui.annotationScope === 'sheet' ? undefined : project.sheetLabel(sheet.path)}
        >
          <ul aria-label={project.sheetLabel(sheet.path)}>
            {#each sheet.items as [kind, at, text, comment] (at)}
              <li>
                <ListRow
                  role="button"
                  tabindex={0}
                  aria-selected={undefined}
                  aria-label={i18n.t(
                    kind === 'highlight' ? 'annotations.openHighlight' : 'annotations.openComment',
                    { text: text || comment },
                  )}
                  icon={kind === 'highlight' ? 'highlighter' : 'comment'}
                  align={comment ? 'top' : 'center'}
                  onclick={() => open(sheet.path, at)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open(sheet.path, at)
                    }
                  }}
                >
                  {#snippet content()}
                    <span class="item" title={comment ? `${text}\n${comment}` : text}>
                      {#if kind === 'highlight'}
                        <span class="words">{text}</span>
                        {#if comment}<span class="comment">{comment}</span>{/if}
                      {:else}
                        <span class="words" class:blank={text === ''}
                          >{text || i18n.t('comment.empty')}</span
                        >
                      {/if}
                    </span>
                  {/snippet}
                </ListRow>
              </li>
            {/each}
          </ul>
        </Section>
      {/each}
    {/if}
  </div>
</div>

<style>
  .notes {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--inset-pane) var(--sp-8);
  }
  /* How many there are, and at the line's end the filter. */
  .line {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .summary {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    color: var(--color-label-tertiary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--sp-8) var(--sp-8) var(--sp-16);
    overflow-y: auto;
  }
  /* The name of a sheet stands on the pane's inset, where the tabs and the scope stand; the rows
     under it keep the small inset of a list. */
  .body :global(.section > header) {
    padding: 0 var(--sp-8);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* One line each, cut where the pane ends: the list is for finding, the text for reading. */
  .item {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .words,
  .comment {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .words.blank {
    color: var(--color-label-tertiary);
  }
  .comment {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
