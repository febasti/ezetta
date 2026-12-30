<script lang="ts">
  import { basename, slotOf } from '@core/project/paths'
  import { ON_HAIKU } from '@shared/system'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber, relativeTime } from '../../lib/format'
  import { openDropdown } from '../../lib/menu.svelte'
  import { proofActive, setShowSource, showRightTab, ui } from '../../lib/ui.svelte'
  import { proof, proofWaiting } from '../proof/proof.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Spinner from '../../ui/Spinner.svelte'
  import StatusDot from '../../ui/kit/StatusDot.svelte'
  import ToolbarButton from '../../ui/kit/ToolbarButton.svelte'
  import { paragraphLabel } from '../editor/editorCommands'
  import { editor } from '../editor/editorSession.svelte'
  import { selectedWords } from '../editor/selectedWords.svelte'
  import { BACKUP_ELSEWHERE_FRESH_MS } from '@core/history/backup'
  import { backup } from '../history/backup.svelte'
  import { conflicts } from '../conflicts/conflicts.svelte'
  import { isStopped, models } from '../models/models.svelte'
  import { settings } from '../settings/settings.svelte'
  import { history } from '../history/history.svelte'
  import { passages } from '../passages/passages.svelte'
  import { project } from '../sidebar/project.svelte'

  const num = (n: number): string => formatNumber(n, i18n.locale)

  const sheet = $derived(editor.path ? project.node(editor.path) : null)
  const goal = $derived(sheet?.kind === 'sheet' ? sheet.goal : null)
  const STATUSES = ['draft', 'revised', 'final'] as const
  /** The sheet that is being written in, whose status is set here. */
  const written = $derived(project.mode === 'editor' && sheet?.kind === 'sheet' ? sheet : null)
  const excerpt = $derived(written ? editor.excerpt : null)
  /** A text of the Titelei has no heading to say what it is: its slot is named here. */
  const slot = $derived(written ? slotOf(written.path) : null)
  /** The group of the continuous view: the text shows its sheets, so this says which group it is. */
  const flowName = $derived(
    project.selectedGroup === '' ? project.allSheetsName : basename(project.selectedGroup),
  )
  /** What the check beside a number means: the goal, which the number itself no longer names. */
  const reachedGoal = (words: number, target: number | null): string | undefined =>
    target !== null && words >= target
      ? i18n.t('goal.reachedOf', { count: num(target) })
      : undefined
  const sheetWords = $derived(editor.liveStats.words)
  const progress = $derived(goal ? Math.min(1, sheetWords / goal) : null)
  const flowSheets = $derived(project.mode === 'flow' ? project.flowPaths : [])
  const flowWords = $derived(
    flowSheets.reduce((sum, path) => {
      const node = project.node(path)
      return sum + (node?.kind === 'sheet' ? node.words : 0)
    }, 0),
  )
  const proofLabel = $derived.by(() => {
    if (!proofActive()) return i18n.t('statusbar.proof.idle')
    if (!proof.knowsLanguage) return i18n.t('statusbar.proof.missing')
    if (proofWaiting() && proof.state === 'ready') return i18n.t('statusbar.proof.checking')
    if (proof.state === 'ready') {
      const count = editor.issues.length
      return count === 0
        ? i18n.t('statusbar.proof.none')
        : i18n.t('statusbar.proof.count', { count: num(count) })
    }
    if (proof.state === 'missing') return i18n.t('statusbar.proof.missing')
    if (proof.state === 'failed') return i18n.t('statusbar.proof.failed')
    return i18n.t('statusbar.proof.starting')
  })
  /** While a model is loaded for the search in the PDFs, or did not come through: how far it is. */
  const loading = $derived.by((): { text: string; warn: boolean } | null => {
    const one = models.under
    if (!one || !passages.on) return null
    const percent = num(Math.floor((one.done / one.of) * 100))
    if (!isStopped(one))
      return { text: i18n.t('statusbar.models.loading', { percent }), warn: false }
    return one.state === 'paused'
      ? { text: i18n.t('statusbar.models.paused', { percent }), warn: false }
      : { text: i18n.t('statusbar.models.stuck'), warn: true }
  })
  const projectGoal = $derived(project.snapshot?.goalWords ?? null)

  /** The time, so "vor 5 Minuten" stays right while nothing else changes. */
  let now = $state(Date.now())
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(timer)
  })
  /** What the status bar says of the backup, and whether it needs the writer's attention. */
  const backupState = $derived.by((): { text: string; tone: 'ok' | 'warn' | 'bad' } | null => {
    const status = backup.status
    if (!status || !project.snapshot) return null
    if (status.running) return { text: i18n.t('statusbar.backup.running'), tone: 'ok' }
    if (!status.configured) {
      // Another computer backs the project up: that is said, while its last backup is not old.
      const other = status.elsewhere
      if (other && now - other.at < BACKUP_ELSEWHERE_FRESH_MS)
        return {
          text: i18n.t('statusbar.backup.elsewhere', {
            when: relativeTime(other.at, now, i18n.locale) ?? i18n.t('statusbar.backup.justNow'),
            computer: other.computer,
          }),
          tone: 'ok',
        }
      return { text: i18n.t('statusbar.backup.none'), tone: 'warn' }
    }
    if (!status.reachable) return { text: i18n.t('statusbar.backup.problem'), tone: 'bad' }
    // The folder is there and the backup failed all the same: the panel says why.
    if (status.error) return { text: i18n.t('statusbar.backup.failed'), tone: 'bad' }
    const ago = status.lastAt === null ? null : relativeTime(status.lastAt, now, i18n.locale)
    return {
      text: i18n.t('statusbar.backup.last', {
        when: status.lastAt === null ? '–' : (ago ?? i18n.t('statusbar.backup.justNow')),
      }),
      tone: 'ok',
    }
  })
