<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Switch from '../../ui/kit/Switch.svelte'
  import { passages } from '../passages/passages.svelte'
  import { zotero } from './zotero.svelte'

  /**
   * Whether the marks from the writer's Zotero are shown, and under it how that stands: what it
   * is, what has to be done in Zotero first, or how many there are.
   */
  $effect(() => void zotero.refresh())
  const status = $derived(zotero.status)
  const on = $derived(status !== null && status.state !== 'off')
  /** What the switch shows: it is turned back when the writer thinks better of it. */
  let shown = $state(false)
  $effect(() => void (shown = on))
  /** Without the library its passages are of no use: they go with it. */
  async function turn(next: boolean): Promise<void> {
    if (next || (await passages.mayDelete())) await zotero.setOn(next)
    shown = zotero.status !== null && zotero.status.state !== 'off'
  }
  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  const counted = ({ done, of }: { done: number; of: number }) => ({
    done: formatNumber(done, i18n.locale),
    of: formatNumber(of, i18n.locale),
  })
  const line = $derived.by((): string => {
    switch (status?.state) {
      case undefined:
      case 'off':
        return i18n.t('settings.zotero.hint')
      case 'reading':
        return status.reading
          ? i18n.t('settings.zotero.reading', counted(status.reading))
          : i18n.t('settings.zotero.asking')
      case 'connected':
        return `${i18n.t('settings.zotero.marks', {
          count: formatNumber(status.marks, i18n.locale),
        })} ${i18n.t('settings.zotero.works', { count: formatNumber(status.works, i18n.locale) })}`
      case 'closed':
        return status.marks > 0 && status.readAt !== null
          ? i18n.t('settings.zotero.closedKept', { when: when(status.readAt) })
          : i18n.t('settings.zotero.closed')
      case 'denied':
        return i18n.t('settings.zotero.denied')
      case 'outdated':
        return i18n.t('settings.zotero.outdated')
      case 'failed':
        return i18n.t('settings.zotero.failed')
    }
  })
  /** The writer has to do something, or can try again. */
  const stuck = $derived(status?.state === 'denied' || status?.state === 'failed')
</script>

<section class="zotero" aria-label={i18n.t('settings.zotero')}>
  <Switch bind:checked={shown} disabled={status === null} onchange={(next) => void turn(next)}>
    <span class="name">{i18n.t('settings.zotero')}</span>
  </Switch>
  <div class="state" class:stuck role="status">
    {#if status?.state === 'connected'}
      <span class="good"><Icon name="check" size={16} /></span>
    {/if}
    <p>{line}</p>
  </div>
  {#if status?.pages}
    <p class="pages">{i18n.t('settings.zotero.pages', counted(status.pages))}</p>
  {/if}
  {#if stuck}
    <div>
      <Button disabled={zotero.asking} onclick={() => void zotero.look()}>
        {i18n.t('settings.zotero.again')}
      </Button>
    </div>
  {/if}
</section>

<style>
  .zotero {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin-top: var(--sp-12);
    padding-top: var(--sp-16);
    border-top: 1px solid var(--color-separator);
  }
  .name {
    font: var(--type-emphasis);
  }
  p {
    margin: 0;
  }
  .state {
    display: flex;
    gap: var(--sp-4);
    /* As long as a line can be read: the pane is wider. */
    max-width: 60ch;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  /* What the writer has to do is no aside. */
  .state.stuck {
    color: var(--color-label);
  }
  .good {
    display: inline-flex;
    color: var(--color-success);
  }
  .pages {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
</style>
