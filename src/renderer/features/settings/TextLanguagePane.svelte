<script lang="ts">
  import { QUOTE_STYLES, quoteMarks } from '@core/typst/quoteStyle'
  import { i18n } from '../../i18n/i18n.svelte'
  import { LOCALES } from '../../i18n/translate'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import SettingsPage from './SettingsPage.svelte'

  /**
   * The language of the project's text and the quotation marks it is printed with, kept in its
   * file. The languages are those the app has its own words and citation terms for; a project whose
   * file names another one keeps it until the writer chooses.
   */
  const language = $derived(project.snapshot?.language ?? 'de')
  const known = $derived(LOCALES.some((locale) => locale === language))
  const languages = $derived([
    ...LOCALES.map((locale) => ({ value: locale as string, label: nameOf(locale) })),
    ...(known ? [] : [{ value: language, label: nameOf(language) }]),
  ])
  /** The name of a language, in the language of the interface. */
  function nameOf(code: string): string {
    try {
      return new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(code) ?? code
    } catch {
      return code // the project file may name anything
    }
  }
  function choose(value: string): void {
    const locale = LOCALES.find((one) => one === value)
    if (locale) void project.setLanguage(locale)
  }
  /** The first of the kinds: the marks of the language, with what they are. */
  const own = $derived.by((): string => {
    const { open, close } = quoteMarks(language)
    const marks = `${open[0]}…${close[0]}`
    return language === 'de' || language === 'en'
      ? i18n.t(`quoteStyle.auto.${language}`, { marks })
      : i18n.t('quoteStyle.auto', { marks })
  })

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
  <SettingsPage title={i18n.t('settings.page.text')}>
    <p class="sample">{sample}</p>
    <Form>
      <FormRow
        label={i18n.t('settings.language')}
        for="settings-text-language"
        hint={i18n.t('settings.textLanguage.hint')}
      >
        <Select
          id="settings-text-language"
          value={language}
          options={languages}
          onchange={choose}
        />
      </FormRow>
      <FormRow label={i18n.t('settings.quoteStyle')} for="settings-quote-style">
        <Select
          id="settings-quote-style"
          value={project.snapshot.quoteStyle}
          options={QUOTE_STYLES.map((style) => ({
            value: style,
            label: style === 'auto' ? own : i18n.t(`quoteStyle.${style}`),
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
