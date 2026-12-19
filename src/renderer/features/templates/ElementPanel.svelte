<script lang="ts">
  import { tick } from 'svelte'
  import {
    ALL_OF,
    DOCUMENT_PAGE_PROPS,
    ELEMENTS,
    MODIFIERS,
    PROPS,
    defaultWord,
    elementById,
    isModifier,
    mayBeRelative,
    propLabel,
  } from '@core/export/elements'
  import type { ElementDef, PropDef } from '@core/export/elements'
  import { COLOR_TOKENS, checkValue, paletteColors } from '@core/export/style'
  import type { StyleValue } from '@core/export/style'
  import { INHERIT } from '@core/export/custom'
  import { elementFont, findFamily, hasItalic, hasWeight } from '@core/export/fonts'
  import type { FontProblem } from '@core/export/fonts'
  import { i18n } from '../../i18n/i18n.svelte'
  import type { MessageKey } from '../../i18n/translate'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import DocumentField from '../export/DocumentField.svelte'
  import { exporting as editor, EXPORT, PALETTE } from '../export/export.svelte'
  import { inspector } from '../export/inspector.svelte'
  import { pageFields } from '../export/pageFields'
  import { preview } from '../export/preview.svelte'
  import { project } from '../sidebar/project.svelte'
  import ChoiceGlyph from './ChoiceGlyph.svelte'
  import ColorField from './ColorField.svelte'
  import FontPicker from './FontPicker.svelte'
  import LengthField from './LengthField.svelte'
  import ReadonlyNote from './ReadonlyNote.svelte'
  import TitleLayouts from './TitleLayouts.svelte'
  import { elementIcon, partsOf, shownIds } from './elementTree'
  import type { Part, PartSection } from './elementTree'
  import { fontProblemText } from './fontProblems'
  import { TOGGLE_ICONS, panelLines } from './panelLines'

  /**
   * The column of one element: what a change applies to, then every value of it and of its parts in
   * rows, one part under the other. The name of the part that is read stays at the top and the names
   * of the parts below stay at the foot, so none is out of sight. A row that is pointed at shows on
   * the pages what it is about, and a length says beside its field how long it is on the paper.
   */
  let { id }: { id: string } = $props()

  const lang = $derived(i18n.locale)
  const detail = $derived(editor.detail)
  const readOnly = $derived(detail?.builtin ?? true)
  const element = $derived(elementById(id) ?? ELEMENTS[0]!)
  const facing = $derived(editor.resolved['page']?.['facing'] === 'facing')

  /**
   * What an element that stands for others ("Alle Überschriften") shows for a modifier: what all
   * of them have, else nothing (they differ). A choice there is set on every one of them.
   */
  const groupValues = $derived<Record<string, Record<string, StyleValue>>>(
    Object.fromEntries(
      Object.entries(ALL_OF).map(([group, ids]) => {
        const values = { ...editor.resolved[group] }
        for (const prop of Object.keys(MODIFIERS)) {
          if (!(prop in values)) continue
          const all = new Set(ids.map((one) => editor.resolved[one]?.[prop] ?? null))
          values[prop] = all.size === 1 ? [...all][0]! : null
        }
        return [group, values]
      }),
    ),
  )
  const valuesOf = (el: string): Record<string, StyleValue> =>
    groupValues[el] ?? editor.resolved[el] ?? {}

  const parts = $derived(
    partsOf(id, valuesOf(id), lang)
      .map((part) => ({
        ...part,
        sections: part.sections.filter(
          (s) => shownIds(s, valuesOf(part.element), facing).length > 0,
        ),
      }))
      .filter((part) => part.sections.length > 0),
  )

  /** The families a property can name, with what each has: the compiler's own and the system's. */
  const families = $derived(detail?.families ?? [])
  const familyOf = (el: string) => findFamily(families, elementFont(editor.resolved, el))
  /** The family of a part with its own type (the bullets of a list): its own, else the element's. */
  const partFamilyOf = (el: string, prop: string) => {
    const own = valuesOf(el)[prop]
    return typeof own === 'string' ? findFamily(families, own) : familyOf(el)
  }
  /** What an element asks of its font that the font does not have, for the property it is about. */
  const problemFor = (el: string, prop: string): FontProblem | undefined =>
    editor.fontIssues.find(
      (p) =>
        p.element === el &&
        ('part' in p && p.part
          ? prop ===
            `${p.part}_${p.kind === 'missing' ? 'font' : p.kind === 'italic' ? 'style' : 'weight'}`
          : p.kind === 'missing' || p.kind === 'emphasis' || p.kind === 'strong'
            ? prop === 'font'
            : p.kind === 'smallcaps'
              ? prop === 'text_case'
              : p.kind === prop),
    )

  /** The value was changed by the writer, against what the template was made from. */
  const own = (el: string, prop: string): boolean => detail?.overrides[el]?.[prop] !== undefined
  const changedIn = (part: Part): boolean =>
    part.sections.some((s) => s.ids.some((prop) => own(part.element, prop)))
  const explicit = (el: string, prop: string): boolean => editor.sets[el]?.[prop] !== undefined
  /**
   * The elements in the text that take what they leave unset from the text around them (they have
   * no element above them): an unset value of theirs is "as in the text", not the compiler's own.
   */
  const IN_TEXT = new Set(['quote_inline', 'references', 'citations', 'link', 'highlight'])
  /** The nearest element above that sets a value, which one that leaves it unset takes it from. */
  function giver(el: string, prop: string): ElementDef | null {
    for (
      let at = elementById(elementById(el)?.parent ?? '');
      at;
      at = elementById(at.parent ?? '')
    ) {
      if (explicit(at.id, prop) || (at.defaults[prop] ?? null) !== null) return at
    }
    return null
  }
  const sourceName = (el: string, prop: string): string =>
    giver(el, prop)?.[lang] ??
    (IN_TEXT.has(el) ? i18n.t('templates.inherit.text') : i18n.t('templates.inherit.default'))
  /**
   * Whether a value can be taken from above: the element has one above it (or stands in the text),
   * and no built-in value of its own, which an unset value would be instead (`resolveStyle`). A
   * modifier (italic, the letter case, a line) is never taken from above: it is on or off.
   */
  const canInherit = (el: string, prop: string): boolean =>
    (elementById(el)?.parent !== null || IN_TEXT.has(el)) &&
    (elementById(el)?.defaults[prop] ?? null) === null &&
    !isModifier(prop)
  const inheritsNow = (el: string, prop: string): boolean =>
    !explicit(el, prop) && canInherit(el, prop)
  /** A length or a factor with the language's decimal mark. */
  const localNumber = (text: string): string => (lang === 'de' ? text.replace('.', ',') : text)
  /** What a value is, in words; null for none, and for a switch. */
  function inWords(prop: string, value: unknown): string | null {
    const def = PROPS[prop]!
    if (value === null || value === undefined || value === '' || typeof value === 'boolean')
      return null
    if (def.type === 'enum') return def.valueLabels?.[String(value)]?.[lang] ?? String(value)
    if (def.type === 'color')
      return COLOR_TOKENS.find((token) => token.id === value)?.[lang] ?? String(value)
    if (def.type === 'length' || def.type === 'factor')
      return localNumber(String(value)).replace(/^(-?[\d.,]+)([a-z%]+)$/, '$1 $2')
    return String(value)
  }
  /**
   * The way back of a value, if it has one: what the writer changed goes back to what the template
   * it was made from has, and one that is set although it could be taken from above is taken from
   * there.
   */
  function wayBack(el: string, prop: string): { label: string; value: string | null } | null {
    if (readOnly) return null
    if (own(el, prop)) {
      const base = inWords(prop, detail?.baseSets[el]?.[prop])
      return {
        value: null,
        label: base
          ? i18n.t('templates.revert.base', { value: base })
          : i18n.t('templates.revert.basePlain'),
      }
    }
    if (!explicit(el, prop) || !canInherit(el, prop)) return null
    const parent = elementById(el)?.parent
    const above = inWords(prop, parent ? editor.resolved[parent]?.[prop] : null)
    const from = sourceName(el, prop)
    return {
      value: INHERIT,
      label: above
        ? i18n.t('templates.revert.value', { value: above, from })
        : i18n.t('templates.revert.plain', { from }),
    }
  }
  /** Takes back the values of one row that were changed, in one step. */
  function goBack(el: string, props: readonly string[]): void {
    void editor.setMany(
      props.flatMap((prop) => {
        const back = wayBack(el, prop)
        return back ? [{ element: el, prop, value: back.value }] : []
      }),
    )
  }

  /** A typed value: set when it is valid for the property, and marked as refused when it is not. */
  function commit(el: string, def: PropDef, text: string): void {
    const key = `${el}.${def.id}`
    if (text.trim() === '') {
      // An emptied field takes the value from above, whatever the template it was made from sets.
      if (explicit(el, def.id)) void editor.set(el, def.id, INHERIT)
      return
    }
    if (checkValue(def, text, el) === null) {
      editor.refused = key
      return
    }
    editor.refused = null
    void editor.set(el, def.id, def.type === 'text' ? text : text.trim())
  }
  /** What a refused value is told. The examples name a percentage only where the length may be one. */
  const refusedText = (el: string, prop: string): string =>
    i18n.t(
      PROPS[prop]?.type === 'length' && !mayBeRelative(el, prop)
        ? 'templates.invalidAbsolute'
        : 'templates.invalid',
    )

  /** The colours of the palette, to show what a colour that names one looks like. */
  const palette = $derived(paletteColors(editor.resolved['palette'] ?? {}))
  /** The elements that have a colour of the palette, by that colour. */
  const wearers = $derived(
    ['accent', 'accent_secondary'].map((colour) => ({
      colour,
      elements: ELEMENTS.filter(
        (e) =>
          e.id !== PALETTE &&
          e.props.some((p) => PROPS[p]?.type === 'color' && editor.sets[e.id]?.[p] === colour),
      ),
    })),
  )
  const field = (event: Event): string => (event.currentTarget as HTMLInputElement).value
  /** What some properties are when unset, whatever the element: no ground, or the look of the text they belong to. */
  const UNSET: Readonly<Record<string, 'none' | 'caption' | 'text'>> = {
    fill: 'none',
    frame_width: 'none',
    header_fill: 'none',
    stripe_fill: 'none',
    subhead_fill: 'none',
    footer_fill: 'none',
    label_font: 'caption',
    label_weight: 'caption',
    label_color: 'caption',
    marker_font: 'text',
    marker_weight: 'text',
    marker_color: 'text',
    number_color: 'text',
  }
  /** What an unset value is called in its field. */
  const unsetText = (el: string, prop: string): string => {
    // Code in the text is as the code block where it sets no colour of its own.
    if (el === 'code_inline' && prop === 'color') return i18n.t('templates.unset.code')
    const kind = UNSET[prop] ?? (IN_TEXT.has(el) ? 'text' : null)
    if (kind) return i18n.t(`templates.unset.${kind}`)
    if (PROPS[prop]?.type === 'factor') return i18n.t('templates.unset.factor')
    if (prop === 'letter_spacing') return '0'
    return PROPS[prop]?.type === 'length' ? i18n.t('templates.auto') : '—'
  }
  /** The language the document is written in, for the words the PDF prints where none are set. */
  const documentLanguage = $derived(project.snapshot?.language ?? lang)
  /** What an empty text field says: the word the PDF prints instead, or what the field is for. */
  const textPlaceholder = (el: string, prop: string): string =>
    defaultWord(el, prop, documentLanguage) ??
    (prop === 'number_prefix' || prop === 'number_suffix' ? '' : unsetText(el, prop))
  /** The values of a choice, with a dash first while nothing is chosen. */
  const choices = (
    def: PropDef,
    value: StyleValue,
    el: string,
  ): { value: string; label: string }[] => [
    ...(typeof value === 'string' ? [] : [{ value: '', label: unsetText(el, def.id) }]),
    ...(def.values ?? []).map((v) => ({ value: v, label: def.valueLabels?.[v]?.[lang] ?? v })),
  ]
  /** The margins of pages that do not face each other are a left and a right one. */
  const rowName = (el: string, prop: string): string =>
    !facing && (prop === 'margin_inside' || prop === 'margin_outside')
      ? i18n.t(prop === 'margin_inside' ? 'templates.margin.left' : 'templates.margin.right')
      : propLabel(el, PROPS[prop]!, lang)

  /** The values that share one row: the three places of a header, the four sides of a box. */
  const SLOTS = ['slot_left', 'slot_center', 'slot_right']
  const SIDES = ['border_left', 'border_right', 'border_top', 'border_bottom']
  const without = (ids: readonly string[], out: readonly string[]): string[] =>
    ids.filter((prop) => !out.includes(prop))

  /**
   * The document's own settings that are about an element (they belong to the export, not to the
   * template, and can be changed with a template that comes with the app too): the last part of its
   * column, the same control on the same value as in the document's half.
   */
  const DOCUMENT_FIELDS: Readonly<Record<string, readonly string[]>> = {
    page: ['paper', 'orientation', 'page_width', 'page_height', 'facing', 'binding'],
    body: ['option:line_height', 'hyphenate'],
    heading_1: ['option:chapter_new_page'],
    title_page: ['option:title_place'],
    title_head: ['option:title_place'],
    contents: ['option:contents'],
    list_of_figures: ['option:list_of_figures'],
    list_of_tables: ['option:list_of_tables'],
    list_of_listings: ['option:list_of_listings'],
    list_of_short_forms: ['option:list_of_short_forms'],
    citations: ['citationStyle'],
  }
  const exportTemplate = $derived(
    editor.info?.templates.find((t) => t.id === editor.profile?.template),
  )
  const documentFields = $derived(
    (DOCUMENT_FIELDS[id] ?? []).flatMap((one) => {
      if (DOCUMENT_PAGE_PROPS.includes(one))
        return pageFields(editor.profile).includes(one)
          ? [{ field: one, label: PROPS[one]![lang], bool: false }]
          : []
      if (!one.startsWith('option:')) {
        const label =
          one === 'binding'
            ? i18n.t('export.binding')
            : one === 'hyphenate'
              ? i18n.t('export.hyphenate')
              : i18n.t('export.citationStyle')
        return [{ field: one, label, bool: one === 'hyphenate' }]
      }
      const option = exportTemplate?.options.find((o) => o.id === one.slice('option:'.length))
      return option && !option.hidden
        ? [{ field: one, label: option.label[lang], bool: option.type === 'bool' }]
        : []
    }),
  )

  // ---- What the column says of its element

  const count = $derived(inspector.countIn(id))
  const scope = $derived(i18n.t(`templates.scope.${id}` as MessageKey, { count: count ?? 0 }))
  /** Why nothing of the element is on the pages, or of one of its parts. */
  function absence(key: string): string | null {
    if (preview.status !== 'ready' || !preview.spots || key === PALETTE || key === 'page')
      return null
    const there = preview.spots.list.some((s) => s.key === key || s.element === key)
    if (there || key === 'heading') return null
    if (key === 'header' || key === 'footer') return i18n.t('templates.absent.bar')
    if (key === 'initial') return i18n.t('templates.absent.initial')
    if (key === 'page_number') return i18n.t('templates.absent.page_number')
    if (key === 'title_page_mark') return i18n.t('templates.absent.title_page_mark')
    if (key === 'title_page_image') return i18n.t('templates.absent.title_page_image')
    return key === id ? null : i18n.t('templates.absent.part')
  }

  // ---- The parts, and where the column is read

  /** A part is opened from the pages or the list: the column goes to it, and is not told where it is read meanwhile. */
  let body = $state<HTMLElement>()
  let quietUntil = 0
  const anchors = (): HTMLElement[] =>
    body ? [...body.querySelectorAll<HTMLElement>('[data-part]')] : []
  function goToPart(part: string): void {
    if (!body) return
    const list = anchors()
    const at = list.find((a) => a.dataset['part'] === part)
    quietUntil = performance.now() + 250
    body.scrollTop = !at || at === list[0] ? 0 : at.offsetTop
  }
  let revealed = 0
  $effect(() => {
    const wish = inspector.reveal
    void id
    if (!wish || wish.serial === revealed) return
    revealed = wish.serial
    void tick().then(() => goToPart(wish.key))
  })
  function onscroll(): void {
    if (!body || performance.now() < quietUntil) return
    const line = body.scrollTop + 40
    const at = anchors().findLast((a) => a.offsetTop <= line) ?? anchors()[0]
    const key = at?.dataset['key']
    if (key) inspector.readAt(key)
  }
  /** The name of a part leads to it, here and on the pages. */
  function pressPart(part: Part): void {
    inspector.readAt(part.key)
    if (inspector.spot) preview.show(inspector.spot)
    goToPart(part.id)
  }
  /** How many names stand at the foot below this one. */
  const namesBelow = (index: number): number =>
    parts.length - 1 - index + (documentFields.length > 0 ? 1 : 0)

  const point = (el: string, prop: string, key: string) => () =>
    inspector.point({ element: el, prop, key })
  const leave = (): void => {
    inspector.point(null)
  }
  const lit = (el: string, prop: string): boolean =>
    inspector.hot?.element === el && inspector.hot.prop === prop
  // A band that is taken hold of on the page brings its row into view.
  $effect(() => {
    const hot = inspector.hot
    if (!hot || !body || body.contains(document.activeElement)) return
    const row = body.querySelector<HTMLElement>(`[data-row="${hot.element}.${hot.prop}"]`)
    if (!row || row.matches(':hover')) return
    quietUntil = performance.now() + 250
    row.scrollIntoView({ block: 'nearest' })
  })
