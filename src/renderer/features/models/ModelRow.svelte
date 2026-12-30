<script lang="ts">
  import type { ModelId } from '@core/models/catalog'
  import type { ModelsStatus } from '@shared/models'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatBytes, formatNumber } from '../../lib/format'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Meter from '../../ui/kit/Meter.svelte'
  import { isStopped, models } from './models.svelte'
  import ProgramGuide from './ProgramGuide.svelte'

  /** One of the two models: whose it is, how far it is, and what can be done with it. */
  let { id, status }: { id: ModelId; status: ModelsStatus } = $props()
  const model = $derived(status[id])
  const size = (bytes: number): string => formatBytes(bytes, i18n.locale)
  const name = $derived(i18n.t(id === 'passages' ? 'pdfs.passages' : 'pdfs.answers'))
  const there = $derived(model.state === 'there')
  const under = $derived(
    model.state === 'missing'
      ? i18n.t(`pdfs.model.${id}.missing`)
      : i18n.t(`pdfs.model.${id}`, { size: size(there ? model.kept : model.of) }),
  )
  const sofar = $derived({ done: size(model.done), of: size(model.of) })
  const line = $derived.by((): string => {
    switch (model.state) {
      case 'next':
        return i18n.t('pdfs.state.next')
      case 'loading': {
        const said = i18n.t('pdfs.state.loading', sofar)
        if (model.left === null) return said
        const minutes = Math.ceil(model.left / 60_000)
        return `${said} ${
          minutes <= 1
            ? i18n.t('passages.left.minute')
            : i18n.t('passages.left.minutes', { count: formatNumber(minutes, i18n.locale) })
        }`
      }
      case 'checking':
        return i18n.t('pdfs.state.checking')
      case 'paused':
        return i18n.t('pdfs.state.paused', sofar)
      case 'offline':
        return i18n.t('pdfs.state.offline', sofar)
      case 'noRoom':
      case 'wrong':
      case 'failed':
        return i18n.t(`pdfs.state.${model.state}`)
      default:
        return ''
    }
  })
  /** It stopped by itself: that is no aside. */
  const stuck = $derived(isStopped(model) && model.state !== 'paused')
</script>

<li>
  <div class="row">
    <div class="what">
      <h4>{name}</h4>
      <p class="quiet">{under}</p>
    </div>
    {#if there}
      {#if id === 'questions' && !status.program}
        <span class="end"
          ><span class="warn"><Icon name="warning" size={16} /></span>{i18n.t(
            'pdfs.program.lacking',
          )}</span
        >
      {:else}
        <span class="end"
          ><span class="good"><Icon name="check" size={16} /></span>{i18n.t(
            'pdfs.state.there',
          )}</span
        >
      {/if}
      {#if id === 'questions'}
        <Button variant="plain" onclick={() => void models.remove(id)}>
          {i18n.t('pdfs.model.delete')}
        </Button>
      {/if}
    {:else if model.state === 'missing'}
      <Button onclick={() => void models.load(id === 'questions')}>
        {i18n.t('pdfs.model.add', { size: size(model.of) })}
      </Button>
    {:else}
      {#if isStopped(model)}
        <Button onclick={() => void models.setPaused(false)}>{i18n.t('pdfs.model.goOn')}</Button>
      {:else if model.state === 'loading'}
        <Button onclick={() => void models.setPaused(true)}>{i18n.t('passages.pause')}</Button>
      {/if}
      <Button variant="plain" onclick={() => void models.remove(id)}>
        {i18n.t('pdfs.model.cancel')}
      </Button>
    {/if}
  </div>
  {#if line}
    <Meter value={model.done / model.of} size="sm" label={name} />
    <p class="line" class:quiet={!stuck}>{line}</p>
  {/if}
  {#if id === 'questions' && model.state !== 'missing' && !status.program}
    <ProgramGuide system={status.computer.system} />
  {/if}
</li>

<style>
  li {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-12) 0;
    border-top: 1px solid var(--color-separator);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .what {
    flex: 1;
    min-width: 0;
  }
  h4,
  p {
    margin: 0;
  }
  h4 {
    font: var(--type-emphasis);
  }
  .quiet,
  .end {
    color: var(--color-label-secondary);
  }
  .end {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  .good,
  .warn {
    display: inline-flex;
    color: var(--color-success);
  }
  .warn {
    color: var(--color-warning);
  }
  .line {
    font-variant-numeric: tabular-nums;
  }
</style>
