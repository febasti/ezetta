<script lang="ts">
  import { withAllBelow } from '@core/passages/files'
  import { i18n } from '../../i18n/i18n.svelte'
  import type { MessageKey } from '../../i18n/translate'
  import { formatNumber } from '../../lib/format'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Meter from '../../ui/kit/Meter.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { zotero } from '../zotero/zotero.svelte'
  import { passages } from './passages.svelte'

  /**
   * Which collections from Zotero are read through for the passages in their PDFs, how far that is,
   * and what could not be read.
   */
  const status = $derived(passages.status)
  // The collections are there once Zotero was read.
  $effect(() => {
    void zotero.status?.revision
    void passages.refresh()
  })

  const chosen = $derived(new Set(status?.collections ?? []))
  /** The collections in one that is chosen: they are read with it. */
  const within = $derived.by(() => {
    const all = withAllBelow(
      status?.collections ?? [],
      new Map(passages.collections.map((one) => [one.key, one])),
    )
    return new Set(
      passages.collections
        .filter(({ parent }) => parent !== null && all.has(parent))
        .map(({ key }) => key),
    )
  })

  const number = (value: number): string => formatNumber(value, i18n.locale)
  const left = (ms: number): string => {
    const minutes = Math.ceil(ms / 60_000)
    if (minutes <= 1) return i18n.t('passages.left.minute')
    return minutes < 100
      ? i18n.t('passages.left.minutes', { count: number(minutes) })
      : i18n.t('passages.left.hours', { count: number(Math.round(minutes / 60)) })
  }
  const line = $derived.by((): string => {
    if (!status) return ''
    if (status.state === 'choose') return i18n.t('passages.choose')
    if (status.state === 'failed') return i18n.t('passages.failed')
    const { done, of } = status.files
    if (of === 0) {
      if (status.state === 'working') return i18n.t('settings.zotero.asking')
      return i18n.t(status.state === 'waiting' ? 'settings.zotero.closed' : 'passages.none')
    }
    const found = i18n.t('passages.found', { count: number(status.passages) })
    if (status.state === 'done') return `${i18n.t('passages.done', { count: number(of) })} ${found}`
    const parts = [i18n.t('passages.sofar', { done: number(done), of: number(of) }), found]
    if (status.state === 'working') {
      if (status.left !== null) parts.push(left(status.left))
      if (status.passages > 0) parts.push(i18n.t('passages.already'))
    }
    if (status.state === 'waiting') parts.push(i18n.t('passages.waiting'))
    if (status.state === 'battery') parts.push(i18n.t('passages.battery'))
    if (status.state === 'paused') parts.push(i18n.t('passages.paused'))
    return parts.join(' ')
  })
  const share = $derived(status && status.files.of > 0 ? status.files.done / status.files.of : 0)
  /** Where the button has it go on; in all other states it stops. */
  const GO_ON: Partial<Record<string, MessageKey>> = {
    paused: 'passages.goOn',
    battery: 'passages.goOnAnyway',
  }
  const unfinished = $derived(
    status !== null && ['working', 'waiting', 'battery', 'paused'].includes(status.state),
  )

  /** Which of the two lists of works without text is shown. */
  let listed = $state<'scans' | 'unread' | null>(null)
  const lists = $derived(
    status
      ? ([
          ['scans', status.scans],
          ['unread', status.unread],
        ] as const)
      : [],
  )
</script>

<section class="passages" aria-labelledby="passages-collections">
  <h4 id="passages-collections">{i18n.t('passages.collections')}</h4>
  <div class="state" role="status">
    {#if status?.state === 'done' && status.files.of > 0}
      <span class="good"><Icon name="check" size={16} /></span>
    {/if}
    <p>{line}</p>
  </div>
  {#if status}
    {#if unfinished && status.files.of > 0}
      <Meter value={share} size="sm" label={i18n.t('passages.progress')} />
    {/if}
    {#if status.state === 'failed'}
      <div>
        <Button onclick={() => void passages.setPaused(false)}>
          {i18n.t('settings.zotero.again')}
        </Button>
      </div>
    {:else if unfinished && status.files.of > 0}
      <div>
        <Button onclick={() => void passages.setPaused(!(status.state in GO_ON))}>
          {i18n.t(GO_ON[status.state] ?? 'passages.pause')}
        </Button>
      </div>
    {/if}
    {#if passages.collections.length > 0}
      <div class="frame">
        <ul use:scrollbar aria-labelledby="passages-collections">
          {#each passages.collections as { key, name, depth, works } (key)}
            <li style:--depth={depth}>
              <Checkbox
                checked={chosen.has(key) || within.has(key)}
                disabled={within.has(key)}
                onchange={(next) => void passages.choose(key, next)}
              >
                {name || i18n.t('finds.loose')}
              </Checkbox>
              <span class="count">{i18n.t('settings.bib.works', { count: number(works) })}</span>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#each lists as [kind, names] (kind)}
      {#if names.length > 0}
        <div class="unread">
          <span>{i18n.t(`passages.${kind}`, { count: number(names.length) })}</span>
          <Link expanded={listed === kind} onclick={() => (listed = listed === kind ? null : kind)}>
            {i18n.t(listed === kind ? 'passages.hide' : 'passages.show')}
          </Link>
        </div>
        {#if listed === kind}
          <ul class="names">
            {#each names as name (name)}<li>{name}</li>{/each}
          </ul>
        {/if}
      {/if}
    {/each}
  {/if}
</section>

<style>
  .passages {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
  }
  p,
  h4,
  ul {
    margin: 0;
    padding: 0;
  }
  h4 {
    font: var(--type-emphasis);
  }
  .state {
    display: flex;
    gap: var(--sp-4);
    max-width: 60ch;
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
  }
  .good {
    display: inline-flex;
    color: var(--color-success);
  }
  /* A library can have hundreds of collections: the list scrolls by itself. */
  .frame {
    position: relative;
  }
  .frame ul {
    max-height: 240px;
    overflow-y: auto;
    list-style: none;
  }
  .frame li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-12);
    padding-right: var(--sp-16);
    padding-left: calc(var(--depth) * var(--sp-24));
  }
  .count {
    flex: none;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .unread {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .names {
    padding-left: var(--sp-16);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