</script>

<!-- A goal that is reached: the check, and for a screen reader what it means. -->
{#snippet check(reached: string | undefined)}
  {#if reached}
    <span class="reached" role="img" aria-label={reached}><Icon name="check" size={13} /></span>
  {/if}
{/snippet}

<!-- The few things worth seeing at all times: the status and the words of the sheet, those
     selected, the words of the project, and the switches and states of the text (in words alone on Haiku). Everything else is in the Statistik tab and the export. -->
<footer>
  <div class="group" role="group" aria-label={i18n.t('statusbar.sheet')}>
    {#if slot}
      <span class="item fixed">{i18n.t(`titelei.slot.${slot}`)}</span>
    {/if}
    {#if excerpt}
      <!-- An excerpt has no status either; its notes are what the writer has written. -->
      <span class="item fixed sign"><Icon name="notebook" size={14} />{i18n.t('excerpt.kind')}</span
      >
      <span class="item fixed"
        >{i18n.t('excerpt.passages', { count: excerpt.passages })}, {i18n.t('excerpt.notes', {
          count: excerpt.notes,
        })}</span
      >
      <span class="item fixed sign"
        ><Icon name="eye-off" size={14} />{i18n.t('sidebar.notInExport')}</span
      >
    {:else if written && !written.export}
      <!-- A scrapsheet has no status. -->
      <span class="item fixed sign" title={i18n.t('statusbar.scrapsheetHint')}>
        <Icon name="note" size={14} />{i18n.t('sidebar.scrapsheet')}
      </span>
      {#if editor.passages > 0}
        <span class="item fixed">{i18n.t('excerpt.passages', { count: editor.passages })}</span>
      {/if}
    {:else if written}
      <span class="status">
        <ToolbarButton
          size="sm"
          menu
          label={i18n.t(`status.${written.status}`)}
          title={i18n.t('statusbar.status')}
          onclick={(event) =>
            openDropdown(
              event.currentTarget as HTMLElement,
              STATUSES.map((status) => ({
                label: i18n.t(`status.${status}`),
                checked: written.status === status,
                onselect: () => void project.setStatus([written.path], status),
              })),
            )}
        >
          {#snippet leading()}<StatusDot status={written.status} />{/snippet}
        </ToolbarButton>
      </span>
      {#if !written.inExport}
        <span class="item fixed sign"
          ><Icon name="eye-off" size={14} />{i18n.t('sidebar.notInExport')}</span
        >
      {/if}
    {/if}
    {#if project.mode === 'flow'}
      <span class="item fixed" title={i18n.t('flow.hint')}>{flowName}</span>
      {@const reached = reachedGoal(flowWords, project.flowGoal)}
      <span class="item" title={reached}>
        {@render check(reached)}
        {project.flowGoal && !reached
          ? i18n.t('statusbar.flowOfGoal', {
              sheets: num(flowSheets.length),
              count: num(flowWords),
              goal: num(project.flowGoal),
            })
          : i18n.t('statusbar.flow', { sheets: num(flowSheets.length), words: num(flowWords) })}
      </span>
    {:else if editor.path && !excerpt}
      {@const reached = reachedGoal(sheetWords, goal)}
      <span class="item" title={reached}>
        {@render check(reached)}
        {goal && !reached
          ? i18n.t('statusbar.wordsOfGoal', { count: num(sheetWords), goal: num(goal) })
          : i18n.t('statusbar.sheetWords', { count: num(sheetWords) })}
      </span>
      {#if progress !== null}
        <span
          class="bar"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={Math.round(progress * 100)}
        >
          <span class="fill" class:done={progress >= 1} style:width="{progress * 100}%"></span>
        </span>
      {/if}
    {/if}
    {#if selectedWords.count > 0}
      <span class="item fixed">
        {i18n.t('statusbar.selected', { count: num(selectedWords.count) })}
      </span>
    {/if}
    {#if project.snapshot}
      {@const reached = reachedGoal(project.snapshot.totalWords, projectGoal)}
      <span class="item muted" title={reached}>
        {@render check(reached)}
        {projectGoal && !reached
          ? i18n.t('statusbar.projectOfGoal', {
              count: num(project.snapshot.totalWords),
              goal: num(projectGoal),
            })
          : i18n.t('statusbar.project', { count: num(project.snapshot.totalWords) })}
      </span>
    {/if}
  </div>
  <div class="group">
    {#if project.snapshot}
      <ToolbarButton
        size="sm"
        icon={ON_HAIKU ? undefined : 'code'}
        showLabel
        label={i18n.t('toolbar.source')}
        title={i18n.t('cmd.showSource')}
        pressed={ui.showSource}
        onclick={() => setShowSource(!ui.showSource)}
      />
    {/if}
    {#if editor.path && project.mode === 'editor'}
      <span class="proof">
        {#if proofWaiting()}<Spinner size={12} />{/if}
        <ToolbarButton
          size="sm"
          icon={ON_HAIKU ? undefined : 'spellcheck'}
          showLabel
          label={proofLabel}
          title={proofActive() ? proof.stateText : i18n.t('statusbar.proof.open')}
          onclick={() => showRightTab('proof')}
        />
      </span>
      <ToolbarButton
        size="sm"
        menu
        label={i18n.t('statusbar.paragraph', { style: paragraphLabel(editor.paragraph) })}
        onclick={(e) => openDropdown(e.currentTarget as HTMLElement, editor.paragraphMenuItems())}
      />
    {/if}
    {#if loading}
      <ToolbarButton
        size="sm"
        tone={loading.warn ? 'warning' : 'default'}
        label={loading.text}
        onclick={() => settings.show('pdfs')}
      />
    {/if}
    {#if conflicts.conflicts.length > 0}
      <ToolbarButton
        size="sm"
        tone="warning"
        label={i18n.t('statusbar.conflicts', { count: conflicts.conflicts.length })}
        title={i18n.t('statusbar.conflicts.open')}
        onclick={() => void conflicts.show()}
      />
    {/if}
    {#if backupState}
      <ToolbarButton
        size="sm"
        tone={backupState.tone === 'bad'
          ? 'danger'
          : backupState.tone === 'warn'
            ? 'warning'
            : 'quiet'}
        label={backupState.text}
        title={i18n.t('statusbar.backup.open')}
        onclick={() => void history.show('backup')}
      />
    {/if}
    {#if editor.path}
      <span class="item save {editor.saveState}" role="status"
        >{i18n.t(`save.${editor.saveState}`)}</span
      >
    {/if}
  </div>
</footer>

<style>
  /* The foot of the window: quiet facts on the left, the text's switches and states on the right. */
  footer {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-24);
    height: calc(var(--statusbar-height) + 1px);
    padding: 0 var(--sp-12) 0 var(--sp-16);
    border-top: 1px solid var(--color-separator);
    background: var(--color-window);
    color: var(--color-label);
    font: var(--type-body);
  }
  .group {
    display: flex;
    align-items: center;
    gap: var(--sp-12);
    min-width: 0;
  }
  /* The facts on the left give way (and are cut with an ellipsis) before the switches on the right. */
  .group:first-child {
    flex: 0 1 auto;
    /* With room for the focus ring of a button at its edge. */
    overflow: clip;
    overflow-clip-margin: var(--sp-4);
  }
  .group:first-child .item:not(.fixed) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* What the sheet is stays whole; its button starts on the edge the words start on. */
  .fixed,
  .status {
    flex: none;
  }
  .status {
    margin-left: calc(-1 * var(--sp-8));
  }
  .sign {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    color: var(--color-label-secondary);
  }
  .group + .group {
    flex: none;
    gap: var(--sp-4);
  }
  .item {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .muted {
    color: var(--color-label-secondary);
  }
  .proof {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  /* How far the sheet is towards its goal. */
  .bar {
    width: 80px;
    height: var(--sp-4);
    border-radius: 2px;
    background: var(--color-control);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--color-accent);
  }
  /* The goal is reached. */
  .fill.done {
    background: var(--color-success);
  }
  .reached {
    display: inline-flex;
    vertical-align: -2px;
    color: var(--color-success);
  }
  .save {
    padding-left: var(--sp-8);
    color: var(--color-label-secondary);
  }
  .save.error {
    color: var(--color-danger);
    font-weight: 600;
  }
</style>
