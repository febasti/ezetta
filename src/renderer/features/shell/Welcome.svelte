<script lang="ts">
  import type { ShownPiece } from '@core/project/leftAt'
  import { i18n } from '../../i18n/i18n.svelte'
  import { dayAgo, formatNumber } from '../../lib/format'
  import { ui } from '../../lib/ui.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import LogoCover from '../../ui/LogoCover.svelte'
  import logoLight from '../../assets/logo-light.png'
  import logoDark from '../../assets/logo-dark.png'
  import { backup } from '../history/backup.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  type Recent = (typeof project.recent)[number]

  /** The project left last is the page; the others are listed under it. */
  const last = $derived(project.recent[0])
  const others = $derived(project.recent.slice(1))

  /** A title longer than this is set smaller, so that it takes no more than three lines. */
  const LONG_TITLE = 34

  const words = (recent: Recent): string =>
    recent.words === undefined
      ? ''
      : i18n.t('statusbar.words', { count: formatNumber(recent.words, i18n.locale) })
  const when = (recent: Recent): string =>
    recent.at === undefined ? '' : dayAgo(recent.at, Date.now(), i18n.locale)

  /** When the project was last open, and how far it is: "Gestern, 48.210 von 80.000 Wörtern". */
  const facts = $derived.by(() => {
    if (!last) return ''
    const day = when(last)
    const count =
      last.words !== undefined && last.goal
        ? i18n.t('statusbar.wordsOfGoal', {
            count: formatNumber(last.words, i18n.locale),
            goal: formatNumber(last.goal, i18n.locale),
          })
        : words(last)
    return [day.charAt(0).toLocaleUpperCase(i18n.locale) + day.slice(1), count]
      .filter((part) => part !== '')
      .join(', ')
  })

  /** The last lines written there. Null while they are read: their room is kept free. */
  let lines = $state<ShownPiece[] | null>([])
  const path = $derived(last?.path)
  $effect(() => {
    const of = path
    if (of === undefined || !ui.welcomeLines) {
      lines = []
      return
    }
    lines = null
    void window.api.project
      .leftAt({ path: of })
      .catch(() => null)
      .then((answer) => {
        if (of === path) lines = answer?.ok ? answer.value.pieces : []
      })
  })
</script>

