<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatBytes } from '../../lib/format'
  import Button from '../../ui/kit/Button.svelte'
  import Switch from '../../ui/kit/Switch.svelte'
  import { passages } from '../passages/passages.svelte'
  import PassagesSetting from '../passages/PassagesSetting.svelte'
  import SettingsPage from '../settings/SettingsPage.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import ModelNeeds from './ModelNeeds.svelte'
  import ModelRow from './ModelRow.svelte'
  import { models } from './models.svelte'
  import SearchWays from './SearchWays.svelte'
  import ZoteroLine from './ZoteroLine.svelte'

  /**
   * The search in the writer's PDFs, which is an experiment: what it does, what is loaded for it and
   * what it needs, and once it is there, how far it is. Nothing is loaded before the writer says so.
   */
  $effect(() => {
    void models.refresh()
    void models.findGraphics()
    void zotero.refresh()
  })
  const status = $derived(models.status)
  const on = $derived(passages.on)
  /** Something of the models is there, or on its way. */
  const begun = $derived(
    status !== null &&
      (status.passages.state !== 'missing' || status.questions.state !== 'missing'),
  )
  const size = (bytes: number): string => formatBytes(bytes, i18n.locale)
  const kept = $derived(
    status
      ? [status.passages, status.questions].reduce(
          (sum, one) => sum + (one.state === 'there' ? one.kept : one.done),
          0,
        )
      : 0,
  )

  /** What the writer chose to load. The answers are read from the passages, and never come alone. */
  let wantsPassages = $state(true)
  let wantsAnswers = $state(false)
  const toLoad = $derived(
    status
      ? (wantsPassages ? status.passages.of : 0) + (wantsAnswers ? status.questions.of : 0)
      : 0,
  )
  let roomy = $state(true)
  const beside = $derived(
    !wantsPassages
      ? i18n.t('pdfs.load.choose')
      : !roomy
        ? i18n.t('pdfs.load.noRoom')
        : wantsAnswers && status?.program === false
          ? i18n.t('pdfs.load.program')
          : i18n.t('pdfs.load.from'),
  )
</script>

{#snippet trial()}
  <p><b>{i18n.t('pdfs.trial')}</b> <span class="quiet">{i18n.t('pdfs.trial.detail')}</span></p>
{/snippet}

<SettingsPage title={i18n.t('settings.page.pdfs')} tag={i18n.t('pdfs.tag')}>
  <div class="pane">
    <Switch
      checked={on}
      disabled={passages.status === null || status === null}
      onchange={(next) => void passages.setOn(next)}
    >
      <span class="name">{i18n.t('pdfs.switch')}</span>
    </Switch>
    {#if status && (!on || !begun)}
      <p>
        {i18n.t('pdfs.intro')} <b>{i18n.t('pdfs.private')}</b>
        {i18n.t('pdfs.private.detail')}
      </p>
      {#if on}
        <p><b>{i18n.t('pdfs.both')}</b> {i18n.t('pdfs.both.detail')}</p>
        <SearchWays
          choice={{
            passages: wantsPassages,
            answers: wantsAnswers,
            sizes: [size(status.passages.of), size(status.questions.of)],
            choose: (way, chosen) => {
              if (way === 'answers') {
                wantsAnswers = chosen
                wantsPassages ||= chosen
              } else {
                wantsPassages = chosen
                wantsAnswers &&= chosen
              }
            },
          }}
        />
        <ModelNeeds {status} answers={wantsAnswers} onroom={(room) => (roomy = room)} />
        <div class="act">
          <Button
            variant="primary"
            disabled={!wantsPassages || !roomy}
            onclick={() => void models.load(wantsAnswers)}
          >
            {wantsPassages
              ? i18n.t(wantsAnswers ? 'pdfs.load.both' : 'pdfs.load.size', { size: size(toLoad) })
              : i18n.t('pdfs.load')}
          </Button>
          <p class="quiet">{beside}</p>
        </div>
      {:else}
        <SearchWays />
        {#if kept > 0}
          <div class="act">
            <p class="quiet">{i18n.t('pdfs.kept', { size: size(kept) })}</p>
            <Button onclick={() => void models.clear()}>{i18n.t('pdfs.delete')}</Button>
          </div>
        {:else}
          <p>
            <b>{i18n.t('pdfs.once')}</b> <span class="quiet">{i18n.t('pdfs.once.detail')}</span>
          </p>
        {/if}
      {/if}
      {@render trial()}
    {:else if status}
      <ul class="models">
        <ModelRow id="passages" {status} />
        <ModelRow id="questions" {status} />
      </ul>
      {#if status.passages.state === 'there'}
        <ZoteroLine />
        {#if zotero.status !== null && zotero.status.state !== 'off'}<PassagesSetting />{/if}
        <section aria-labelledby="pdfs-use">
          <h4 id="pdfs-use">{i18n.t('pdfs.use')}</h4>
          <dl>
            <dt>{i18n.t('pdfs.use.passages')}</dt>
            <dd>{i18n.t('pdfs.use.passages.how')}</dd>
            <dt>{i18n.t('pdfs.use.question')}</dt>
            <dd>{i18n.t('pdfs.use.question.how')}</dd>
          </dl>
        </section>
      {:else}
        <p class="quiet">{i18n.t('pdfs.meanwhile')}</p>
      {/if}
      <p class="quiet">{i18n.t('pdfs.check')}</p>
    {/if}
  </div>
</SettingsPage>

<style>
  .pane {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
  }
  .name,
  b,
  h4 {
    font: var(--type-emphasis);
  }
  p,
  h4,
  dl,
  dd,
  ul {
    margin: 0;
    padding: 0;
  }
  p {
    max-width: 68ch;
  }
  .quiet,
  dd {
    color: var(--color-label-secondary);
  }
  .act {
    display: flex;
    align-items: center;
    gap: var(--sp-16);
  }
  .act p {
    flex: 1;
  }
  .models {
    list-style: none;
    border-bottom: 1px solid var(--color-separator);
  }
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--sp-4) var(--sp-16);
  }
</style>
