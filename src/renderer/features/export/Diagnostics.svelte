<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { project } from '../sidebar/project.svelte'
  import { MAIN, exporting } from './export.svelte'
  import type { Diagnostic } from './preview.svelte'

  /**
   * What the compiler said about an export or a preview: one line per message, each with the way
   * to its place (the sheet at its line, the main file of a Typst template) where it has one.
   */
  interface Props {
    diagnostics: readonly Diagnostic[]
  }
  let { diagnostics }: Props = $props()
</script>

<ul class="diagnostics">
  {#each diagnostics as d, index (index)}
    <li class={d.severity}>
      {#if d.sheet}
        <Link onclick={() => void exporting.goTo(d.sheet!, d.line)}>
          {project.sheetLabel(d.sheet)} · {i18n.t('export.line', { line: d.line })}
        </Link>
      {:else if d.main}
        <Link onclick={() => (exporting.elementId = MAIN)}>
          {i18n.t('templates.typst.main')} · {i18n.t('export.line', { line: d.line })}
        </Link>
      {:else}
        <span class="where">{i18n.t('export.template')}</span>
      {/if}
      <span class="message selectable">{d.message}</span>
    </li>
  {/each}
</ul>

<style>
  .diagnostics {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-label);
    font: var(--type-body);
  }
  .where {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  li.error .message {
    color: var(--color-danger);
  }
  .message {
    display: block;
    overflow-wrap: anywhere;
  }
</style>
