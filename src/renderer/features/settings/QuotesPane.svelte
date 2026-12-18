<script lang="ts">
  import { QUOTE_STYLES } from '@core/typst/quoteStyle'
  import { i18n } from '../../i18n/i18n.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import SettingsPage from './SettingsPage.svelte'

  /** The quotation marks the project's text is printed with, kept in its file. */
</script>

{#if project.snapshot}
  <SettingsPage title={i18n.t('settings.page.quotes')}>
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
