<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Switch from '../../ui/kit/Switch.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { history } from './history.svelte'

  /** The present state: a name for it, and whether versions are taken at all. */
</script>

<div class="page-text">
  <h3>{i18n.t('history.now')}</h3>
  {#if history.enabled}
    <p class="lead">{i18n.t('history.nowLead')}</p>
    <form
      onsubmit={(event) => {
        event.preventDefault()
        void history.saveNamed()
      }}
    >
      <TextField
        value={history.name}
        onvalue={(v) => (history.name = v)}
        placeholder={i18n.t('history.namePlaceholder')}
        label={i18n.t('history.nameLabel')}
      />
      <Button variant="primary" type="submit" disabled={history.busy || history.name.trim() === ''}>
        {i18n.t('history.nameSave')}
      </Button>
    </form>
  {:else}
    <p class="lead">{i18n.t('history.off')}</p>
  {/if}
  <div class="auto">
    <Switch checked={history.enabled} onchange={(on) => void history.setEnabled(on)}>
      {i18n.t('history.auto')}
    </Switch>
    <p>{i18n.t('history.how')}</p>
  </div>
</div>

<style>
  .page-text {
    max-width: 560px;
    padding: var(--sp-24) var(--sp-32);
    color: var(--color-label);
    font: var(--type-body);
  }
  h3 {
    margin: 0;
    font: var(--type-large-title);
  }
  p {
    margin: 0;
    color: var(--color-label-secondary);
  }
  .lead {
    margin: var(--sp-4) 0 var(--sp-16);
  }
  form {
    display: flex;
    gap: var(--sp-8);
  }
  .auto {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin-top: var(--sp-24);
    padding-top: var(--sp-24);
    border-top: 1px solid var(--color-separator);
  }
  .auto p {
    max-width: 480px;
  }
</style>
