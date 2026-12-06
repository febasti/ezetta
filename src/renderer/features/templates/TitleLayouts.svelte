<script lang="ts">
  import { applyChanges, mergeSets } from '@core/export/custom'
  import type { Sets } from '@core/export/custom'
  import { bodyEmCm, lengthIn, titleBoxGeometry, withPage } from '@core/export/page'
  import { resolveStyle } from '@core/export/style'
  import type { ResolvedStyle } from '@core/export/style'
  import {
    TITLE_LAYOUTS,
    layoutChanges,
    layoutValues,
    matchingLayout,
    restoreChanges,
  } from '@core/export/titleLayouts'
  import { exporting as editor } from '../export/export.svelte'
  import { i18n } from '../../i18n/i18n.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import { pageBox, thicknessPx } from './schematics'

  /**
   * The layouts of the title page to start from, at the top of its panel: a small page for each,
   * drawn as the panel's picture draws the title page (the box with its ground and lines, a bar for
   * each part where it stands), in the template's colours. A click gives the template that layout
   * in one write; "Rückgängig" brings the values back until the next change. The layout the
   * template has is the chosen one; after a change of a value none is.
   */
  const lang = $derived(i18n.locale)
  const detail = $derived(editor.detail)
  const readOnly = $derived(detail?.builtin ?? true)
  const base = $derived<Sets>(detail?.baseSets ?? {})
  const own = $derived<Sets>(detail?.overrides ?? {})
  const current = $derived(matchingLayout(base, own))

  /** The parts drawn, in the order they are printed, with the share of the text's width a bar has. */
  const PARTS: readonly { id: string; width: number }[] = [
    { id: 'title_page_image', width: 0 },
    { id: 'title_page_head', width: 40 },
    { id: 'title_page_title', width: 80 },
    { id: 'title_page_subtitle', width: 58 },
    { id: 'title_page_mark', width: 14 },
    { id: 'title_page_author', width: 44 },
    { id: 'title_page_date', width: 26 },
    { id: 'title_page_foot', width: 50 },
  ]
  const ZONES = ['top', 'middle', 'bottom'] as const

  /** A colour of the style, as it prints: a value, or nothing. */
  const colour = (v: unknown): string | null =>
    typeof v === 'string' && /^#[0-9a-f]{6}/i.test(v) ? v : null

  /** A layout as the template would have it, drawn in pixels. */
  function drawing(id: string) {
    const changed = applyChanges(own, layoutChanges(id, base, own))
    const sets = mergeSets(base, changed.ok ? changed.sets : own)
    const template = resolveStyle({ element: sets }).style
    const style: ResolvedStyle = editor.profile ? withPage(template, editor.profile) : template
    const geometry = titleBoxGeometry(style, editor.profile?.binding ?? null)
    const page = pageBox(geometry, false, 64, 88, true)
    const em = bodyEmCm(style)
    const box = style['title_page'] ?? {}
    const across = (v: unknown, most: number): number =>
      Math.min(
        most,
        Math.round(((lengthIn(v, geometry.width, em) ?? 0) / geometry.width) * page.pw),
      )
    const fill = colour(box['fill'])
    const line = (side: string): string =>
      box[`border_${side}`] === true
        ? `${Math.max(1, Math.round(thicknessPx(box['border_thickness'], em) * 0.75))}px solid ${colour(box['border_color']) ?? 'currentColor'}`
        : 'none'
    const width = page.pw - page.inside - page.outside - page.bind
    const height = page.ph - page.top - page.bottom
    const padding = Math.max(fill || line('top') !== 'none' ? 3 : 0, across(box['padding'], 12))
    const room = Math.max(1, geometry.height - geometry.top - geometry.bottom)
    const down = (v: unknown): number =>
      Math.min(
        Math.round(height * 0.4),
        Math.max(0, Math.round(((lengthIn(v, room, em) ?? 0) / room) * height)),
      )
    /** A width as a share of the text's, in percent. */
    const share = (v: unknown): number =>
      Math.min(100, Math.round(((lengthIn(v, geometry.text, em) ?? 0) / geometry.text) * 100))
    const parts = PARTS.filter(
      (p) => p.id !== 'title_page_mark' || style[p.id]?.['divider_mark'] !== 'space',
    ).map((p) => {
      const values = style[p.id] ?? {}
      return {
        ...p,
        zone: String(values['zone'] ?? 'top'),
        align: String(values['align'] ?? 'center'),
        above: down(values['above']),
        colour: fill
          ? colour(values['color'])
          : p.id === 'title_page_mark'
            ? colour(values['color'])
            : null,
        rules: (['above', 'below'] as const)
          .filter((side) => values[`line_${side}`] === true)
          .map((side) => ({
            side,
            width: share(values[`line_${side}_width`]),
            colour: colour(values[`line_${side}_color`]),
            thick: Math.max(1, Math.round(thicknessPx(values[`line_${side}_thickness`], em) * 0.5)),
          })),
        picture:
          p.id === 'title_page_image'
            ? Math.max(
                4,
                Math.min(18, Math.round((share(values['width']) / 100) * (width - 2 * padding))),
              )
            : 0,
      }
    })
    return {
      page,
      fill,
      padding,
      lines: { top: line('top'), bottom: line('bottom'), left: line('left'), right: line('right') },
      block: String(box['text_block'] ?? 'full'),
      lead: down(box['space_above']),
      zones: ZONES.map((zone) => {
        const mine = parts.filter((p) => p.zone === zone)
        return {
          zone,
          parts: mine.map((p, i) => ({ ...p, gap: i === 0 ? 0 : Math.max(2, p.above) })),
        }
      }),
    }
  }
  const cards = $derived(TITLE_LAYOUTS.map((l) => ({ ...l, drawn: drawing(l.id) })))

  /** What "Rückgängig" brings back, while the values are still the ones the layout gave. */
  let undo = $state<{ template: string; before: Sets; after: string } | null>(null)
  const undoable = $derived(
    undo !== null &&
      undo.template === detail?.id &&
      JSON.stringify(layoutValues(own)) === undo.after,
  )

  function choose(id: string): void {
    if (readOnly || !detail) return
    const changes = layoutChanges(id, base, own)
    const after = applyChanges(own, changes)
    if (!after.ok) return
    undo = {
      template: detail.id,
      before: layoutValues(own),
      after: JSON.stringify(layoutValues(after.sets)),
    }
    void editor.setMany(changes)
  }
  function takeBack(): void {
    if (!undo) return
    const { before } = undo
    undo = null
    void editor.setMany(restoreChanges(before))
  }

  /** The arrow keys move between the layouts; Enter or a click chooses one. */
  function onKeydown(event: KeyboardEvent): void {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll('button')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + step + buttons.length) % buttons.length]?.focus()
  }
