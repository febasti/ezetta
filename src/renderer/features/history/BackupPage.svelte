<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { relativeTime } from '../../lib/format'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import { backup } from './backup.svelte'
  import { history } from './history.svelte'
  import { clock, dayName, size } from './signed'

  /** The state of the backup with its folder, or the one backup that was chosen in the list. */
  const status = $derived(backup.status)
  const file = $derived(backup.files.find((f) => f.name === backup.chosen) ?? null)
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)

  let now = $state(Date.now())
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(timer)
  })
  const headline = $derived.by((): string => {
    if (!status) return ''
    if (status.running) return i18n.t('backup.running')
    if (!status.reachable) return i18n.t('statusbar.backup.problem')
    if (status.error) return i18n.t('backup.lastFailed')
    if (status.lastAt === null) return i18n.t('backup.notYet')
    // `now` ticks slowly: a backup made since is of this moment.
    const ago = relativeTime(status.lastAt, Math.max(now, status.lastAt), i18n.locale)
    return ago === null ? i18n.t('backup.lastNow') : i18n.t('backup.lastAt', { when: ago })
  })
  const problem = $derived.by((): string | null => {
    if (!status) return null
    if (!status.reachable) return i18n.t('backup.unreachable', { folder: status.folder ?? '' })
    if (status.error === 'no_project') return i18n.t('backup.noProject')
    if (status.error === 'unreadable')
      return i18n.t('backup.unreadable', { path: status.errorPath ?? '' })
    return status.error ? i18n.t('backup.failed', { message: status.error }) : null
  })
</script>

{#snippet fact(label: string, value: string)}
  <dt>{label}</dt>
  <dd class="selectable">{value}</dd>
{/snippet}

<div class="page-text">
  {#if file}
    <h3>{dayName(file.time)}, {clock(file.time)}</h3>
    <p class="lead">{i18n.t('backup.fileLead')}</p>
    <dl>
      {@render fact(i18n.t('backup.size'), size(file.size))}
      {#if file.computer}{@render fact(i18n.t('backup.computer'), file.computer)}{/if}
      {@render fact(i18n.t('backup.file'), file.name)}
    </dl>
    <div class="row">
      <Button
        variant="primary"
        disabled={backup.busy}
        onclick={() =>
          void backup.restore(file.name).then((done) => {
            if (done) history.close()
          })}
      >
        {i18n.t('backup.restore')}
      </Button>
      <Button onclick={() => void backup.reveal(file.name)}>{i18n.t('backup.reveal')}</Button>
    </div>
    <p class="after">{i18n.t('backup.restoreHint')}</p>
  {:else if status && !status.configured}
    <h3>{i18n.t('backup.none')}</h3>
    <p class="lead">
      {status.elsewhere
        ? i18n.t('backup.noneHere', {
            computer: status.elsewhere.computer,
            when: when(status.elsewhere.at),
          })
        : i18n.t('backup.noneLead')}
    </p>
    <p class="intro">{i18n.t('backup.intro')}</p>
    <div class="row">
      <Button variant="primary" disabled={backup.busy} onclick={() => void backup.chooseFolder()}>
        {i18n.t('backup.choose')}
      </Button>
    </div>
  {:else if status}
    <h3>{headline}</h3>
    <p class="lead">{i18n.t('backup.lead')}</p>
    {#if problem}<div class="problem"><Callout tone="danger">{problem}</Callout></div>{/if}
    <dl>
      {@render fact(i18n.t('backup.folder'), status.folder ?? '')}
      {#if status.reachable && backup.files.length > 0}
        {@render fact(
          i18n.t('backup.inside'),
          i18n.t('backup.insideValue', {
            count: backup.files.length,
            size: size(backup.files.reduce((sum, f) => sum + f.size, 0)),
          }),
        )}
      {/if}
    </dl>
    <div class="row">
      <Button
        variant="primary"
        disabled={backup.busy || status.running}
        onclick={() => void backup.runNow()}
      >
        {i18n.t('backup.now')}
      </Button>
      <Button disabled={backup.busy} onclick={() => void backup.chooseFolder()}>
        {i18n.t('backup.change')}
      </Button>
      <Button variant="plain" onclick={() => void backup.disable()}>{i18n.t('backup.off')}</Button>
    </div>
    <p class="after">{i18n.t('backup.thinning')}</p>
  {/if}
</div>

<style>
  .page-text {
    max-width: 640px;
    padding: var(--sp-24) var(--sp-32);
    color: var(--color-label);
    font: var(--type-body);
  }
  h3 {
    margin: 0 var(--sp-32) 0 0;
    font: var(--type-large-title);
  }
  p {
    margin: 0;
  }
  .lead,
  .after {
    color: var(--color-label-secondary);
  }
  .lead {
    margin: var(--sp-4) 0 var(--sp-24);
  }
  .after {
    max-width: 480px;
    margin-top: var(--sp-12);
  }
  .intro {
    max-width: 480px;
    margin-bottom: var(--sp-24);
  }
  .problem {
    margin-bottom: var(--sp-16);
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--sp-8) var(--sp-24);
    margin: 0 0 var(--sp-24);
  }
  dt {
    color: var(--color-label-secondary);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-8);
  }
</style>
