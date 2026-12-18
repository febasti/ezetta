<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { ui } from '../../lib/ui.svelte'
  import Icon from '../../ui/Icon.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { typography } from '../../ui/typography.svelte'

  /**
   * A piece of the writing surface at its real size, with a quotation, a citation, a footnote and a
   * comment: it has the editor's own classes for them (`ui/cite.css`, `ui/notes.css`,
   * `ui/quotes.css`), so it looks as the text will. The cards stand beside the lines they belong to,
   * as in the editor's margin.
   */
  const notesInMargin = $derived(ui.footnoteMode === 'margin')
  const commentsInMargin = $derived(ui.commentMode === 'margin')
  const margin = $derived(notesInMargin || commentsInMargin)

  let sheet = $state<HTMLElement>()
  let words = $state<HTMLElement>()
  let noteMark = $state<HTMLElement>()
  let commentMark = $state<HTMLElement>()
  let noteCard = $state<HTMLElement>()
  let commentCard = $state<HTMLElement>()
  let noteTop = $state(0)
  let noteLeft = $state(0)
  let commentTop = $state(0)

  /** The width of the card that opens over the text. */
  const FLOATING = 300

  function place(): void {
    if (!sheet || !words || !noteMark) return
    const origin = sheet.getBoundingClientRect()
    const of = (mark: HTMLElement): DOMRect => mark.getBoundingClientRect()
    const down = (y: number): number => y - origin.top + sheet!.scrollTop
    const note = of(noteMark)
    if (ui.footnoteMode === 'cards') {
      noteTop = down(note.bottom) + 8
      // Under its number, and no further right than the text reaches.
      const column = words.getBoundingClientRect()
      const end = column.right - parseFloat(getComputedStyle(words).paddingRight)
      noteLeft = Math.max(column.left, Math.min(note.left, end - FLOATING)) - origin.left
    } else noteTop = down(note.top) - 8
    if (!commentMark) return
    // A card that would stand on the one before it goes below it.
    const free = notesInMargin && noteCard ? noteTop + noteCard.offsetHeight + 8 : 0
    commentTop = Math.max(down(of(commentMark).top) - 8, free)
  }
  $effect(() => {
    void [typography.kind, typography.size, typography.lineSpacing, typography.paragraphGap]
    void [ui.footnoteMode, ui.commentMode, i18n.locale]
    place()
  })
  // The lines break anew when the face is loaded and when the dialog has another width.
  $effect(() => {
    const observer = new ResizeObserver(place)
    for (const part of [words, noteCard, commentCard]) if (part) observer.observe(part)
    return () => observer.disconnect()
  })
</script>

{#snippet note()}
  <span class="cm-note-number">1</span>
  <span class="cm-note-text">{i18n.t('settings.sample.note')}</span>
{/snippet}

<div class="sample" class:margin role="img" aria-label={i18n.t('settings.sample')}>
  <div class="sheet" use:scrollbar bind:this={sheet}>
    <div class="words" bind:this={words}>
      <h4>{i18n.t('settings.sample.heading')}</h4>
      <!-- Written on one line: a break between the pieces would be a space in the text. -->
      <!-- prettier-ignore -->
      <p>{i18n.t('settings.sample.before')} <span class="cm-quoted">{i18n.t('settings.sample.quoted')}</span> <span class="together"><span class="cm-cite punct-after">{i18n.t('settings.sample.citation')}</span>.<span class="cm-footnote-marker" bind:this={noteMark}>1</span></span> {i18n.t('settings.sample.after')} {#if commentsInMargin}<span class="cm-comment-marker" bind:this={commentMark}><Icon name="comment" size={14} /></span>{:else}<span class="pill"><Icon name="comment" size={12} />{i18n.t('settings.sample.comment')}</span>{/if}</p>
      <p>{i18n.t('settings.sample.second')}</p>
    </div>
    {#if notesInMargin}
      <div class="cm-note-card card" style:top="{noteTop}px" bind:this={noteCard}>
        {@render note()}
      </div>
    {:else if ui.footnoteMode === 'cards'}
      <div
        class="cm-note-card floating"
        style:top="{noteTop}px"
        style:left="{noteLeft}px"
        style:width="{FLOATING}px"
      >
        {@render note()}
      </div>
    {/if}
    {#if commentsInMargin}
      <div
        class="cm-note-card cm-comment-card card"
        style:top="{commentTop}px"
        bind:this={commentCard}
      >
        <span class="cm-comment-symbol"><Icon name="comment" size={14} /></span>
        <span class="cm-note-text">{i18n.t('settings.sample.comment')}</span>
      </div>
    {/if}
  </div>
  {#if ui.footnoteMode === 'list'}
    <div class="list">
      <span class="name">{i18n.t('footnote.panel')}</span>
      <div class="entry">{@render note()}</div>
    </div>
  {/if}
</div>

<style>
  .sample {
    display: flex;
    flex: none;
    flex-direction: column;
    height: 288px;
    border-bottom: 1px solid var(--color-separator);
    color: var(--color-label);
    font-family: var(--font-writing);
    font-size: var(--text-writing);
    line-height: var(--line-writing);
    user-select: none;
  }
  .sheet {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: var(--sp-24) var(--sp-32) 0;
    overflow: hidden auto;
  }
  /* Clear of the dialog's close button; narrower while cards stand beside it. */
  .words {
    padding-right: var(--sp-16);
  }
  .margin .words {
    padding-right: calc(208px + var(--sp-24));
  }
  h4 {
    margin: 0;
    font-size: 1.3em;
    font-weight: 600;
    line-height: 1.35;
  }
  p {
    margin: var(--paragraph-gap-writing) 0 0;
  }
  /* The mark after a citation stays with it, as in the editor. */
  .together {
    white-space: nowrap;
  }
  .card {
    right: var(--sp-24);
    box-sizing: border-box;
    width: 208px;
  }
  .floating {
    z-index: 1;
    box-sizing: border-box;
    background: var(--color-window);
    box-shadow: var(--shadow-float);
    color: var(--color-label);
  }
  /* As the editor draws a comment in the text (`editor/markup`). */
  .pill {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
    padding: 0 var(--sp-4);
    border: 1px dashed var(--color-field-border);
    border-radius: var(--r-sm);
    color: var(--color-label-secondary);
    font-family: var(--font-ui);
    font-size: 0.72em;
    line-height: 1.5;
  }
  .list {
    flex: none;
    padding: var(--sp-8) var(--sp-32) var(--sp-12);
    border-top: 1px solid var(--color-separator);
    color: var(--color-label-secondary);
  }
  .name {
    display: block;
    font: var(--type-caption);
  }
  .entry {
    display: flex;
    gap: var(--sp-8);
    font-size: 0.75em;
  }
</style>
