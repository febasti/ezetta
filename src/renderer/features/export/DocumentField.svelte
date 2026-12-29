<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { PROPS } from '@core/export/elements'
  import { pageGeometry } from '@core/export/page'
  import { checkPageSize, PAPERS } from '@core/export/paper'
  import { checkBinding } from '@core/export/profile'
  import { TEMPLATE_STYLE } from '@core/export/styles'
  import { numberIn } from '@core/export/template'
  import { exporting } from './export.svelte'

  /**
   * One of the document's own settings: its paper (a named one or one of its own size, upright or
   * across, single or facing pages; each "as the template" until the writer chooses), the binding
   * offset, hyphenation, the citation style, or an option of the template (the line spacing, the
   * parts it prints). They belong to the export, not to
   * the template, so they can be changed with a template that comes with the app as well. The
   * document's half of the dialog shows them all; an element's page shows the ones about it, the same
   * control on the same value.
   */
  interface Props {
    /**
     * `paper`, `orientation`, `page_width`, `page_height`, `facing`, `binding`, `hyphenate`,
     * `citationStyle`, or `option:<id>`.
     */
    field: string
    id: string
    /** The name of the setting, for a control that has none of its own (a checkbox in a row). */
    label?: string
    /** A checkbox with its name after it, as in a list of switches: its own, or another. */
    named?: boolean | string
  }
  let { field, id, label, named = false }: Props = $props()

  const info = $derived(exporting.info)
  const profile = $derived(exporting.profile)
  const template = $derived(info?.templates.find((t) => t.id === profile?.template))
  const lang = $derived(i18n.locale)
  const option = $derived(
    field.startsWith('option:')
      ? template?.options.find((o) => o.id === field.slice('option:'.length))
      : undefined,
  )
  /** Hyphenation: the document's own choice, else what the template's body text says. */
  const hyphenate = $derived(
    profile?.hyphenate ?? exporting.resolved['body']?.['hyphenate'] === true,
  )
  /** The decimal mark of the interface's language. */
  const decimal = (text: string): string => text.replace('.', lang === 'de' ? ',' : '.')

  /** The name of a choice of the page (a paper, an orientation) in the interface's language. */
  const named_ = (prop: string, value: unknown): string =>
    PROPS[prop]?.valueLabels?.[String(value)]?.[lang] ?? String(value)
  /** A number of centimetres as the interface writes it: at most two places, no trailing zeros. */
  const centimetres = (n: number): string => decimal(String(Math.round(n * 100) / 100))
  /** The template's own page, which the document has until its setup says another. */
  const own = $derived(exporting.templateStyle['page'] ?? {})
  const ownPaper = $derived.by(() => {
    if (own['paper'] === 'custom') {
      const page = pageGeometry(exporting.templateStyle)
      return `${centimetres(page.width)} × ${centimetres(page.height)} cm`
    }
    const name = named_('paper', own['paper'])
    return own['orientation'] === 'landscape'
      ? i18n.t('export.page.landscape', { paper: name })
      : name
  })
  const asTemplate = (value: string): string => i18n.t('export.page.asTemplate', { value })

  function setPaper(paper: string): void {
    if (!profile) return
    // The page as it is now: a paper chosen next lies the same way, one of its own starts at its size.
    const now = pageGeometry(exporting.resolved)
    delete profile.orientation
    delete profile.pageWidth
    delete profile.pageHeight
    sizeRefused = {}
    if (paper === '') {
      delete profile.paper
      return
    }
    profile.paper = paper
    if (paper === 'custom') {
      profile.pageWidth = `${Math.round(now.width * 100) / 100}cm`
      profile.pageHeight = `${Math.round(now.height * 100) / 100}cm`
    } else if (now.width > now.height) profile.orientation = 'landscape'
  }
  /** A width or height that is none a page can have: kept in the field, marked, and not stored. */
  let sizeRefused = $state<Record<string, string>>({})
  function setSize(side: 'pageWidth' | 'pageHeight', text: string): void {
    if (!profile) return
    const size = checkPageSize(text)
    if (size === null) sizeRefused = { ...sizeRefused, [side]: text }
    else {
      sizeRefused = Object.fromEntries(Object.entries(sizeRefused).filter(([key]) => key !== side))
      profile[side] = size
    }
  }

  /** A binding offset that is not one: kept in the field, marked, and not stored. */
  let bindingRefused = $state(false)
  function setBinding(text: string): void {
    if (!profile) return
    if (text.trim() === '') {
      bindingRefused = false
      delete profile.binding
      return
    }
    const binding = checkBinding(text)
    bindingRefused = binding === null
    if (binding !== null) profile.binding = binding
  }

  /** In the list of citation styles: not a style, but the way to one from a file. */
  const STYLE_FROM_FILE = '+file'
  /** The style that was chosen before that entry was, which stays chosen until a file is. */
  let styleBefore = $state('')
  $effect(() => {
    const now = exporting.profile?.citationStyle
    if (now !== undefined && now !== STYLE_FROM_FILE) styleBefore = now
  })
</script>