{#snippet openers()}
  <Button variant="plain" icon="folder" onclick={() => void project.openProject()}>
    {i18n.t('welcome.open')}
  </Button>
  <Button variant="plain" icon="history" onclick={() => void backup.restoreFromFile()}>
    {i18n.t('welcome.restore')}
  </Button>
{/snippet}

<!-- The app's own settings (language, look, shortcuts) need no project: without a menu bar this is
  the way to them from here. -->
{#snippet toSettings()}
  <Button variant="plain" icon="settings" onclick={() => settings.show()}>
    {i18n.t('settings.open')}
  </Button>
{/snippet}

<!-- The writer's own work is the title page: the project left last with the lines written last, and
  the others as a table of contents. Before the first project the page is the app's. -->
<main class="welcome">
  {#if last}
    <div class="side">
      <div class="brand">
        <img class="light" src={logoLight} alt="" width="40" height="40" />
        <img class="dark" src={logoDark} alt="" width="40" height="40" />
        <span>{i18n.t('app.title')}</span>
      </div>
      <Button variant="plain" icon="plus" onclick={() => void project.createProject()}>
        {i18n.t('welcome.new')}
      </Button>
      {@render openers()}
      <Button variant="plain" icon="book" onclick={() => void project.openExample()}>
        {i18n.t('welcome.example')}
      </Button>
      <div class="end">{@render toSettings()}</div>
    </div>
    <nav class="page" aria-label={i18n.t('welcome.recent')}>
      <h1 class:long={last.title.length > LONG_TITLE} title={last.path}>{last.title}</h1>
      {#if lines === null || lines.length > 0}
        <div class="lines">
          {#if lines}
            <!-- Written on one line: a break between the pieces would be a space in the text. -->
            <!-- prettier-ignore -->
            <p>{#each lines as piece, index (index)}{#if piece.kind === 'text'}<span class:italic={piece.italic} class:bold={piece.bold}>{piece.text}</span>{:else}<span class={piece.kind}>{piece.text}</span>{/if}{/each}<span class="caret" aria-hidden="true"></span></p>
          {/if}
        </div>
      {/if}
      <div class="go">
        <Button variant="primary" size="lg" onclick={() => void project.openRecent(last.path)}>
          {i18n.t('welcome.continue')}
        </Button>
        <span class="facts">{facts}</span>
      </div>
      {#if others.length}
        <ul class="others" use:scrollbar>
          {#each others as recent (recent.path)}
            <li>
              <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a line of a table of contents: title, leader, words, day -->
              <button title={recent.path} onclick={() => void project.openRecent(recent.path)}>
                <span class="entry">
                  <span class="name">{recent.title}</span>
                  <span class="leader" aria-hidden="true"></span>
                </span>
                <span class="count">{words(recent)}</span>
                <span class="day">{when(recent)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </nav>
  {:else}
    <div class="cover"><LogoCover /></div>
    <div class="page first">
      <h1>{i18n.t('app.title')}</h1>
      <p>{i18n.t('welcome.about')}</p>
      <div class="start">
        <Button variant="primary" size="lg" onclick={() => void project.createProject()}>
          {i18n.t('welcome.new')}
        </Button>
        <Button size="lg" onclick={() => void project.openExample()}>
          {i18n.t('welcome.example.view')}
        </Button>
      </div>
      <div class="more">
        {@render openers()}
        {@render toSettings()}
      </div>
    </div>
  {/if}
</main>

<style>
  .welcome {
    display: flex;
    flex: 1;
    min-height: 0;
    background: var(--color-window);
    color: var(--color-label);
    font: var(--type-body);
  }
  /* What can be started, quiet, on the sidebar's ground. */
  .side {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-start;
    width: 208px;
    padding: calc(var(--titlebar-height) + var(--sp-8)) var(--sp-4) var(--sp-12);
    border-right: 1px solid var(--color-separator);
    background: var(--color-sidebar);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--sp-12);
    margin: 0 var(--sp-12) var(--sp-24);
    font: var(--type-brand);
  }
  .brand img {
    width: 40px;
    height: 40px;
  }
  .dark,
  :global(:root[data-theme='dark']) .light {
    display: none;
  }
  :global(:root[data-theme='dark']) .dark {
    display: block;
  }
  .end {
    margin-top: auto;
  }
  .page {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: calc(var(--sp-32) + var(--sp-8)) var(--sp-32) 0;
  }
  h1 {
    display: -webkit-box;
    flex: none;
    margin: 0;
    overflow: hidden;
    font: var(--type-work);
    overflow-wrap: anywhere;
    hyphens: auto;
    text-wrap: balance;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  h1.long {
    font: var(--type-work-long);
  }
  /* The lines written last, four at most: those further up fade out, the caret stands at the end. */
  .lines {
    display: flex;
    flex: none;
    align-items: flex-end;
    max-height: 104px;
    margin-top: var(--sp-16);
    overflow: hidden;
    font: var(--type-lines);
  }
  /* Lines of text that fill the room are cut at the top; fewer are whole, and do not fade. */
  .lines:has(p) {
    mask: linear-gradient(to top, black calc(100% - 52px), transparent);
    mask-size: 100% 104px;
    mask-position: bottom;
  }
  .lines:not(:has(p)) {
    height: 104px;
  }
  .lines p {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .italic {
    font-style: italic;
  }
  .bold {
    font-weight: 700;
  }
  /* As the editor draws a citation and a cross-reference (`ui/cite.css`). */
  .cite {
    display: inline-block;
    max-width: 100%;
    line-height: 1.2;
    padding: 1px var(--sp-4) 0;
    border-radius: var(--r-sm);
    background: color-mix(
      in oklch,
      var(--color-accent) calc(var(--selection-strength) * 0.55),
      var(--color-window)
    );
    color: var(--color-accent);
  }
  .ref {
    color: var(--color-accent);
  }
  .caret {
    display: inline-block;
    width: 2px;
    height: 1.2em;
    margin-left: 1px;
    background: var(--color-accent);
    vertical-align: -0.25em;
  }
  .go {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-12);
    margin-top: var(--sp-16);
  }
  .facts {
    min-width: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The other projects as a table of contents: the words and the days each in a column. */
  .others {
    display: grid;
    flex: 0 1 auto;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-content: start;
    min-height: 0;
    margin: var(--sp-24) 0 0;
    padding: var(--sp-12) 0;
    border-top: 1px solid var(--color-separator);
    overflow-y: auto;
    list-style: none;
  }
  .others li,
  .others button {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .others button {
    align-items: baseline;
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: inherit;
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .others button:hover .name {
    color: var(--color-accent);
  }
  .others button:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--color-focus);
  }
  .entry {
    display: flex;
    align-items: baseline;
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    font: var(--type-entry);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Dots on the line of the words, as a table of contents has them. */
  .leader {
    flex: 1;
    min-width: var(--sp-24);
    height: 2px;
    margin: 0 var(--sp-8);
    background: radial-gradient(circle, var(--color-label-tertiary) 0.8px, transparent 1px) right
      0 / 6px 2px repeat-x;
  }
  .count {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .day {
    margin-left: var(--sp-16);
    color: var(--color-label-secondary);
    text-align: right;
  }
  /* Before the first project: the app's own cover and title. */
  .cover {
    flex: none;
    width: 248px;
    border-right: 1px solid var(--color-separator);
    overflow: hidden;
  }
  .first {
    justify-content: center;
    padding-top: 0;
  }
  .first h1 {
    font: var(--type-cover);
  }
  .first p {
    margin: var(--sp-8) 0 var(--sp-24);
    color: var(--color-label-secondary);
    font: var(--type-lines);
    text-wrap: pretty;
  }
  .start {
    display: flex;
    gap: var(--sp-8);
  }
  .more {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    margin-top: var(--sp-24);
    padding-top: var(--sp-12);
    border-top: 1px solid var(--color-separator);
  }
  /* The symbols stand on the edge of the text; the fill of a button reaches out. */
  .more :global(button) {
    margin-left: calc(-1 * var(--sp-12));
  }
</style>
