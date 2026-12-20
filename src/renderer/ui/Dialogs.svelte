<script lang="ts">
  import { tick } from 'svelte'
  import { i18n } from '../i18n/i18n.svelte'
  import { ui } from '../lib/ui.svelte'
  import Alert from './kit/Alert.svelte'
  import Button from './kit/Button.svelte'
  import Checkbox from './kit/Checkbox.svelte'
  import Form from './kit/Form.svelte'
  import FormRow from './kit/FormRow.svelte'
  import TextField from './kit/TextField.svelte'

  /** The small questions (a confirmation, a name to type), as the foundation's alerts. */
  let promptValue = $state('')
  /** Why the answer typed last was not taken; gone with the next key. */
  let refused = $state<string | null>(null)

  $effect(() => {
    if (ui.prompt) {
      promptValue = ui.prompt.initial
      refused = null
      void tick().then(() =>
        (document.getElementById('prompt-field') as HTMLInputElement)?.select(),
      )
    }
  })
  $effect(() => {
    // The confirming button has the focus, so Enter confirms and Escape cancels. Where confirming
    // takes something away, the other button has it: Enter then leaves everything as it is.
    if (ui.confirm) {
      const button = ui.confirm.danger ? 'first-child' : 'last-child'
      void tick().then(() =>
        document
          .querySelector<HTMLButtonElement>(`[role="alertdialog"] .actions button:${button}`)
          ?.focus(),
      )
    }
  })

  function answerConfirm(value: boolean): void {
    const request = ui.confirm
    ui.confirm = null
    request?.resolve(value)
  }
  function answerPrompt(value: string | null): void {
    const request = ui.prompt
    // An answer that means nothing is said to be so, and the dialog stays for another one.
    const wrong = value === null ? null : (request?.refuse?.(value) ?? null)
    if (wrong !== null) {
      refused = wrong
      ;(document.getElementById('prompt-field') as HTMLInputElement | null)?.select()
      return
    }
    ui.prompt = null
    request?.resolve(value)
  }
</script>

{#if ui.confirm}
  <Alert
    role="alertdialog"
    title={ui.confirm.title}
    message={ui.confirm.message}
    onescape={() => answerConfirm(false)}
  >
    {#if ui.confirm.option}
      {@const option = ui.confirm.option}
      <Checkbox checked={false} onchange={(checked) => option.onchange(checked)}>
        {option.label}
      </Checkbox>
    {/if}
    {#snippet actions()}
      <Button onclick={() => answerConfirm(false)}
        >{ui.confirm!.cancelLabel ?? i18n.t('confirm.cancel')}</Button
      >
      <Button
        variant={ui.confirm!.danger ? 'danger' : 'primary'}
        onclick={() => answerConfirm(true)}
      >
        {ui.confirm!.confirmLabel}
      </Button>
    {/snippet}
  </Alert>
{/if}

{#if ui.prompt}
  <Alert title={ui.prompt.title} onescape={() => answerPrompt(null)}>
    <form
      id="prompt-form"
      onsubmit={(e) => {
        e.preventDefault()
        answerPrompt(promptValue)
      }}
    >
      <Form stacked>
        <FormRow label={ui.prompt.label} for="prompt-field">
          <TextField
            id="prompt-field"
            value={promptValue}
            invalid={refused !== null}
            onvalue={(v) => {
              promptValue = v
              refused = null
            }}
            inputmode={ui.prompt.inputMode ?? 'text'}
          />
          {#if refused !== null}<p class="refused" role="alert">{refused}</p>{/if}
        </FormRow>
      </Form>
    </form>
    {#snippet actions()}
      {#if ui.prompt?.action}
        {@const action = ui.prompt.action}
        <span class="start">
          <Button
            variant="plain"
            onclick={() => {
              // Read before closing: the dialog's state is gone after it.
              const run = action.run
              answerPrompt(null)
              run()
            }}>{action.label}</Button
          >
        </span>
      {/if}
      <Button onclick={() => answerPrompt(null)}>{i18n.t('confirm.cancel')}</Button>
      <Button variant="primary" onclick={() => answerPrompt(promptValue)}>
        {i18n.t('prompt.ok')}
      </Button>
    {/snippet}
  </Alert>
{/if}

<style>
  .refused {
    margin: var(--sp-4) 0 0;
    color: var(--color-danger);
    font: var(--type-caption);
  }
  /* A further action stands apart, on the left. */
  .start {
    display: flex;
    margin-right: auto;
  }
</style>
