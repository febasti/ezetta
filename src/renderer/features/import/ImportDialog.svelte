<script lang="ts">
  import { MIN_PANDOC } from '@core/export/pandoc/program'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { IMPORT_DEPTHS, importer } from './importer.svelte'

  const info = $derived(importer.info)
  const result = $derived(importer.result)
  const depths = $derived(
    IMPORT_DEPTHS.map((depth) => ({
      value: String(depth),
      label: i18n.t(`import.depth.${depth}`),
    })),
  )
</script>

{#snippet actions()}
  <span class="version">{i18n.t('pandoc.version', { version: importer.info?.version ?? '' })}</span>
  {#if result?.ok}
    <Button onclick={() => void importer.copy()}>
      {importer.copied ? i18n.t('import.copied') : i18n.t('import.copy')}
    </Button>
    <Button variant="primary" onclick={() => importer.close()}>{i18n.t('export.close')}</Button>
  {:else}
    <Button variant="primary" disabled={importer.busy} onclick={() => void importer.run()}>
      {importer.busy ? i18n.t('import.running') : i18n.t('import.run')}
    </Button>
  {/if}
{/snippet}

{#if importer.open && info}
  <Dialog
    title={i18n.t('import.title')}
    closeLabel={i18n.t('export.close')}
    width="medium"
    footer={info.state === 'ready' ? actions : undefined}
    onclose={() => importer.close()}
  >
    <div class="body">
      {#if info.state !== 'ready'}
        <Callout tone="warning">
          {info.state === 'missing'
            ? i18n.t('pandoc.missing')
            : i18n.t('import.old', { version: info.version ?? '', needed: MIN_PANDOC.join('.') })}
        </Callout>
        <p class="note">{i18n.t('import.install')}</p>
        <div class="buttons">
          <Button onclick={() => void importer.openInstallPage()}>
            {i18n.t('pandoc.install.open')}
          </Button>
          <Button onclick={() => void importer.check()}>{i18n.t('pandoc.check')}</Button>
        </div>
      {:else if result?.ok}
        <div class="result" role="status" aria-live="polite">
          <p class="done">
            <span class="mark"><Icon name="circle-check" size={16} /></span>
            <span>{i18n.t('import.done', { file: result.file, group: result.group })}</span>
          </p>
          {#if result.problems.length > 0}
            <p class="note">{i18n.t('import.problems')}</p>
            <ul class="problems" use:scrollbar>
              {#each result.problems as problem, index (index)}
                <li>
                  {#if problem.sheet !== ''}
                    <Link onclick={() => void importer.goTo(problem.sheet, problem.line)}>
                      {importer.place(problem)}
                    </Link>
                  {/if}
                  <span class="selectable">{importer.said(problem)}</span>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {:else}
        {#if result && !result.ok}
          <div role="status" aria-live="polite">
            <Callout tone="danger">{i18n.t(`import.failed.${result.reason}`)}</Callout>
            {#if result.message}<p class="message selectable">{result.message}</p>{/if}
          </div>
        {/if}
        <p class="note">{i18n.t('import.about')}</p>
        <Form labelWidth="wide">
          <FormRow label={i18n.t('import.depth')}>
            <Select
              label={i18n.t('import.depth')}
              value={String(importer.depth)}
              options={depths}
              disabled={importer.busy}
              onchange={(value) => (importer.depth = Number(value))}
            />
          </FormRow>
        </Form>
      {/if}
    </div>
  </Dialog>
{/if}

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-16);
  }
  .note {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
  }
  .result {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
  }
  .done {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-8);
    margin: 0;
    font: var(--type-body);
    overflow-wrap: anywhere;
  }
  .done .mark {
    padding-top: 1px;
    color: var(--color-success);
  }
  .message {
    margin: var(--sp-8) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  /* A long report scrolls in the dialog; the copy button takes it all. */
  .problems {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    max-height: 320px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .problems li {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    overflow-wrap: anywhere;
  }
  .version {
    margin-right: auto;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
