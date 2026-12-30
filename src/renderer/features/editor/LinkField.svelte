<script lang="ts">
  import { ON_HAIKU } from '@shared/system'
  import { normalizeUrl } from '@core/typst/edit'
  import { tick } from 'svelte'
  import { keepTab } from '../../editor/popover'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { linkField } from './linkAddress.svelte'

  /**
   * The field for a link's address, under the words it is of (over them where there is no room).
   * Return takes the address, Escape leaves all as it was. A press elsewhere takes an address that
   * was typed, so nothing typed is lost.
   */
  const START = 'https://'
  const GAP = 4

  const request = $derived(linkField.request)
  let panel = $state<HTMLElement | null>(null)
  let value = $state('')
  let place = $state({ left: 0, top: 0 })

  function put(): void {
    const at = request?.place()
    if (!panel || !at) return
    const { width, height } = panel.getBoundingClientRect()
    const below = at.bottom + GAP
    const above = at.top - GAP - height
    place = {
      left: Math.max(GAP, Math.min(at.left, window.innerWidth - width - GAP)),
      top: below + height > window.innerHeight - GAP && above >= GAP ? above : below,
    }
  }

  $effect(() => {
    if (!request) return
    value = request.initial || START
    void tick().then(() => {
      put()
      const field = panel?.querySelector('input')
      field?.focus()
      // An address that is there is chosen, to be typed over; a new one goes on behind its start.
      if (request.initial) field?.select()
      else field?.setSelectionRange(START.length, START.length)
    })
    // The words move with the text.
    document.addEventListener('scroll', put, true)
    window.addEventListener('resize', put)
    return () => {
      document.removeEventListener('scroll', put, true)
      window.removeEventListener('resize', put)
    }
  })

  function take(left: boolean): void {
    if (!request) return
    const url = normalizeUrl(value)
    if (url === null || (left && url === request.initial))
      linkField.answer({ kind: 'cancel', left })
    else linkField.answer({ kind: 'take', url, left })
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    // Return on the button is the button's.
    if (event.key === 'Enter' && !(event.target instanceof HTMLInputElement)) return
    if (event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') take(false)
    else linkField.answer({ kind: 'cancel', left: false })
  }

  function onFocusout(): void {
    const asked = request
    // Not within the event: a press in the text is still finding its place there. The window
    // losing the focus leaves the field the one that has it.
    setTimeout(() => {
      if (linkField.request === asked && !panel?.contains(document.activeElement)) take(true)
    })
  }

  function tabs(node: HTMLElement): void {
    keepTab(node)
  }
</script>

{#if request}
  <div
    class="link"
    role="dialog"
    tabindex="-1"
    aria-label={i18n.t('prompt.linkTitle')}
    style:left="{place.left}px"
    style:top="{place.top}px"
    bind:this={panel}
    use:tabs
    onkeydown={onKeydown}
    onfocusout={onFocusout}
  >
    {#if ON_HAIKU}<span class="cm-card-sign"><Icon name="link" size={32} /></span>{/if}
    <TextField {value} label={i18n.t('prompt.linkLabel')} onvalue={(typed) => (value = typed)} />
    <div class="foot">
      <p>{i18n.t(ON_HAIKU ? 'prompt.linkLabel' : 'prompt.linkHint')}</p>
      {#if request.existing}
        <Button size="sm" variant="plain" onclick={() => linkField.answer({ kind: 'remove' })}
          >{i18n.t('prompt.linkRemove')}</Button
        >
      {/if}
      {#if ON_HAIKU}
        <span class="cm-card-keys"
          >{i18n.t(request.existing ? 'card.done' : 'card.insert')}<b>Enter</b></span
        >
      {/if}
    </div>
  </div>
{/if}

<style>
  .link {
    position: fixed;
    z-index: var(--z-popover);
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    box-sizing: border-box;
    width: 360px;
    max-width: calc(100vw - var(--sp-8));
    padding: var(--sp-12);
    border-radius: var(--r-lg);
    outline: none;
    background: var(--color-window);
    box-shadow: var(--shadow-float);
  }
  .foot {
    display: flex;
    gap: var(--sp-8);
    align-items: center;
    min-height: var(--control-sm);
  }
  p {
    flex: 1;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
