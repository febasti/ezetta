<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import {
    setColorQuoted,
    setCommentMode,
    setFootnoteMode,
    setTypewriter,
    ui,
  } from '../../lib/ui.svelte'
  import type { CommentMode, FootnoteMode } from '../../lib/ui.svelte'
  import {
    FONT_KINDS,
    FONT_OF,
    FONT_SIZE,
    LINE_SPACING,
    PARAGRAPH_GAP,
    TEXT_WIDTH,
  } from '../../ui/fonts'
  import type { NumberSetting } from '../../ui/fonts'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import NumberField from '../../ui/kit/NumberField.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { appearance, OFFERED_THEMES } from '../../ui/theme.svelte'
  import { typography } from '../../ui/typography.svelte'
  import WritingSample from './WritingSample.svelte'

  /**
   * How the window and the text in it look. A piece of the writing surface stands over the settings
   * and shows what each of them does, so none of them needs a sentence about it.
   */
  const FOOTNOTE_MODES: readonly FootnoteMode[] = ['margin', 'list', 'cards']
  const COMMENT_MODES: readonly CommentMode[] = ['text', 'margin']
</script>

{#snippet number(
  id: string,
  label: string,
  unit: string,
  range: NumberSetting,
  value: number,
  onchange: (value: number) => void,
)}
  <div class="number">
    <label for={id}>{label}</label>
    <NumberField stretch {id} {unit} {...range} {value} {onchange} />
  </div>
{/snippet}

<WritingSample />
<div class="form" use:scrollbar>
  <Form>
    <FormRow label={i18n.t('settings.theme')}>
      <Segmented
        stretch
        label={i18n.t('settings.theme')}
        value={appearance.choice}
        options={OFFERED_THEMES.map((theme) => ({
          value: theme,
          label: i18n.t(`theme.${theme}`),
        }))}
        onchange={(theme) => (appearance.choice = theme)}
      />
    </FormRow>
    <FormRow label={i18n.t('settings.font')}>
      <Segmented
        stretch
        label={i18n.t('font.kind')}
        options={FONT_KINDS.map((kind) => ({
          value: kind,
          label: i18n.t(`font.kind.${kind}`),
          face: FONT_OF[kind].stack,
        }))}
        value={typography.kind}
        onchange={(kind) => (typography.kind = kind)}
      />
    </FormRow>
    <FormRow label="">
      <div class="numbers">
        {@render number(
          'settings-size',
          i18n.t('settings.fontSize'),
          i18n.t('unit.px'),
          FONT_SIZE,
          typography.size,
          (size) => (typography.size = size),
        )}
        {@render number(
          'settings-spacing',
          i18n.t('settings.lineSpacing'),
          i18n.t('unit.times'),
          LINE_SPACING,
          typography.lineSpacing,
          (spacing) => (typography.lineSpacing = spacing),
        )}
        {@render number(
          'settings-paragraph',
          i18n.t('settings.paragraphSpacing'),
          i18n.t('unit.times'),
          PARAGRAPH_GAP,
          typography.paragraphGap,
          (gap) => (typography.paragraphGap = gap),
        )}
        {@render number(
          'settings-width',
          i18n.t('settings.textWidth'),
          i18n.t('unit.px'),
          TEXT_WIDTH,
          typography.width,
          (width) => (typography.width = width),
        )}
      </div>
    </FormRow>
    <FormRow label={i18n.t('settings.footnotes')}>
      <Segmented
        stretch
        label={i18n.t('settings.footnotes')}
        value={ui.footnoteMode}
        options={FOOTNOTE_MODES.map((mode) => ({
          value: mode,
          label: i18n.t(`footnotes.mode.${mode}`),
        }))}
        onchange={setFootnoteMode}
      />
    </FormRow>
    <FormRow label={i18n.t('settings.comments')}>
      <Segmented
        stretch
        label={i18n.t('settings.comments')}
        value={ui.commentMode}
        options={COMMENT_MODES.map((mode) => ({
          value: mode,
          label: i18n.t(`comments.mode.${mode}`),
        }))}
        onchange={setCommentMode}
      />
    </FormRow>
    <FormRow label="">
      <div class="boxes">
        <Checkbox checked={ui.colorQuoted} onchange={setColorQuoted}>
          {i18n.t('settings.quoted.color')}
        </Checkbox>
        <Checkbox checked={ui.typewriter} onchange={setTypewriter}>
          {i18n.t('settings.focus.typewriter')}
        </Checkbox>
      </div>
    </FormRow>
  </Form>
</div>

<style>
  .form {
    flex: 1;
    min-height: 0;
    padding: var(--sp-24) var(--sp-24) var(--sp-16) var(--sp-32);
    overflow-y: auto;
  }
  /* The four numbers of the type in one row, each under its name. */
  .numbers {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--sp-12);
  }
  .number {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }
  .number label {
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .boxes {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4) var(--sp-24);
  }
</style>