{#snippet size(side: 'pageWidth' | 'pageHeight')}
  <span class="short">
    <TextField
      {id}
      {label}
      value={sizeRefused[side] ?? profile?.[side] ?? ''}
      invalid={sizeRefused[side] !== undefined}
      disabled={exporting.busy}
      onchange={(e) => setSize(side, (e.currentTarget as HTMLInputElement).value)}
    />
  </span>
  {#if sizeRefused[side] !== undefined}
    <p class="refused" role="alert">{i18n.t('export.pageSize.invalid')}</p>
  {/if}
{/snippet}

{#if profile}
  {#if field === 'paper'}
    <Select
      {id}
      {label}
      value={profile.paper ?? ''}
      options={[
        { value: '', label: asTemplate(ownPaper) },
        ...[...Object.keys(PAPERS), 'custom'].map((paper) => ({
          value: paper,
          label: named_('paper', paper),
        })),
      ]}
      disabled={exporting.busy}
      onchange={setPaper}
    />
  {:else if field === 'orientation'}
    <Select
      {id}
      {label}
      value={profile.orientation ?? 'portrait'}
      options={['portrait', 'landscape'].map((value) => ({
        value,
        label: named_('orientation', value),
      }))}
      disabled={exporting.busy}
      onchange={(v) => {
        if (v === 'landscape') profile.orientation = 'landscape'
        else delete profile.orientation
      }}
    />
  {:else if field === 'page_width'}
    {@render size('pageWidth')}
  {:else if field === 'page_height'}
    {@render size('pageHeight')}
  {:else if field === 'facing'}
    <!-- What the template has itself is not kept as a choice: the document goes on following it. -->
    <Segmented
      stretch
      label={PROPS['facing']![lang]}
      value={exporting.resolved['page']?.['facing'] === 'facing' ? 'facing' : 'single'}
      options={[
        { value: 'facing', label: i18n.t('export.facing.facing') },
        { value: 'single', label: i18n.t('export.facing.single') },
      ]}
      disabled={exporting.busy}
      onchange={(v) => {
        if (v === own['facing']) delete profile.facing
        else profile.facing = v
      }}
    />
  {:else if field === 'binding'}
    <span class="short">
      <TextField
        {id}
        {label}
        value={profile.binding ?? ''}
        placeholder="0 cm"
        invalid={bindingRefused}
        disabled={exporting.busy}
        onchange={(e) => setBinding((e.currentTarget as HTMLInputElement).value)}
      />
    </span>
    {#if bindingRefused}
      <p class="refused" role="alert">{i18n.t('export.binding.invalid')}</p>
    {/if}
  {:else if field === 'hyphenate'}
    <Checkbox
      {id}
      label={named ? undefined : label}
      checked={hyphenate}
      disabled={exporting.busy}
      onchange={(on) => (profile.hyphenate = on)}
    >
      {#if named}{i18n.t('export.hyphenate')}{/if}
    </Checkbox>
  {:else if field === 'citationStyle' && info}
    <!-- The last choice is no style: it asks for a CSL file, which becomes a style of the project's
         own. -->
    <Select
      {id}
      {label}
      bind:value={profile.citationStyle}
      options={[
        // A Typst template may set a citation style of its own: the first choice leaves it to it.
        ...(exporting.isTypst
          ? [{ value: TEMPLATE_STYLE, label: i18n.t('export.citationStyle.template') }]
          : []),
        ...info.styles.map((s) => ({ value: s.id, label: s.label })),
        { value: STYLE_FROM_FILE, label: i18n.t('export.citationStyle.file') },
      ]}
      disabled={exporting.busy}
      onchange={(chosen) => {
        if (chosen !== STYLE_FROM_FILE) {
          styleBefore = chosen
          return
        }
        profile.citationStyle = styleBefore
        void exporting.addStyle()
      }}
    />
  {:else if option?.type === 'enum'}
    <Select
      {id}
      {label}
      value={String(profile.options[option.id] ?? option.default)}
      options={option.values.map((v) => ({ value: v.id, label: v.label[lang] }))}
      disabled={exporting.busy}
      onchange={(v) => (profile.options[option.id] = v)}
    />
  {:else if option?.type === 'number'}
    {@const typed = String(profile.options[option.id] ?? option.default)}
    <!-- A number (the line spacing): a value outside its bounds is marked and not used. -->
    <span class="short">
      <TextField
        {id}
        {label}
        value={decimal(typed)}
        inputmode="numeric"
        invalid={numberIn(typed, option.min, option.max) === null}
        disabled={exporting.busy}
        onvalue={(v) => (profile.options[option.id] = numberIn(v, option.min, option.max) ?? v)}
      />
    </span>
    {#if numberIn(typed, option.min, option.max) === null}
      <p class="refused" role="alert">
        {i18n.t('export.number.invalid', {
          min: decimal(String(option.min)),
          max: decimal(String(option.max)),
        })}
      </p>
    {/if}
  {:else if option?.type === 'bool'}
    <Checkbox
      {id}
      label={named ? undefined : label}
      checked={profile.options[option.id] === true ||
        (profile.options[option.id] === undefined && option.default)}
      disabled={exporting.busy}
      onchange={(on) => (profile.options[option.id] = on)}
    >
      {#if named}{typeof named === 'string' ? named : option.label[lang]}{/if}
    </Checkbox>
  {:else if option}
    <TextField
      {id}
      {label}
      value={String(profile.options[option.id] ?? option.default)}
      disabled={exporting.busy}
      onvalue={(v) => (profile.options[option.id] = v)}
    />
  {/if}
{/if}

<style>
  /* A number or a length is a short field, as in the template's own panels. */
  .short {
    display: block;
    width: calc((100% - var(--sp-24) - var(--sp-4)) / 2);
  }
  .short :global(.text-field) {
    width: 100%;
  }
  .refused {
    flex-basis: 100%;
    margin: 0;
    color: var(--color-danger);
    font: var(--type-caption);
  }
</style>
