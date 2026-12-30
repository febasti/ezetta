<script lang="ts">
  import { onDestroy } from 'svelte'
  import { contextParts } from '@core/proof/issues'
  import type { ProofIssue } from '@core/proof/issues'
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { CATEGORIES, proof, proofWaiting } from './proof.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  const issues = $derived(editor.issues)
  const disabledCategories = $derived(project.snapshot?.proofing.disabledCategories ?? [])
  const disabledRules = $derived(project.snapshot?.proofing.disabledRules ?? [])
  const picky = $derived(project.snapshot?.proofing.level === 'picky')
  const keyOf = (issue: ProofIssue): string => `${issue.from}:${issue.ruleId}`

  /** The entry that is open, by place and rule. A new check moves entries, so it is found again by key. */
  let openKey = $state<string | null>(null)
  const open = $derived(issues.find((issue) => keyOf(issue) === openKey) ?? null)

  /** Opens an entry: its suggestions show here, and the text shows the place without selecting it. */
  function toggle(issue: ProofIssue): void {
    const same = openKey === keyOf(issue)
    openKey = same ? null : keyOf(issue)
    editor.showIssue(same ? null : issue)
  }

  function step(delta: number): void {
    if (issues.length === 0) return
    const at = open ? issues.indexOf(open) : delta > 0 ? -1 : 0
    toggle(issues[(at + delta + issues.length) % issues.length]!)
  }

  function apply(issue: ProofIssue, value: string): void {
    openKey = null
    editor.applyIssue(issue, value)
  }

  /** What is checked for is set once and then left: it stands behind a button, over the list. */
  let settingsOpen = $state(false)
  /** Whether a kind is left out: the button shows it, so a short list is not taken for all there is. */
  const limited = $derived(disabledCategories.length > 0)

  const position = $derived(open ? issues.indexOf(open) + 1 : 0)

  /** Until the first answer for the sheet, the list says it is coming rather than that all is well. */
  const waiting = $derived(proofWaiting())
  const stateText = $derived(
    waiting && proof.state === 'ready' ? i18n.t('proof.checking') : proof.stateText,
  )
  /** That the checker is ready goes without saying; the line speaks of it when it is not. */
  const trouble = $derived(proof.state !== 'ready' || !proof.knowsLanguage)
  const summary = $derived(
    waiting || trouble
      ? stateText
      : issues.length === 0
        ? i18n.t('proof.none')
        : position > 0
          ? i18n.t('proof.position', { n: position, total: issues.length })
          : i18n.t('proof.total', { count: issues.length }),
  )
  /** A language that is not checked stands in the list too, as what is set, but is not on offer. */
  const languages = $derived([
    ...(proof.knowsLanguage ? [] : [{ value: proof.settings.language, disabled: true }]),
    ...proof.languages.map((value) => ({ value, disabled: false })),
  ])

  // Leaving the tab ends the proofreading: the mark in the text goes with it.
  onDestroy(() => editor.showIssue(null))
</script>

