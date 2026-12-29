<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Switch from '../../ui/kit/Switch.svelte'
  import { passages } from '../passages/passages.svelte'
  import { questions } from './questions.svelte'

  /** Whether questions in the text are answered from the passages that were read through. */
  const on = $derived(questions.status !== 'off')
  let shown = $state(false)
  $effect(() => void (shown = on))
  // With the passages they are switched off too.
  $effect(() => {
    void passages.ready
    void questions.refresh()
  })
  const line = $derived(
    i18n.t(questions.status === 'noModel' ? 'question.noModel' : 'question.setting.hint'),
  )
</script>

<section aria-label={i18n.t('question.setting')}>
  <Switch bind:checked={shown} onchange={(next) => void questions.setOn(next)}>
    <span class="name">{i18n.t('question.setting')}</span>
  </Switch>
  <p role="status">{line}</p>
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin-top: var(--sp-12);
    padding-top: var(--sp-16);
    border-top: 1px solid var(--color-separator);
  }
  .name {
    font: var(--type-emphasis);
  }
  p {
    max-width: 60ch;
    margin: 0;
    color: var(--color-label-secondary);
  }
</style>
