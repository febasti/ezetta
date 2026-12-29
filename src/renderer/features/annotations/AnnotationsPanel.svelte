<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { setAnnotationFilter, setAnnotationScope, ui } from '../../lib/ui.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import ScopeSwitcher from '../sidebar/ScopeSwitcher.svelte'
  import { annotations } from './annotations.svelte'

  /**
   * What the writer left in the text to come back to: the highlights and the comments of the open
   * sheet, the selected group, or the project, in the order of the text. The line that counts them
   * ends in a filter: its menu lists both kinds, or one of them.
   * Every row is one line, cut where the pane ends (the whole text is its tooltip). A click opens
   * the sheet at the place.
   */
  const counts = $derived(annotations.counts)
  const filter = $derived(ui.annotationFilter)
  const none = $derived(annotations.sheets.length === 0)
  /** Nothing of either kind: there is nothing to count or to filter then. */
  const empty = $derived(counts.comments + counts.highlights === 0)
  /** What there is, in words: a kind the text has none of is not named. */
  const inWords = ({ comments, highlights }: typeof counts): string[] => [
    ...(comments > 0 ? [i18n.t('annotations.comments', { count: comments })] : []),
    ...(highlights > 0 ? [i18n.t('annotations.highlights', { count: highlights })] : []),
  ]
  const summary = $derived(
    inWords({
      comments: filter === 'highlights' ? 0 : counts.comments,
      highlights: filter === 'comments' ? 0 : counts.highlights,
    }).join(', '),
  )
  /** What the rest of the project has, where the sheet or the group has nothing. */
  const elsewhere = $derived(
    ui.annotationScope === 'project'
      ? ''
      : new Intl.ListFormat(i18n.locale).format(inWords(annotations.inProject)),
  )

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

  /** The open sheet's are counted in the editor's text, every other sheet's in its file. */
  const open = (path: string, at: number): void =>
    void project.openSheet(path, at, { shown: path === editor.path })
</script>

{#snippet toProject()}
  <Button size="sm" onclick={() => setAnnotationScope('project')}>
    {i18n.t('annotations.toProject')}
  </Button>
{/snippet}

<div class="notes" role="tabpanel" aria-label={i18n.t('annotations.title')}>
  <header>
    <ScopeSwitcher
      scope={ui.annotationScope}
      counts={annotations.totals}
      onchange={setAnnotationScope}
    />
    {#if !empty}
      <div class="line">
        <p class="summary">{summary}</p>
        <!-- Pressed while the list leaves a kind out, so a short list is not taken for all there is. -->
        <IconButton
          icon="filter"
          word={i18n.t('annotations.filter')}
          menu
          size="sm"
          label={i18n.t('annotations.filter')}
          pressed={filter !== 'all'}
          onclick={(e) => openDropdown(e.currentTarget as HTMLElement, filterItems)}
        />
      </div>
    {/if}
  </header>

  <div class="body" use:scrollbar>
    {#if noSheet && empty}
      <EmptyState icon="comment" title={i18n.t('stats.noSheet')} />
    {:else if empty}
      <EmptyState
        icon="comment"
        title={i18n.t(`annotations.none.${ui.annotationScope}`)}
        text={elsewhere
          ? i18n.t('annotations.inProject', { what: elsewhere })
          : i18n.t('annotations.emptyHint')}
        action={elsewhere ? toProject : undefined}
      />
    {:else if none}
      <EmptyState
        icon="comment"
        title={i18n.t(
          filter === 'comments' ? 'annotations.empty.comments' : 'annotations.empty.highlights',
        )}
      />
    {:else}
      {#each annotations.sheets as sheet (sheet.path)}
        <!-- One sheet needs no name over its list; several are told apart by theirs. -->
        <Section
          title={ui.annotationScope === 'sheet' ? undefined : project.sheetLabel(sheet.path)}
        >
          <ul aria-label={project.sheetLabel(sheet.path)}>
            {#each sheet.items as [kind, at, text] (at)}
              <li>
                <ListRow
                  role="button"
                  tabindex={0}
                  aria-selected={undefined}
                  aria-label={i18n.t(
                    kind === 'highlight' ? 'annotations.openHighlight' : 'annotations.openComment',
                    { text },
                  )}
                  icon={kind === 'highlight' ? 'highlighter' : 'comment'}
                  onclick={() => open(sheet.path, at)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open(sheet.path, at)
                    }
                  }}
                >
                  {#snippet content()}
                    <span class="words" class:blank={kind === 'comment' && text === ''} title={text}
                      >{kind === 'comment' && !text ? i18n.t('comment.empty') : text}</span
                    >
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
    color: var(--color-label-secondary);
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
  .words {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .words.blank {
    color: var(--color-label-secondary);
  }
</style>