{#snippet chooseLanguage()}
  <Button onclick={() => (settingsOpen = true)}>{i18n.t('proof.chooseLanguage')}</Button>
{/snippet}

<div class="proof" role="tabpanel" aria-labelledby="right-tab-proof">
  <header>
    <!-- One line: how many there are (or what is wrong with the checker), the steps through them,
         and the two buttons. With an empty list the words stand in its middle instead. -->
    <div class="line">
      {#if trouble && issues.length > 0}
        <span class="light {proof.state}" aria-hidden="true"></span>
      {/if}
      <p class="summary" role="status">
        <span class:sr-only={issues.length === 0}>{summary}</span>
      </p>
      <span class="tools">
        {#if issues.length > 0}
          <IconButton
            icon="chevron-up"
            word={i18n.t('proof.previous')}
            size="sm"
            label={i18n.t('proof.previous')}
            onclick={() => step(-1)}
          />
          <IconButton
            icon="chevron-down"
            word={i18n.t('proof.next')}
            size="sm"
            label={i18n.t('proof.next')}
            onclick={() => step(1)}
          />
        {/if}
      </span>
      <span class="tools">
        <IconButton
          icon="refresh"
          word={i18n.t('proof.word.recheck')}
          size="sm"
          label={i18n.t('proof.recheck')}
          disabled={!editor.path}
          onclick={() => editor.recheck()}
        />
        <IconButton
          icon="adjustments"
          word={i18n.t('proof.word.settings')}
          size="sm"
          label={i18n.t('proof.settings')}
          pressed={limited}
          expanded={settingsOpen}
          onclick={() => (settingsOpen = !settingsOpen)}
        />
      </span>
    </div>
    <!-- What is checked: the language, the kinds of issue, and how strictly. -->
    {#if settingsOpen}
      <div class="settings">
        <Select
          label={i18n.t('proof.language')}
          value={proof.settings.language}
          options={languages.map((language) => ({
            ...language,
            label: proof.languageName(language.value),
          }))}
          onchange={(value) => void proof.setLanguage(value)}
        />
        <fieldset class="kinds">
          <legend>{i18n.t('proof.checkFor')}</legend>
          {#each CATEGORIES as category (category)}
            <Checkbox
              checked={!disabledCategories.includes(category)}
              onchange={() => void proof.toggleCategory(category)}
            >
              {i18n.t(`proof.category.${category}`)}
            </Checkbox>
          {/each}
        </fieldset>
        <div class="picky">
          <Checkbox checked={picky} onchange={(on) => void proof.setPicky(on)}>
            {i18n.t('proof.picky')}
          </Checkbox>
          <p class="hint">{i18n.t('proof.pickyHint')}</p>
        </div>
      </div>
    {/if}
  </header>

  <div class="body" use:scrollbar>
    {#if !editor.path}
      <EmptyState icon="file" title={i18n.t('proof.noSheet')} />
    {:else if waiting}
      <EmptyState icon="circle-check" busy title={stateText} />
    {:else if issues.length === 0}
      <EmptyState
        icon={trouble ? 'warning' : 'circle-check'}
        title={trouble ? stateText : i18n.t('proof.none')}
        action={proof.knowsLanguage || settingsOpen ? undefined : chooseLanguage}
      />
    {:else}
      <ul class="issues">
        {#each issues as issue (keyOf(issue))}
          {@const [before, covered, after] = contextParts(issue)}
          {@const isOpen = open === issue}
          <li class:open={isOpen}>
            <div
              class="entry"
              role="button"
              tabindex="0"
              aria-expanded={isOpen}
              onclick={() => toggle(issue)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  toggle(issue)
                }
              }}
            >
              <!-- A misspelled word is its own heading: that it is misspelled is what the underline
                   says. Of the other kinds it is what is wrong. -->
              <span class="message"
                >{#if issue.category === 'spelling'}<span class="sr-only"
                    >{i18n.t('proof.misspelled')}
                  </span>{issue.text}{:else}{issue.shortMessage}{/if}</span
              >
              <span class="context"
                >{before}<mark class={issue.category}>{covered}</mark>{after}</span
              >
              {#if issue.footnote}<span class="note">{i18n.t('proof.inFootnote')}</span>{/if}
            </div>
            {#if isOpen}
              <div class="detail">
                <p class="explain">{issue.message}</p>
                {#if issue.replacements.length > 0}
                  <div class="suggestions" role="group" aria-label={i18n.t('proof.suggestions')}>
                    {#each issue.replacements as value (value)}
                      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- shares the DOM kit classes with the hover card, which is plain DOM -->
                      <button
                        type="button"
                        class="k-button k-button-sm proof-suggestion"
                        onclick={() => apply(issue, value)}
                      >
                        {value}
                      </button>
                    {/each}
                  </div>
                {:else}
                  <p class="explain">{i18n.t('proof.noSuggestion')}</p>
                {/if}
                <div class="proof-more" role="group" aria-label={i18n.t('proof.moreActions')}>
                  {#if issue.category === 'spelling'}
                    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- shares the DOM kit classes with the hover card -->
                    <button
                      type="button"
                      class="k-button k-button-sm k-button-plain proof-action"
                      onclick={() => void proof.addWord('project', issue.text)}
                    >
                      {i18n.t('proof.addToProject')}
                    </button>
                    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- shares the DOM kit classes with the hover card -->
                    <button
                      type="button"
                      class="k-button k-button-sm k-button-plain proof-action"
                      onclick={() => void proof.addWord('personal', issue.text)}
                    >
                      {i18n.t('proof.addToPersonal')}
                    </button>
                  {/if}
                  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- shares the DOM kit classes with the hover card -->
                  <button
                    type="button"
                    class="k-button k-button-sm k-button-plain proof-action"
                    onclick={() => proof.ignore(issue)}
                  >
                    {i18n.t('proof.ignore')}
                  </button>
                  <!-- Not for a misspelled word: its rule is the whole spelling check, which has its own switch above. -->
                  {#if issue.category !== 'spelling'}
                    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- shares the DOM kit classes with the hover card -->
                    <button
                      type="button"
                      class="k-button k-button-sm k-button-plain proof-action"
                      onclick={() => void proof.disableRule(issue.ruleId)}
                    >
                      {i18n.t('proof.disableRule')}
                    </button>
                  {/if}
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if disabledRules.length > 0}
      <Section title={i18n.t('proof.disabledRules')}>
        <ul class="rules">
          {#each disabledRules as rule (rule)}
            <li>
              <span class="rule" title={rule}>{proof.ruleName(rule)}</span>
              <Button size="sm" variant="plain" onclick={() => void proof.enableRule(rule)}>
                {i18n.t('proof.enableRule')}
              </Button>
            </li>
          {/each}
        </ul>
      </Section>
    {/if}
  </div>
</div>

<style>
  .proof {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-12) var(--inset-pane) var(--sp-8);
    border-bottom: 1px solid var(--color-separator);
  }
  .line {
    display: flex;
    gap: var(--sp-4);
    align-items: center;
  }
  .tools {
    display: contents;
  }
  .summary {
    flex: 1;
    min-width: 0;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .light {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-warning);
  }
  .light.missing,
  .light.failed {
    background: var(--color-danger);
  }
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
  }
  .settings > :global(.select) {
    width: 100%;
  }
  /* The four kinds in two columns, under a small heading. */
  .kinds {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 var(--sp-8);
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: var(--sp-4);
    padding: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* Under the name of its box, not under the box. */
  .picky .hint {
    margin: 0;
    padding-left: calc(var(--sp-16) + var(--sp-4) + 2px);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--sp-8) var(--sp-8) var(--sp-16);
    overflow-y: auto;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* An entry as a sheet has in its list: a hairline to the next, and the open one, with its
     explanation, suggestions and actions, the white one. */
  .issues li {
    position: relative;
    margin-bottom: var(--sp-4);
    border-radius: var(--r-md);
  }
  .issues li::after {
    content: '';
    position: absolute;
    right: var(--sp-8);
    bottom: -2px;
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
    pointer-events: none;
  }
  .issues li:last-child::after,
  .issues li.open::after,
  .issues li:has(+ .open)::after {
    background: none;
  }
  .issues li.open {
    background: var(--color-open-sheet);
    box-shadow:
      0 0 0 1px var(--color-separator),
      var(--shadow-raised);
  }
  .entry {
    display: flex;
    flex-direction: column;
    padding: var(--sp-8);
    border-radius: var(--r-md);
    font: var(--type-body);
    cursor: default;
  }
  .entry:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .message {
    font: var(--type-emphasis);
  }
  .context {
    color: var(--color-label-secondary);
    overflow-wrap: anywhere;
  }
  mark {
    padding: 0 1px;
    background: none;
    color: var(--color-label);
    text-decoration: underline wavy;
    text-decoration-thickness: 1px;
    text-underline-offset: 2px;
  }
  mark.spelling {
    text-decoration-color: var(--color-danger);
  }
  mark.grammar {
    text-decoration-color: var(--color-warning);
  }
  mark.style {
    text-decoration-color: var(--color-accent);
  }
  mark.typography {
    text-decoration-color: var(--color-label-tertiary);
  }
  .note {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    padding: 0 var(--sp-8) var(--sp-12);
  }
  /* Its buttons have no ground: their words stand under the others. */
  .detail .proof-more {
    margin-inline: calc(-1 * var(--sp-8));
  }
  .explain {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .suggestions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
  }
  .rules li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-8);
  }
  .rule {
    min-width: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-family: var(--font-mono);
    text-overflow: ellipsis;
  }
</style>
