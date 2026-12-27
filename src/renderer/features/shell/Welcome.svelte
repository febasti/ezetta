<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { dayAgo, formatNumber } from '../../lib/format'
  import { roving } from '../../lib/roving'
  import FolderIcon, { folderColor } from '../../ui/FolderIcon.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import LogoCover from '../../ui/LogoCover.svelte'
  import logoLight from '../../assets/logo-light.png'
  import logoDark from '../../assets/logo-dark.png'
  import { backup } from '../history/backup.svelte'
  import { settings } from '../settings/settings.svelte'
  import { project } from '../sidebar/project.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  type Recent = (typeof project.recent)[number]

  /** The project the keys are at: the one left last, until the writer goes to another. */
  let current = $state<string | null>(null)
  const chosen = $derived(
    project.recent.find((recent) => recent.path === current) ?? project.recent[0],
  )

  /** So Return opens the project left last. */
  const focusFirst = (list: HTMLElement): void => list.querySelector('button')?.focus()
  /** That focus is not the writer's doing: its ring shows once they use the keys, or come back to it. */
  let untouched = $state(true)
  const touched = (): void => void (untouched = false)

  const words = (recent: Recent): string =>
    recent.words === undefined
      ? ''
      : i18n.t('statusbar.words', { count: formatNumber(recent.words, i18n.locale) })

  /** "Heute", "Vor 4 Tagen", "2. November". */
  const when = (recent: Recent): string => {
    if (recent.at === undefined) return ''
    const day = dayAgo(recent.at, Date.now(), i18n.locale)
    return day.charAt(0).toLocaleUpperCase(i18n.locale) + day.slice(1)
  }

  /** The way to the project; of a long one the start and the last two folders. */
  const way = ({ place }: Recent): string[] => {
    if (place.kind === 'app') return [i18n.t('welcome.place.app')]
    const all = [
      ...(place.name ? [place.name] : []),
      ...(place.known ? [i18n.t(`welcome.place.${place.known}`)] : []),
      ...place.folders,
    ]
    return all.length > 4 ? [all[0]!, '…', ...all.slice(-2)] : all
  }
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

<!-- The writer's projects, the one left last on top. Before the first project the page is the
  app's cover. -->
<main class="welcome">
  {#if project.recent.length}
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
    <nav class="projects" aria-label={i18n.t('welcome.recent')}>
      <ul
        class:untouched
        use:scrollbar
        use:roving={{ items: 'button', direction: 'vertical', chosen: ['[data-current]'] }}
        use:focusFirst
      >
        {#each project.recent as recent (recent.path)}
          <li>
            <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a row of two lines: symbol, title, words, place, day -->
            <button
              class="project"
              class:chosen={recent === chosen}
              data-current={recent === chosen ? '' : undefined}
              title={`${recent.title}\n${recent.path}`}
              onfocus={() => (current = recent.path)}
              onkeydown={touched}
              onblur={touched}
              onclick={() => void project.openRecent(recent.path)}
            >
              <span class="sign" style:--sign={folderColor(recent.color ?? null)}>
                <FolderIcon icon={recent.icon ?? 'notebook'} size={20} />
              </span>
              <span class="name">{recent.title}</span>
              <span class="fact">{words(recent)}</span>
              <span class="place">
                {#if recent.place.kind === 'cloud' || recent.place.kind === 'drive'}
                  <Icon name={recent.place.kind} size={14} />
                {/if}
                {#each way(recent) as folder, index (index)}
                  {#if index > 0}<Icon name="chevron-right" size={10} />{/if}
                  <span class="folder">{folder}</span>
                {/each}
              </span>
              <span class="fact">{when(recent)}</span>
            </button>
          </li>
        {/each}
      </ul>
    </nav>
  {:else}
    <div class="cover"><LogoCover /></div>
    <div class="first">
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
  .projects {
    display: flex;
    flex: 1;
    min-width: 0;
    padding-top: var(--titlebar-height);
  }
  .projects ul {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 0 var(--sp-12) var(--sp-12);
    overflow-y: auto;
    list-style: none;
  }
  /* A project: its symbol beside two lines, what it is and where it lies, with its length and the
     day it was last open at the end of each. */
  .project {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--sp-12);
    width: 100%;
    padding: var(--sp-12);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .project:hover {
    background: var(--color-control);
  }
  .project.chosen {
    background: var(--color-selection);
  }
  .project:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--color-focus);
  }
  .untouched .project:focus-visible {
    box-shadow: none;
  }
  .sign {
    display: inline-flex;
    grid-row: 1 / 3;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: var(--r-md);
    background: color-mix(
      in oklch,
      var(--sign, var(--color-label-secondary)) 13%,
      var(--color-window)
    );
    color: var(--sign, var(--color-label-secondary));
  }
  .name,
  .folder {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font: var(--type-emphasis);
  }
  .fact,
  .place {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .fact {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .place {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    min-width: 0;
  }
  .place :global(svg) {
    flex: none;
    color: var(--color-label-tertiary);
  }
  /* Before the first project: the app's own cover and title. */
  .cover {
    flex: none;
    width: 248px;
    border-right: 1px solid var(--color-separator);
    overflow: hidden;
  }
  .first {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    padding: 0 var(--sp-32);
  }
  .first h1 {
    margin: 0;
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
