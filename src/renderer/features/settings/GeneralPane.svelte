<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { LOCALES } from '../../i18n/translate'
  import { setWelcomeLines, ui } from '../../lib/ui.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import SettingsPage from './SettingsPage.svelte'
  import { settings } from './settings.svelte'

  /** The language of the interface, and what the app shows when it starts. */
</script>

<SettingsPage title={i18n.t('settings.page.general')}>
  <Form>
    <FormRow
      label={i18n.t('settings.language')}
      for="settings-language"
      hint={i18n.t('settings.language.hint')}
    >
      <Select
        id="settings-language"
        value={i18n.locale}
        options={LOCALES.map((locale) => ({
          value: locale,
          label: i18n.t(`locale.${locale}`),
        }))}
        onchange={(locale) => (i18n.locale = locale)}
      />
    </FormRow>
    <FormRow label={i18n.t('settings.launch')}>
      <Segmented
        stretch
        label={i18n.t('settings.launch')}
        value={settings.reopenLast ? 'last' : 'welcome'}
        options={[
          { value: 'welcome', label: i18n.t('settings.launch.welcome') },
          { value: 'last', label: i18n.t('settings.launch.last') },
        ]}
        onchange={(choice) => void settings.setReopenLast(choice === 'last')}
      />
    </FormRow>
    <FormRow label={i18n.t('settings.welcome')}>
      <Checkbox checked={ui.welcomeLines} onchange={setWelcomeLines}>
        {i18n.t('settings.welcome.lines')}
      </Checkbox>
    </FormRow>
  </Form>
</SettingsPage>
