<script lang="ts">
  import { MIN_PANDOC, PANDOC_FORMATS, PANDOC_TRAITS } from '@core/export/pandoc/program'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import { pandoc } from './pandoc.svelte'
  import type { PandocResult } from './pandoc.svelte'

  const info = $derived(pandoc.info)
  const result = $derived(pandoc.result)
  const traits = $derived(PANDOC_TRAITS[pandoc.format])
  const formats = $derived(
    PANDOC_FORMATS.map((format) => ({ value: format, label: i18n.t(`pandoc.format.${format}`) })),
  )

  /** What the document could not take as it is, in the writer's words. */
  const said = (problem: PandocResult['problems'][number]): string =>
    i18n.t(`pandoc.problem.${problem.kind}`, { detail: problem.detail })
</script>

{#snippet actions()}
  <span class="version">{i18n.t('pandoc.version', { version: pandoc.info?.version ?? '' })}</span>
  <Button variant="primary" disabled={pandoc.busy} onclick={() => void pandoc.run()}>
    {pandoc.busy ? i18n.t('export.running') : i18n.t('export.run')}
  </Button>
{/snippet}

{#if pandoc.open && info}
  <Dialog
    title={i18n.t('pandoc.title')}
    closeLabel={i18n.t('export.close')}
    width="medium"
    footer={info.state === 'ready' ? actions : undefined}
    onclose={() => pandoc.close()}
  >
    <div class="body">
      {#if info.state !== 'ready'}
        <Callout tone="warning">
          {info.state === 'missing'
            ? i18n.t('pandoc.missing')
            : i18n.t('pandoc.old', { version: info.version ?? '', needed: MIN_PANDOC.join('.') })}
        </Callout>
        <p class="note">{i18n.t('pandoc.install')}</p>
        <div class="actions">
          <Button onclick={() => void pandoc.openInstallPage()}>
            {i18n.t('pandoc.install.open')}
          </Button>
          <Button onclick={() => void pandoc.check()}>{i18n.t('pandoc.check')}</Button>
        </div>
      {:else}
        <p class="note">{i18n.t('pandoc.intro')}</p>

        {#if result}
          <div class="result" role="status" aria-live="polite">
            {#if result.ok}
              <p class="done">
                <span class="mark"><Icon name="circle-check" size={16} /></span>
                <span>{i18n.t('pandoc.done', { path: result.path })}</span>
              </p>
              {#if result.folder}
                <p class="note">{i18n.t('pandoc.done.folder', { folder: result.folder })}</p>
              {/if}
            {:else if result.reason === 'no_pandoc'}
              <Callout tone="danger">{i18n.t('pandoc.missing')}</Callout>
            {:else if result.reason === 'no_style'}
              <Callout tone="danger">
                {i18n.t('pandoc.style.missing', { name: result.message })}
              </Callout>
            {:else if result.reason === 'failed'}
              <Callout tone="danger">{i18n.t('pandoc.failed')}</Callout>
              {#if result.message}<p class="message selectable">{result.message}</p>{/if}
            {/if}
            {#if result.problems.length > 0}
              <p class="note">{i18n.t('pandoc.problems')}</p>
              <ul class="problems">
                {#each result.problems as problem, index (index)}
                  <li>
                    <Link onclick={() => void pandoc.goTo(problem.sheet, problem.line)}>
                      {project.sheetLabel(problem.sheet)} · {i18n.t('export.line', {
                        line: problem.line,
                      })}
                    </Link>
                    <span>{said(problem)}</span>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}

        <Form labelWidth="wide">
          <FormRow
            label={i18n.t('pandoc.format')}
            hint={i18n.t(`pandoc.format.${pandoc.format}.hint`)}
          >
            <Select
              label={i18n.t('pandoc.format')}
              value={pandoc.format}
              options={formats}
              disabled={pandoc.busy}
              onchange={(format) => pandoc.setFormat(format)}
            />
          </FormRow>
          {#if traits.look}
            {@const kind = traits.look.kind}
            <FormRow
              label={i18n.t(`pandoc.look.${kind}`)}
              hint={i18n.t(`pandoc.look.${kind}.hint`)}
            >
              <div class="look">
                <span class="name" class:own={pandoc.look !== null}>
                  {pandoc.look ?? i18n.t('pandoc.look.standard')}
                </span>
                <Button size="sm" onclick={() => void pandoc.chooseLook(true)}>
                  {i18n.t(`pandoc.look.${kind}.choose`)}
                </Button>
                {#if pandoc.look}
                  <Button size="sm" variant="plain" onclick={() => void pandoc.chooseLook(false)}>
                    {i18n.t('pandoc.look.reset')}
                  </Button>
                {/if}
              </div>
            </FormRow>
          {/if}
          {#if pandoc.styled}
            <FormRow
              label={i18n.t('pandoc.style')}
              hint={i18n.t(
                traits.citations === 'keys' ? 'pandoc.style.hint.keys' : 'pandoc.style.hint',
              )}
            >
              <div class="look">
                <span class="name" class:own={info.style !== null}>
                  {info.style ?? i18n.t('pandoc.style.standard')}
                </span>
                <Button size="sm" onclick={() => void pandoc.chooseStyle(true)}>
                  {i18n.t('pandoc.style.choose')}
                </Button>
                {#if info.style}
                  <Button size="sm" variant="plain" onclick={() => void pandoc.chooseStyle(false)}>
                    {i18n.t('pandoc.look.reset')}
                  </Button>
                {/if}
              </div>
            </FormRow>
          {/if}
          <FormRow label={i18n.t('pandoc.content')}>
            <div class="checks">
              <Checkbox bind:checked={pandoc.numberHeadings}>
                {i18n.t('pandoc.numberHeadings')}
              </Checkbox>
              <Checkbox bind:checked={pandoc.marks}>{i18n.t('pandoc.marks')}</Checkbox>
              <Checkbox bind:checked={pandoc.comments}>
                {i18n.t(`pandoc.comments.${traits.comments}`)}
              </Checkbox>
            </div>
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
  .actions,
  .look {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
  }
  .name {
    overflow-wrap: anywhere;
  }
  /* The name of a file of the writer's own has the line to itself, its buttons below. */
  .name.own {
    flex-basis: 100%;
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
  }
  .result {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    padding-bottom: var(--sp-16);
    border-bottom: 1px solid var(--color-separator);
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
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .problems {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .problems li {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .version {
    margin-right: auto;
    color: var(--color-label-tertiary);
    font: var(--type-caption);
  }
</style>
