<script lang="ts">
  import { numberIn } from '@core/export/template'
  import { i18n } from '../../i18n/i18n.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { exporting as editor } from '../export/export.svelte'

  /**
   * The options of a template: what the document's half offers with it. A template of the writer's
   * own can give each another default, or leave it out.
   */
  const lang = $derived(i18n.locale)
  const detail = $derived(editor.detail)
  const readOnly = $derived(detail?.builtin ?? true)
  const field = (event: Event): string => (event.currentTarget as HTMLInputElement).value
</script>

{#if detail}
  <Callout>
    {i18n.t('templates.options.help')}
    {#if !readOnly}{i18n.t('templates.options.change')}{/if}
  </Callout>
  <div class="options">
    <div class="option option-head" aria-hidden="true">
      <span></span>
      <span>{i18n.t('templates.options.default')}</span>
      <span class="offer">{i18n.t('templates.options.offered')}</span>
    </div>
    {#each detail.options as option (option.id)}
      {@const control = `option-${option.id}`}
      <div class="option">
        <label for={control}>{option.label[lang]}</label>
        <div class="control">
          {#if option.type === 'bool'}
            <Checkbox
              id={control}
              checked={option.default}
              disabled={readOnly}
              onchange={(on) => void editor.setOption(option.id, { default: on })}
            />
          {:else if option.type === 'enum'}
            <Select
              id={control}
              value={option.default}
              options={option.values.map((v) => ({ value: v.id, label: v.label[lang] }))}
              disabled={readOnly}
              onchange={(v) => void editor.setOption(option.id, { default: v })}
            />
          {:else}
            <!-- A number in the language's decimal mark, as the document's half shows it. -->
            <TextField
              id={control}
              value={option.type === 'number'
                ? String(option.default).replace('.', lang === 'de' ? ',' : '.')
                : option.default}
              placeholder="—"
              invalid={editor.refused === `option.${option.id}`}
              disabled={readOnly}
              onchange={(e) => {
                // A number is written as the app keeps it (a point); one that is not is refused.
                const text = field(e)
                const value =
                  option.type === 'number' ? numberIn(text, option.min, option.max) : text
                if (value === null) editor.refused = `option.${option.id}`
                else {
                  editor.refused = null
                  void editor.setOption(option.id, { default: value })
                }
              }}
            />
          {/if}
        </div>
        <span class="offer">
          <Checkbox
            checked={!option.hidden}
            label={i18n.t('templates.options.offer')}
            disabled={readOnly}
            onchange={(on) => void editor.setOption(option.id, { hidden: !on })}
          />
        </span>
      </div>
    {/each}
  </div>
{/if}

<style>
  /* The options as a table: the name, its default, and whether the export dialog offers it. */
  .option {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 112px 64px;
    gap: var(--sp-8);
    align-items: center;
    padding: var(--sp-8) 0;
  }
  .option + .option {
    border-top: 1px solid var(--color-separator);
  }
  .option-head {
    padding-top: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .offer {
    justify-self: center;
  }
  .options {
    margin-top: var(--sp-12);
  }
  label {
    color: var(--color-label);
    font: var(--type-body);
  }
</style>
