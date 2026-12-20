<script lang="ts">
  import { QUOTE_STYLES, quoteMarks } from '@core/typst/quoteStyle'
  import { i18n } from '../../i18n/i18n.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import SettingsPage from './SettingsPage.svelte'

  /** The quotation marks the project's text is printed with, kept in its file. */
  const sample = $derived.by((): string => {
    const { snapshot } = project
    if (!snapshot) return ''
    const { open, close } = quoteMarks(snapshot.language, snapshot.quoteStyle)
    // A mark before a letter at the start of a word opens, any other closes.
    return i18n
      .t('settings.quoteSample')
      .replace(/(^|[\s"])(["'])(?=\p{L})|(["'])/gu, (_all, before: string, opening: string) =>
        opening ? `${before}${open[opening === '"' ? 0 : 1]}` : close[_all === '"' ? 0 : 1],
      )
  })
</script>

{#if project.snapshot}
  <SettingsPage title={i18n.t('settings.page.quotes')}>
    <p class="sample">{sample}</p>
    <Form>
      <FormRow label={i18n.t('settings.quoteStyle')} for="settings-quote-style">
        <Select
          id="settings-quote-style"
          value={project.snapshot.quoteStyle}
          options={QUOTE_STYLES.map((style) => ({
            value: style,
            label: i18n.t(`quoteStyle.${style}`),
          }))}
          onchange={(style) => void project.setQuoteStyle(style)}
        />
      </FormRow>
      <FormRow label="">
        <Checkbox
          checked={project.snapshot.quoteBlockMarks}
          onchange={(checked) => void project.setQuoteBlockMarks(checked)}
        >
          {i18n.t('project.quoteBlockMarks')}
        </Checkbox>
      </FormRow>
    </Form>
  </SettingsPage>
{/if}

<style>
  /* What the marks look like, in the writing face. */
  .sample {
    max-width: 540px;
    margin: 0 0 var(--sp-24);
    padding-bottom: var(--sp-24);
    border-bottom: 1px solid var(--color-separator);
    color: var(--color-label);
    font-family: var(--font-writing);
    font-size: var(--text-writing);
    line-height: var(--line-writing);
  }
</style>