</script>

{#snippet bar(part: ReturnType<typeof drawing>['zones'][number]['parts'][number])}
  {#each part.rules.filter((r) => r.side === 'above') as rule (rule.side)}
    <span
      class="rule {part.align}"
      style:margin-top="{part.gap}px"
      style:width="{rule.width}%"
      style:height="{rule.thick}px"
      style:--ink={rule.colour}
    ></span>
  {/each}
  {#if part.id === 'title_page_image'}
    <span
      class="picture {part.align}"
      style:margin-top="{part.gap}px"
      style:width="{part.picture}px"
      style:height="{part.picture}px"
      style:--ink={part.colour}
    ></span>
  {:else}
    <span
      class="bar {part.id} {part.align}"
      style:margin-top="{part.rules.some((r) => r.side === 'above') ? 2 : part.gap}px"
      style:width="{part.width}%"
      style:--ink={part.colour}
    ></span>
  {/if}
  {#each part.rules.filter((r) => r.side === 'below') as rule (rule.side)}
    <span
      class="rule {part.align}"
      style:margin-top="2px"
      style:width="{rule.width}%"
      style:height="{rule.thick}px"
      style:--ink={rule.colour}
    ></span>
  {/each}
{/snippet}

<Section title={i18n.t('templates.layouts')} level={4} region={false}>
  {#snippet action()}
    {#if undoable}
      <Link onclick={takeBack}>{i18n.t('templates.layouts.undo')}</Link>
    {/if}
  {/snippet}
  <div
    class="cards"
    role="radiogroup"
    aria-label={i18n.t('templates.layouts.label')}
    tabindex="-1"
    onkeydown={onKeydown}
  >
    {#each cards as card, index (card.id)}
      {@const d = card.drawn}
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a choice card whose face is a drawing of the layout; ChoiceCards holds an icon only -->
      <button
        type="button"
        role="radio"
        aria-checked={card.id === current}
        tabindex={card.id === current || (current === null && index === 0) ? 0 : -1}
        disabled={readOnly}
        onclick={() => choose(card.id)}
      >
        <span
          class="page"
          aria-hidden="true"
          style:width="{d.page.pw}px"
          style:height="{d.page.ph}px"
        >
          <span
            class="box"
            class:filled={d.fill !== null}
            style:top="{d.page.top}px"
            style:bottom="{d.page.bottom}px"
            style:left="{d.page.inside + d.page.bind}px"
            style:right="{d.page.outside}px"
            style:padding="{d.padding}px"
            style:--ground={d.fill}
            style:border-top={d.lines.top}
            style:border-bottom={d.lines.bottom}
            style:border-left={d.lines.left}
            style:border-right={d.lines.right}
          >
            <span class="block {d.block}">
              {#each d.zones as zone (zone.zone)}
                <span class="zone {zone.zone}">
                  {#if zone.zone === 'top' && d.lead > 0}
                    <span class="lead" style:height="{d.lead}px"></span>
                  {/if}
                  {#each zone.parts as part (part.id)}{@render bar(part)}{/each}
                </span>
              {/each}
            </span>
          </span>
        </span>
        <span class="name">{card[lang]}</span>
      </button>
    {/each}
  </div>
</Section>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: var(--sp-8);
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-4);
    padding: var(--sp-8) var(--sp-4);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-align: center;
    cursor: default;
    transition: background var(--duration);
  }
  button:hover:not([aria-checked='true'], :disabled) {
    background: var(--color-control-hover);
  }
  button[aria-checked='true'] {
    background: var(--color-selection);
    color: var(--color-accent);
  }
  button:disabled {
    color: var(--color-label-tertiary);
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  /* The page: the paper with a hairline round it, the box in it where the layout puts it. */
  .page {
    position: relative;
    flex: none;
    box-sizing: border-box;
    border-radius: var(--r-sm);
    background: var(--color-field);
    box-shadow: 0 0 0 1px var(--color-separator);
    overflow: hidden;
  }
  button:disabled .page {
    opacity: 0.7;
  }
  .box {
    position: absolute;
    display: flex;
    box-sizing: border-box;
  }
  .box.filled {
    background: var(--ground);
  }
  /* The text's width: the box's, or a narrower one at a side of the box or in its middle; the top,
     the middle and the bottom share its height as in the panel's picture. */
  .block {
    display: grid;
    grid-template-rows: minmax(min-content, 1fr) auto minmax(min-content, 1fr);
    width: 100%;
    min-width: 0;
  }
  .block.left,
  .block.center,
  .block.right {
    width: 62%;
  }
  .block.center {
    margin: 0 auto;
  }
  .block.right {
    margin-left: auto;
  }
  .zone {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .zone.bottom {
    justify-content: flex-end;
  }
  .lead {
    flex: none;
  }
  /* A part: a bar where its lines stand, the title the heavy one; on a ground in the colour of the
     text there, else quiet. */
  .bar,
  .rule,
  .picture {
    display: block;
    flex: none;
  }
  .bar {
    height: 2px;
    border-radius: 1px;
    background: var(--ink, var(--color-label-tertiary));
    opacity: 0.75;
  }
  .bar.title_page_title {
    height: 4px;
    background: var(--ink, var(--color-label-secondary));
    opacity: 1;
  }
  .bar.title_page_mark {
    background: var(--ink, var(--color-label-tertiary));
    opacity: 1;
  }
  .rule {
    background: var(--ink, var(--color-label-secondary));
  }
  .picture {
    box-sizing: border-box;
    border: 1px solid var(--ink, var(--color-label-tertiary));
    border-radius: 50%;
    opacity: 0.75;
  }
  .center {
    align-self: center;
  }
  .right {
    align-self: flex-end;
  }
  .name {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
