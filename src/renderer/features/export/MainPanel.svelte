<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { exporting } from './export.svelte'
  import { MAIN_ICON } from './groupIcons'
  import MainEditor from './MainEditor.svelte'
  import TypstPanel from './TypstPanel.svelte'

  const typst = $derived(exporting.detail?.typst ?? null)
  const problems = $derived(exporting.mainProblems)
  const errors = $derived(problems.filter((p) => p.severity === 'error'))
</script>

<!-- A Typst template has one thing to set: its own main file, which names the template, hands it
     the project's values and says where the text goes. -->
{#if typst}
  <TypstPanel icon={MAIN_ICON} title={i18n.t('templates.typst.main')} sub={typst.source} fill>
    <MainEditor
      value={exporting.main}
      marked={errors.map((p) => p.line)}
      label={i18n.t('templates.typst.main.field')}
      disabled={exporting.busy}
      onchange={(text) => exporting.setMain(text)}
    />

    {#if problems.length > 0}
      <ul class="problems" role="status" aria-live="polite">
        {#each problems as problem, index (index)}
          <li class={problem.severity}>
            <span class="where">{i18n.t('export.line', { line: problem.line })}</span>
            <span class="selectable">{problem.message}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </TypstPanel>
{/if}

<style>
  /* What the compiler said of the file, each with its line. */
  .problems {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    margin: 0;
    padding: 0;
    list-style: none;
    font: var(--type-body);
  }
  .problems li {
    display: flex;
    gap: var(--sp-8);
    color: var(--color-label-secondary);
  }
  .problems li.error {
    color: var(--color-danger);
  }
  .where {
    flex: none;
    font: var(--type-emphasis);
  }
</style>
