<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import { exporting } from './export.svelte'
  import { STARTER_ICON } from './groupIcons'
  import TypstPanel from './TypstPanel.svelte'

  const typst = $derived(exporting.detail?.typst ?? null)
  /** What the project hands a template, as the main file names it. */
  const VALUES = [
    'meta.title',
    'meta.subtitle',
    'meta.author',
    'meta.authors',
    'meta.date',
    'meta.version',
    'meta.lang',
    'meta.parts',
    'meta.bibliography',
    'body',
  ]
</script>

<!-- What to look things up in while the main file is written: the file the template came with,
     and the names the project's values have. -->
{#if typst}
  <TypstPanel icon={STARTER_ICON} title={i18n.t('templates.typst.starter')} sub={typst.source}>
    {#if typst.starter === ''}
      <Callout>{i18n.t('templates.typst.starter.none')}</Callout>
    {:else}
      <p class="about">{i18n.t('templates.typst.starter.about')}</p>
      <pre class="starter selectable">{typst.starter}</pre>
      <div class="actions">
        <Button size="sm" disabled={exporting.busy} onclick={() => void exporting.resetMain()}>
          {i18n.t('templates.typst.reset')}
        </Button>
      </div>
    {/if}

    <Section title={i18n.t('templates.typst.values')} level={4}>
      <p class="about">{i18n.t('templates.typst.values.about')}</p>
      <p class="values selectable">
        {#each VALUES as value (value)}<code>{value}</code>{/each}
      </p>
    </Section>
  </TypstPanel>
{/if}

<style>
  .about {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .values {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4) var(--sp-8);
    margin: var(--sp-8) 0 0;
  }
  code,
  .starter {
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 18px;
  }
  code {
    padding: 0 var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-control);
    color: var(--color-label);
  }
  /* The file the template came with: to read and to copy from, not to change. */
  .starter {
    margin: 0;
    padding: var(--sp-8);
    overflow: auto;
    border-radius: var(--r-sm);
    background: var(--color-control);
    color: var(--color-label-secondary);
    white-space: pre-wrap;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-8);
  }
</style>