</script>

{#snippet controlOf(el: string, prop: string)}
  {@const def = PROPS[prop]!}
  {@const value = valuesOf(el)[prop] ?? null}
  {@const key = `${el}.${prop}`}
  {@const control = `prop-${el}-${prop}`}
  {@const label = rowName(el, prop)}
  {#if prop === 'justify'}
    <!-- How the lines are set: ragged or justified, drawn as lines. -->
    <Segmented
      {label}
      options={[
        { value: 'ragged', label: i18n.t('templates.setting.ragged') },
        { value: 'justified', label: i18n.t('templates.setting.justified') },
      ]}
      value={value === true ? 'justified' : value === false ? 'ragged' : null}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v === 'justified')}
    >
      {#snippet glyph(v: string)}
        <ChoiceGlyph prop="justify" value={v} />
      {/snippet}
    </Segmented>
  {:else if def.type === 'bool' && TOGGLE_ICONS[prop]}
    {@const family = prop === 'italic' ? familyOf(el) : undefined}
    <!-- A switch of the type as its icon, as in a text editor's toolbar. Italic for a font without
         one cannot be chosen; one already chosen can be taken off. -->
    <IconButton
      id={control}
      icon={TOGGLE_ICONS[prop]!}
      {label}
      pressed={value === true}
      filled
      disabled={readOnly || (family !== undefined && !hasItalic(family) && value !== true)}
      onclick={() => void editor.set(el, prop, value !== true)}
    />
  {:else if def.type === 'bool'}
    <Checkbox
      id={control}
      {label}
      checked={value === true}
      disabled={readOnly}
      onchange={(on) => void editor.set(el, prop, on)}
    />
  {:else if def.type === 'enum' && (prop === 'columns' || (prop === 'align' && el === 'figure'))}
    <!-- A choice drawn as small pictures: the columns, and where a figure stands (its own pictures: the text's alignment has other ones). Any other is said in words. -->
    <Segmented
      {label}
      options={(def.values ?? []).map((v) => ({
        value: v,
        label: def.valueLabels?.[v]?.[lang] ?? v,
      }))}
      value={typeof value === 'string' ? value : null}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v)}
    >
      {#snippet glyph(v: string)}
        <ChoiceGlyph prop={prop === 'align' ? 'figure_align' : prop} value={v} />
      {/snippet}
    </Segmented>
  {:else if def.type === 'enum' && (prop === 'align' || prop === 'cell_align')}
    <Segmented
      {label}
      options={(def.values ?? []).map((v) => ({
        value: v,
        label: def.valueLabels?.[v]?.[lang] ?? v,
        icon: `align-${v}` as IconName,
      }))}
      value={typeof value === 'string' ? value : null}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v)}
    />
  {:else if prop === 'text_case'}
    {@const family = familyOf(el)}
    <!-- Small caps for a font without them cannot be chosen; ones already chosen can be left. The
         four samples say what they are (their names are their tooltips), so none stands beside. -->
    <Segmented
      {label}
      options={(def.values ?? []).map((v) => ({
        value: v,
        label: def.valueLabels?.[v]?.[lang] ?? v,
        sample: v === 'upper' ? 'AA' : v === 'lower' ? 'aa' : 'Aa',
        ...(v === 'smallcaps' ? { sampleStyle: 'smallcaps' as const } : {}),
        disabled: v === 'smallcaps' && family?.smallCaps === 'no' && value !== 'smallcaps',
      }))}
      value={typeof value === 'string' ? value : null}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v)}
    />
  {:else if prop === 'zone'}
    <Segmented
      {label}
      options={choices(def, value ?? 'top', el)}
      value={typeof value === 'string' ? value : null}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v)}
    />
  {:else if def.type === 'enum'}
    {@const family =
      prop === 'weight'
        ? familyOf(el)
        : prop === 'marker_weight' || prop === 'label_weight' || prop === 'label_style'
          ? partFamilyOf(el, prop === 'marker_weight' ? 'marker_font' : 'label_font')
          : undefined}
    <!-- A weight or an italic the font does not have is shown, greyed: Typst would print another. -->
    <Select
      id={control}
      {label}
      value={typeof value === 'string' ? value : ''}
      options={choices(def, value, el).map((choice) => ({
        ...choice,
        disabled:
          family !== undefined &&
          choice.value !== '' &&
          (prop === 'label_style'
            ? choice.value === 'italic' && !hasItalic(family) && value !== 'italic'
            : !hasWeight(
                family,
                choice.value,
                prop === 'weight' && valuesOf(el)['italic'] === true && hasItalic(family),
              )),
      }))}
      disabled={readOnly}
      onchange={(v) => void editor.set(el, prop, v)}
    />
  {:else if def.type === 'color'}
    <ColorField
      id={control}
      value={typeof value === 'string' ? value : null}
      {palette}
      {label}
      placeholder={unsetText(el, prop)}
      tokens={el !== PALETTE}
      own={own(el, prop)}
      invalid={editor.refused === key}
      disabled={readOnly}
      onset={(v) => void editor.set(el, prop, v ?? INHERIT)}
      oncommit={(text) => commit(el, def, text)}
    />
  {:else if def.type === 'font'}
    <FontPicker
      id={control}
      value={typeof value === 'string' ? value : ''}
      {families}
      placeholder={unsetText(el, prop)}
      invalid={editor.refused === key}
      disabled={readOnly}
      oncommit={(text) => commit(el, def, text)}
    />
  {:else if def.type === 'length' || def.type === 'factor'}
    <!-- A length says beside its field how long it is on the paper; one that is not set steps on
         from there. -->
    <LengthField
      id={control}
      factor={def.type === 'factor'}
      value={typeof value === 'string' ? value : null}
      start={def.type === 'length' ? inspector.startOf(el, prop) : null}
      {label}
      placeholder={unsetText(el, prop)}
      invalid={editor.refused === key}
      disabled={readOnly}
      oncommit={(text) => commit(el, def, text)}
    />
    {#if def.type === 'length'}
      <span class="real">{inspector.real(el, prop)}</span>
    {/if}
  {:else}
    <TextField
      id={control}
      {label}
      value={typeof value === 'string' ? value : ''}
      placeholder={textPlaceholder(el, prop)}
      invalid={editor.refused === key}
      disabled={readOnly}
      onchange={(e) => commit(el, def, field(e))}
    />
  {/if}
{/snippet}

{#snippet backOf(el: string, props: readonly string[])}
  {@const back = props.map((prop) => wayBack(el, prop)).find((way) => way !== null)}
  <!-- The place of the way back is kept for every value, so the fields of all rows end on one line. -->
  <span class="back-of">
    {#if back}
      <IconButton
        icon="undo"
        size="sm"
        label={props.length === 1 ? back.label : i18n.t('templates.revert.basePlain')}
        onclick={() => goBack(el, props)}
      />
    {/if}
  </span>
{/snippet}

{#snippet row(el: string, props: readonly string[], key: string, name?: string)}
  {@const first = props[0]!}
  {@const control = `prop-${el}-${first}`}
  {@const refused = props.find((prop) => editor.refused === `${el}.${prop}`)}
  {@const from = inheritsNow(el, first) ? giver(el, first) : null}
  <div
    class="row"
    class:lit={props.some((prop) => lit(el, prop))}
    class:inherited={props.every((prop) => inheritsNow(el, prop))}
    class:refused={refused !== undefined}
    data-row="{el}.{first}"
    role="group"
    onpointerenter={point(el, first, key)}
    onpointerleave={leave}
    onfocusin={point(el, first, key)}
    onfocusout={leave}
  >
    <label for={control}>{name ?? rowName(el, first)}</label>
    <div class="control">
      {#each props as prop (prop)}{@render controlOf(el, prop)}{/each}
      {#if from && PROPS[first]!.type !== 'bool'}
        <IconButton
          icon="arrow-up-right"
          size="sm"
          label={i18n.t('templates.giver', { name: from[lang] })}
          onclick={() => inspector.choose(from.id)}
        />
      {/if}
    </div>
    {@render backOf(el, props)}
    {#if refused}
      <p class="invalid" role="alert">{refusedText(el, refused)}</p>
    {/if}
    {#each props as prop (prop)}
      {#if problemFor(el, prop)}
        <p class="missing">{fontProblemText(problemFor(el, prop)!)}</p>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet slots(el: string, key: string)}
  <!-- The three places of a header, beside each other as on the page. -->
  <div class="slots" role="group" aria-label={i18n.t('templates.slots')}>
    {#each SLOTS as prop (prop)}
      <div
        class="slot"
        class:lit={lit(el, prop)}
        data-row="{el}.{prop}"
        role="group"
        onpointerenter={point(el, prop, key)}
        onpointerleave={leave}
        onfocusin={point(el, prop, key)}
        onfocusout={leave}
      >
        <label for="prop-{el}-{prop}">{rowName(el, prop)}</label>
        {@render controlOf(el, prop)}
      </div>
    {/each}
    {@render backOf(el, SLOTS)}
  </div>
{/snippet}

{#snippet sides(el: string, key: string)}
  <!-- The sides of a box that have a line: four buttons in one row, each a picture of its side. -->
  <div
    class="row"
    class:lit={SIDES.some((prop) => lit(el, prop))}
    role="group"
    data-row="{el}.{SIDES[0]}"
    onpointerenter={point(el, SIDES[0]!, key)}
    onpointerleave={leave}
  >
    <span class="label">{i18n.t('templates.quote.lines')}</span>
    <div class="control" role="group" aria-label={i18n.t('templates.quote.lines')}>
      {#each SIDES as prop (prop)}
        <IconButton
          id="prop-{el}-{prop}"
          label={propLabel(el, PROPS[prop]!, lang)}
          pressed={valuesOf(el)[prop] === true}
          filled
          disabled={readOnly}
          onclick={() => void editor.set(el, prop, valuesOf(el)[prop] !== true)}
        >
          {#snippet glyph()}
            <ChoiceGlyph prop="border_side" value={prop.replace('border_', '')} />
          {/snippet}
        </IconButton>
      {/each}
    </div>
    {@render backOf(el, SIDES)}
  </div>
{/snippet}

{#snippet sectionOf(part: Part, section: PartSection)}
  {@const el = part.element}
  {@const ids = shownIds(section, valuesOf(el), facing)}
  {#if ids.includes(SLOTS[0]!)}{@render slots(el, part.key)}{/if}
  {#if ids.includes(SIDES[0]!)}{@render sides(el, part.key)}{/if}
  {#each panelLines(without(ids, [...SLOTS, ...SIDES])) as line (line[0])}
    <!-- The switch of a line says it is there: under the line's own name it would say it twice. -->
    {@render row(
      el,
      line,
      part.key,
      section.line && line[0] === section.line.toggle && part.sections.length === 1
        ? i18n.t('templates.show')
        : undefined,
    )}
  {/each}
{/snippet}

{#snippet partHead(
  part: string,
  key: string,
  name: string,
  below: number,
  changed: boolean,
  onclick: () => void,
)}
  <div class="anchor" data-part={part} data-key={key}></div>
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the name of a part, which stays in sight and leads to it -->
  <button type="button" class="part" style:--below={below} {onclick}>
    <span class="part-name">{name}</span>
    {#if changed}<span class="dot" title={i18n.t('templates.changed')}></span>{/if}
  </button>
{/snippet}

<header class="head">
  <div class="back">
    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the way back, a quiet line over the name -->
    <button type="button" onclick={() => inspector.close()}>
      <Icon name="chevron-left" size={14} />{i18n.t('templates.back')}
    </button>
  </div>
  <div class="name">
    <Icon name={elementIcon(id)} size={16} />
    <h3>{element[lang]}</h3>
    {#if inspector.places.length > 1}
      <span
        class="steps"
        role="group"
        aria-label={i18n.t('templates.places.label', { name: element[lang] })}
      >
        <IconButton
          icon="chevron-left"
          size="sm"
          label={i18n.t('templates.places.previous')}
          onclick={() => inspector.step(-1)}
        />
        <span class="count" aria-live="polite">
          {i18n.t('templates.places.position', {
            n: Math.min(inspector.index, inspector.places.length - 1) + 1,
            total: inspector.places.length,
          })}
        </span>
        <IconButton
          icon="chevron-right"
          size="sm"
          label={i18n.t('templates.places.next')}
          onclick={() => inspector.step(1)}
        />
      </span>
    {/if}
  </div>
  <p class="scope">
    {scope}
    {#if absence(id)}{absence(id)}{:else if count === 0 && preview.made !== null}{i18n.t(
        'templates.sample.shown',
      )}{/if}
  </p>
  {#if id === 'page_number'}
    <p class="scope">
      <Link onclick={() => inspector.choose('header')}>{elementById('header')?.[lang]}</Link>
      <Link onclick={() => inspector.choose('footer')}>{elementById('footer')?.[lang]}</Link>
    </p>
  {/if}
  {#if readOnly}<ReadonlyNote />{/if}
</header>

<div
  class="properties"
  class:readonly={readOnly}
  style:--names={parts.length - 1 + (documentFields.length > 0 ? 1 : 0)}
  use:scrollbar
  bind:this={body}
  {onscroll}
  role="region"
  aria-label={element[lang]}
>
  {#if id === 'title_page'}
    <!-- Layouts to start from, before the values they set. -->
    <div class="layouts"><TitleLayouts /></div>
  {/if}
  {#each parts as part, index (part.id)}
    {@const several = part.sections.length > 1}
    {@render partHead(part.id, part.key, part.name, namesBelow(index), changedIn(part), () =>
      pressPart(part),
    )}
    <div class="body" role="group" aria-label={part.name}>
      {#if part.key !== id && absence(part.key)}
        <p class="note">{absence(part.key)}</p>
      {/if}
      {#each part.sections as section (section.id)}
        {#if several && !section.line && shownIds(section, valuesOf(part.element), facing).length > 1}
          <h4>{section.name}</h4>
        {/if}
        {@render sectionOf(part, section)}
      {/each}
      {#if part.element === 'body' && part.sections.some( (s) => s.ids.includes('hyphenate') ) && editor.profile?.hyphenate !== undefined}
        <!-- The document's own hyphenation is the one that prints. -->
        <p class="note">{i18n.t('templates.document.hyphenate')}</p>
      {/if}
    </div>
  {/each}
  {#if id === PALETTE}
    {#each wearers as { colour, elements } (colour)}
      <div class="body">
        <h4>{i18n.t('templates.usedBy', { name: PROPS[colour]![lang] })}</h4>
        <p class="note">
          {#each elements as one (one.id)}
            <Link onclick={() => inspector.choose(one.id)}>{one[lang]}</Link>
          {:else}
            {i18n.t('templates.usedByNone')}
          {/each}
        </p>
      </div>
    {/each}
  {/if}
  {#if documentFields.length > 0}
    {@render partHead('document', '', i18n.t('templates.document.title'), 0, false, () =>
      goToPart('document'),
    )}
    <div class="body" role="group" aria-label={i18n.t('templates.document.title')}>
      {#each documentFields as { field: one, label, bool } (one)}
        {@const control = `document-${id}-${one.replace(':', '-')}`}
        <div class="row">
          {#if bool}<span></span>{:else}<label for={control}>{label}</label>{/if}
          <div class="control document">
            <DocumentField field={one} id={control} {label} named={bool} />
          </div>
        </div>
      {/each}
      <p class="note">
        <Link onclick={() => (editor.elementId = EXPORT)}>{i18n.t('export.panel')}</Link>
      </p>
    </div>
  {/if}
</div>

<style>
  .head {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-4);
    padding: 0 var(--sp-8) var(--sp-12);
  }
  .back button {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    height: var(--control-sm);
    margin-left: calc(-1 * var(--sp-4));
    padding: 0 var(--sp-8) 0 var(--sp-4);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label-secondary);
    font: var(--type-body);
    cursor: default;
  }
  .back button:hover {
    background: var(--color-control);
    color: var(--color-label);
  }
  .back button:focus-visible,
  .part:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .name {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    min-height: var(--control-md);
    color: var(--color-label-secondary);
  }
  h3 {
    margin: 0;
    color: var(--color-label);
    font: var(--type-title);
  }
  .steps {
    display: flex;
    flex: none;
    align-items: center;
    margin-left: auto;
  }
  .count {
    min-width: 56px;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    text-align: center;
    white-space: nowrap;
  }
  .scope {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
    text-wrap: pretty;
  }
  .scope :global(a),
  .scope :global(button) {
    margin-right: var(--sp-8);
  }
  .head :global(.note) {
    margin-top: var(--sp-4);
  }
  .properties {
    position: relative;
    flex: 1;
    min-height: 0;
    margin: 0 calc(-1 * var(--sp-8));
    padding: 0 var(--sp-8);
    overflow-y: auto;
    /* What comes into view with the focus does not stop under a name that stays. */
    scroll-padding: var(--row-single) 0 calc(var(--names) * (var(--row-single) - 1px) + var(--sp-8));
  }
  /* The parts of the element, each under its name. The name of the part that is read stays at the
     top, the names of those below stay at the foot, so none is out of sight. */
  .anchor {
    height: 0;
  }
  .part {
    position: sticky;
    top: 0;
    bottom: calc(var(--below) * (var(--row-single) - 1px));
    z-index: 2;
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    box-sizing: border-box;
    width: calc(100% + var(--sp-16));
    height: var(--row-single);
    margin: 0 calc(-1 * var(--sp-8));
    padding: 0 var(--sp-16);
    border: 0;
    border-top: 1px solid var(--color-separator);
    background: var(--color-sidebar);
    color: var(--color-label);
    font: var(--type-emphasis);
    text-align: left;
    cursor: default;
  }
  .part:hover {
    background: color-mix(in srgb, var(--color-control) 100%, var(--color-sidebar));
  }
  .part-name {
    flex: 1;
  }
  /* What the writer changed in the template. */
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-accent);
  }
  .body {
    padding: var(--sp-4) 0 var(--sp-12);
  }
  h4 {
    margin: var(--sp-12) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .body > h4:first-child {
    margin-top: var(--sp-4);
  }
  .note {
    margin: var(--sp-4) var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .body > .note > :global(*) {
    margin-right: var(--sp-8);
  }
  /* A value: its name, its control, the way back. The row that is pointed at is on the ground of
     what is marked on the pages. */
  .row {
    display: grid;
    grid-template-columns: 124px minmax(0, 1fr) var(--control-sm);
    gap: 0 var(--sp-4);
    align-items: center;
    padding: var(--sp-4) 0 var(--sp-4) var(--sp-8);
    box-sizing: border-box;
    border-radius: var(--r-md);
  }
  .lit {
    background: var(--color-selection);
  }
  .row > label,
  .row > .label {
    color: var(--color-label);
    font: var(--type-body);
    hyphens: auto;
  }
  .control {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
  }
  .control > :global(:is(.select, .text-field, .font-picker)) {
    flex: 1;
    width: auto;
    min-width: 0;
  }
  .control > :global(.length) {
    flex: none;
  }
  /* The document's own settings have no way back beside them: they take its place too. */
  .control.document {
    grid-column: 2 / -1;
  }
  .real {
    flex: 1;
    min-width: 0;
    padding-left: var(--sp-4);
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .back-of {
    display: inline-flex;
    width: var(--control-sm);
    height: var(--control-md);
    align-items: center;
  }
  .layouts {
    padding: 0 var(--sp-8);
  }
  /* The three places of a header, as they stand on the page. */
  .slots {
    padding-left: var(--sp-4);
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr)) var(--control-sm);
    gap: 2px;
    align-items: end;
  }
  .slot {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: var(--sp-4);
    border-radius: var(--r-md);
  }
  .slot label {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .slot > :global(.select) {
    width: 100%;
    min-width: 0;
  }
  /* A value the template takes from the element above it is a little quieter than one it sets. */
  .inherited .control :global(:is(input, select):not(:focus)),
  .inherited .control :global(.name) {
    color: var(--color-label-secondary);
  }
  .invalid,
  .missing {
    grid-column: 2 / -1;
    margin: 0;
    font: var(--type-caption);
  }
  .invalid {
    color: var(--color-danger);
  }
  .missing {
    color: var(--color-warning);
  }
  /* The values of a template that comes with the app are read, not set: they keep the colour of text
     and their places, and nothing about them looks like a field to type in or a button to press.
     What belongs to the document (`.document`) is set here as ever. */
  .readonly
    .control:not(.document)
    :global(:is(input, select, .menu, .chip, .segmented button, .icon-button):disabled),
  .readonly .slot :global(select:disabled) {
    color: var(--color-label);
    opacity: 1;
  }
  .readonly .control:not(.document) :global(:is(.text-field, select, .menu, .chip, .length)),
  .readonly .slot :global(select) {
    border-color: transparent;
    background: transparent;
  }
  .readonly .control:not(.document) :global(:is(.text-field, select, .menu, .chip, .length input)),
  .readonly .slot :global(select) {
    padding-left: 0;
  }
  .readonly .control:not(.document) :global(:is(.steppers, .chevrons)),
  .readonly .slot :global(.chevrons) {
    visibility: hidden;
  }
  .readonly .control:not(.document) :global(.segmented) {
    background: transparent;
  }
  .readonly
    .control:not(.document)
    :global(
      :is(.segmented button:not([aria-checked='true']), .icon-button:not([aria-pressed='true']))
    ) {
    color: var(--color-label-tertiary);
  }
  .readonly .control:not(.document) :global(.segmented button[aria-checked='true']) {
    background: var(--color-control);
    box-shadow: none;
  }
  .readonly .control:not(.document) :global(.icon-button:not([aria-pressed='true'])) {
    background: transparent;
  }
  .readonly :global(.checkbox.disabled) {
    color: var(--color-label);
  }
</style>
