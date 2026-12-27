<script lang="ts">
  import { onMount } from 'svelte'
  import { reflow } from '@core/reflow'
  import { call } from '../../lib/api'
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import SettingsPage from './SettingsPage.svelte'

  /**
   * What the app is: its name and version, the license it is released under, and the notices of the
   * software that ships with it (Typst, LanguageTool's rules and dictionaries, the thesaurus files,
   * the libraries and fonts). The text is the file THIRD-PARTY-NOTICES.txt, read by the main process.
   */
  /** Where the source code is, as the licence promises it. */
  const SOURCE_URL = 'https://github.com/febasti/ezetta'

  let version = $state('')
  /** Null while it loads; empty when the file could not be read. */
  let notices = $state<string | null>(null)

  /** The file is wrapped by hand at a hundred columns; the box wraps its paragraphs itself. */
  const lines = $derived(notices ? reflow(notices) : [])

  onMount(async () => {
    const info = await call(window.api.app.about({}))
    version = info?.version ?? ''
    notices = info?.notices ?? ''
  })
</script>

<SettingsPage title={i18n.t('settings.page.about')}>
  <Section>
    <div class="identity">
      <h2 class="name">{i18n.t('app.title')}</h2>
      {#if version}<p class="version">{i18n.t('about.version', { version })}</p>{/if}
    </div>
    <p class="free">{i18n.t('about.free')}</p>
    <p class="source">
      <span>{i18n.t('about.copyright')}</span>
      <Link onclick={() => void call(window.api.app.openExternal({ url: SOURCE_URL }))}>
        {i18n.t('about.source')}
      </Link>
    </p>
  </Section>
  <Section title={i18n.t('about.log')}>
    <p class="hint">{i18n.t('about.log.hint')}</p>
    <div class="action">
      <Button size="sm" onclick={() => void call(window.api.app.revealLog({}))}>
        {i18n.t('about.log.show')}
      </Button>
    </div>
  </Section>
  <Section title={i18n.t('about.licenses')}>
    <p class="hint">{i18n.t('about.licenses.hint')}</p>
    {#if notices === ''}
      <p class="hint">{i18n.t('about.licenses.missing')}</p>
    {:else if notices !== null}
      <div class="notices" use:scrollbar role="document" aria-label={i18n.t('about.licenses')}>
        {#each lines as line, index (index)}
          <p class="line" class:ruler={line.ruler} style:padding-inline-start="{line.indent}ch">
            {#if line.text}{line.text}{:else}<br />{/if}
          </p>
        {/each}
      </div>
    {/if}
  </Section>
</SettingsPage>

<style>
  /* A button as wide as its words, as everywhere else, not the column's width. */
  .action {
    display: flex;
  }
  .source {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4) var(--sp-12);
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .identity {
    display: flex;
    align-items: baseline;
    gap: var(--sp-12);
  }
  .name {
    margin: 0;
    font: var(--type-title);
  }
  .version {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
  }
  .free {
    margin: 0;
    font: var(--type-body);
  }
  .hint {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .notices {
    max-height: 212px;
    margin: 0;
    /* A clear border as deep as the rounded corner keeps the scrollbar's ends out of the corners;
       the frame is the outline. */
    padding: calc(var(--sp-8) - var(--r-md)) calc(var(--sp-12) - var(--r-md));
    overflow: auto;
    border: var(--r-md) solid transparent;
    border-radius: var(--r-md);
    outline: 1px solid var(--color-field-border);
    outline-offset: -1px;
    background: var(--color-field);
    color: var(--color-label);
    font: var(--type-caption);
    font-family: var(--font-mono);
    user-select: text;
  }
  .line {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .ruler {
    overflow: hidden;
    white-space: nowrap;
  }
</style>
