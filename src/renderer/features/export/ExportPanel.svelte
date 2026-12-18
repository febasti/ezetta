<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { project } from '../sidebar/project.svelte'
  import PropertiesPanel from '../templates/PropertiesPanel.svelte'
  import ReadonlyNote from '../templates/ReadonlyNote.svelte'
  import { fontProblemText } from '../templates/fontProblems'
  import { elementById, PROPS } from '@core/export/elements'
  import { FRONT_MATTER_OPTIONS } from '@core/export/selection'
  import DocumentField from './DocumentField.svelte'
  import Diagnostics from './Diagnostics.svelte'
  import { MAIN, exporting, TEMPLATES } from './export.svelte'
  import { EXPORT_ICON } from './groupIcons'
  import { pageFields } from './pageFields'

  const info = $derived(exporting.info)
  const profile = $derived(exporting.profile)
  const template = $derived(info?.templates.find((t) => t.id === profile?.template))
  const lang = $derived(i18n.locale)
  const warnings = $derived(info?.warnings)
  const result = $derived(exporting.result)

  const anyOpen = $derived(exporting.openCount > 0)
  const selection = $derived(exporting.selection)
  /** The front matter a selection leaves out: its options are not offered while it does. */
  const leftOut = $derived<readonly string[]>(
    selection && !selection.titelei ? FRONT_MATTER_OPTIONS : [],
  )
  /** What the template offers, as the document's own settings. */
  const offered = $derived(
    template?.options.filter((o) => !o.hidden && !leftOut.includes(o.id)) ?? [],
  )
  /** The chosen sheets named in the panel; the rest are counted. */
  const NAMED = 4

  type OpenKind = 'comment' | 'missing' | 'check'
  /** The counts whose places are shown. */
  const shown = $state<Partial<Record<OpenKind, boolean>>>({})
</script>

{#snippet flag()}
  <span class="mark"><Icon name="warning" size={16} /></span>
{/snippet}

<!-- A count of what is open, which leads to its places: there may be dozens, so they show when asked for. -->
{#snippet counted(kind: OpenKind, label: string)}
  {@const places = (warnings?.open ?? []).filter((place) => place.kind === kind)}
  <li>
    {@render flag()}
    {#if places.length === 0}
      <span>{label}</span>
    {:else}
      <div class="counted">
        <Link expanded={shown[kind] === true} onclick={() => (shown[kind] = !shown[kind])}>
          <span class="sr-only">{i18n.t('export.warn.places', { label })}</span>
          <span class="toggle" aria-hidden="true">
            {label}
            <Icon name={shown[kind] ? 'chevron-down' : 'chevron-right'} size={14} />
          </span>
        </Link>
        {#if shown[kind]}
          <ul class="places">
            {#each places as place, index (index)}
              <li>
                <Link onclick={() => void exporting.goTo(place.sheet, place.line)}>
                  {project.sheetLabel(place.sheet)} · {i18n.t('export.line', { line: place.line })}
                </Link>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#if info && profile}
  <section class="panel" aria-label={i18n.t('export.panel')}>
    <header class="head">
      <Icon name={EXPORT_ICON} size={16} />
      <h3 class="title">{i18n.t('export.panel')}</h3>
      {#if template}
        <p class="sub">{i18n.t('export.withTemplate', { name: template.name[lang] })}</p>
      {/if}
    </header>

    {#if !info.compiler}
      <Callout tone="danger">{i18n.t('export.noCompiler')}</Callout>
    {/if}

    <!-- What the last export did comes first: it is what the writer is waiting for. -->
    {#if result}
      <div class="result" role="status" aria-live="polite">
        {#if result.ok}
          <p class="done">
            <span class="mark ok"><Icon name="circle-check" size={16} /></span>
            <span>
              {i18n.t('export.done', { path: result.path })}
              {#if result.pages !== null}· {i18n.t('export.pages', { count: result.pages })}{/if}
            </span>
          </p>
        {:else if result.reason === 'no_compiler'}
          <Callout tone="danger">{i18n.t('export.noCompiler')}</Callout>
        {:else if result.reason === 'failed'}
          <Callout tone="danger">{i18n.t('export.failed')}</Callout>
        {/if}
        {#if result.diagnostics.length > 0}
          <Diagnostics diagnostics={result.diagnostics} />
        {/if}
      </div>
    {/if}

    <!-- A selection of sheets: which, whether the front matter comes along, and the way back to all. -->
    {#if selection}
      <Section title={i18n.t('export.scope')} level={4}>
        <Form>
          <FormRow label={i18n.t('export.scope.sheets')}>
            <div class="chosen">
              <p class="count">
                {i18n.t('export.scope.count', { count: selection.sheets.length })}
              </p>
              <ul>
                {#each selection.sheets.slice(0, NAMED) as path (path)}
                  <li>{project.sheetLabel(path)}</li>
                {/each}
                {#if selection.sheets.length > NAMED}
                  <li class="quiet">
                    {i18n.t('export.scope.more', { count: selection.sheets.length - NAMED })}
                  </li>
                {/if}
              </ul>
            </div>
          </FormRow>
          <span></span>
          <div class="checks">
            <Checkbox
              checked={selection.titelei}
              disabled={exporting.busy}
              onchange={(on) => void exporting.setScope(on)}
            >
              {i18n.t('export.scope.titelei')}
            </Checkbox>
            <p class="quiet">{i18n.t('export.scope.note')}</p>
            <Button
              size="sm"
              disabled={exporting.busy}
              onclick={() => void exporting.setScope(null)}
            >
              {i18n.t('export.scope.whole')}
            </Button>
          </div>
        </Form>
      </Section>
    {/if}

    {#if template?.typst}
      <!-- A Typst template sets its page, its type and its parts itself, in its main file. -->
      <Callout>
        {i18n.t('export.typst.note')}
        <Link onclick={() => (exporting.elementId = MAIN)}>{i18n.t('templates.typst.main')}</Link>
      </Callout>
    {:else if template}
      <Section title={i18n.t('export.layout')} level={4}>
        <Form>
          {#each pageFields(profile) as field (field)}
            <FormRow label={PROPS[field]![lang]} for="export-{field}">
              <DocumentField {field} id="export-{field}" />
            </FormRow>
          {/each}
          <FormRow label={i18n.t('export.binding')} for="export-binding">
            <DocumentField field="binding" id="export-binding" />
          </FormRow>
          {#each offered as option (option.id)}
            {#if option.type !== 'bool'}
              <FormRow label={option.label[lang]} for="export-option-{option.id}">
                <DocumentField field="option:{option.id}" id="export-option-{option.id}" />
              </FormRow>
            {/if}
          {/each}
          <span></span>
          <div class="checks">
            <DocumentField field="hyphenate" id="export-hyphenate" named />
          </div>
        </Form>
      </Section>

      {#if offered.some((o) => o.type === 'bool')}
        <Section title={i18n.t('export.parts')} level={4}>
          <Form>
            <span></span>
            <div class="checks">
              {#each offered as option (option.id)}
                {#if option.type === 'bool'}
                  <DocumentField field="option:{option.id}" id="export-option-{option.id}" named />
                {/if}
              {/each}
            </div>
          </Form>
        </Section>
      {/if}
    {/if}

    <!-- The colours of the template, which the elements name (the accent of headings, links). -->
    {#if !template?.typst}
      <Section title={i18n.t('export.colours')} level={4}>
        {#if exporting.detail?.builtin}
          <ReadonlyNote />
        {/if}
        <div class="palette"><PropertiesPanel only="palette" /></div>
      </Section>
    {/if}

    <Section title={i18n.t('export.content')} level={4}>
      <Form>
        <FormRow label={i18n.t('export.citationStyle')} for="export-style">
          <DocumentField field="citationStyle" id="export-style" />
        </FormRow>
        <FormRow label={i18n.t('export.marks')} for="export-marks">
          <Select
            id="export-marks"
            bind:value={profile.marks}
            options={[
              { value: 'hide', label: i18n.t('export.marks.hide') },
              { value: 'show', label: i18n.t('export.marks.show') },
            ]}
            disabled={exporting.busy}
          />
        </FormRow>
        <FormRow label={i18n.t('export.comments')} for="export-comments">
          <Select
            id="export-comments"
            bind:value={profile.comments}
            options={[
              { value: 'remove', label: i18n.t('export.comments.remove') },
              { value: 'footnote', label: i18n.t('export.comments.footnote') },
            ]}
            disabled={exporting.busy}
          />
        </FormRow>
      </Form>
    </Section>

    {#if warnings}
      <Section title={i18n.t('export.warnings')} level={4}>
        {#if !anyOpen}
          <p class="quiet">{i18n.t('export.none')}</p>
        {:else}
          <ul class="open">
            {#if warnings.comments > 0}
              {@render counted(
                'comment',
                i18n.t('export.warn.comments', { count: warnings.comments }),
              )}
            {/if}
            {#if warnings.missingCitations > 0}
              {@render counted(
                'missing',
                i18n.t('export.warn.missing', { count: warnings.missingCitations }),
              )}
            {/if}
            {#if warnings.checks > 0}
              {@render counted('check', i18n.t('export.warn.checks', { count: warnings.checks }))}
            {/if}
            {#if exporting.missingTemplate !== null}
              <li>
                {@render flag()}
                <Link onclick={() => (exporting.elementId = TEMPLATES)}>
                  {i18n.t('export.warn.missingTemplate', {
                    id: exporting.missingTemplate,
                    name: exporting.detail?.name ?? '',
                  })}
                </Link>
              </li>
            {/if}
            {#if exporting.noAuthors}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goToTitelei()}>
                  {i18n.t('export.warn.noAuthors')}
                  · {i18n.t('titelei.title')}
                </Link>
              </li>
            {/if}
            {#if warnings.oneListByNumber}
              <li>
                {@render flag()}
                <span>{i18n.t('export.warn.oneListByNumber')}</span>
              </li>
            {/if}
            {#each warnings.unknownCitations as citation, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goTo(citation.sheet, citation.line)}>
                  {i18n.t('export.warn.unknown', { key: citation.key })}
                  · {project.sheetLabel(citation.sheet)}
                </Link>
              </li>
            {/each}
            {#each warnings.emptyPassages as passage, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goTo(passage.sheet, passage.line)}>
                  {i18n.t('export.warn.emptyPassage', { key: passage.key })}
                  · {project.sheetLabel(passage.sheet)}
                </Link>
              </li>
            {/each}
            {#each warnings.emptyImages as image, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goTo(image.sheet, image.line)}>
                  {i18n.t('export.warn.emptyImage')}
                  · {project.sheetLabel(image.sheet)}
                </Link>
              </li>
            {/each}
            {#each warnings.openComments as comment, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goTo(comment.sheet, comment.line)}>
                  {i18n.t('export.warn.openComment')}
                  · {project.sheetLabel(comment.sheet)}
                </Link>
              </li>
            {/each}
            {#each exporting.fontIssues as problem, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => (exporting.elementId = problem.element)}>
                  {i18n.t('export.warn.font', {
                    element: elementById(problem.element)?.[lang] ?? problem.element,
                    problem: fontProblemText(problem),
                  })}
                </Link>
              </li>
            {/each}
            {#each warnings.references as reference, index (index)}
              <li>
                {@render flag()}
                <Link onclick={() => void exporting.goTo(reference.sheet, reference.line)}>
                  {i18n.t('export.warn.reference', { label: reference.label })}
                  · {project.sheetLabel(reference.sheet)}
                </Link>
              </li>
            {/each}
          </ul>
        {/if}
      </Section>
    {/if}
  </section>
{/if}

<style>
  /* The margin at the right is the template's panels': the place of their way back to a value. */
  .panel {
    min-width: 0;
    padding-right: var(--sp-24);
  }
  /* The name of the panel and the template it is for stay in sight while the rest scrolls under
     them, a hairline below: the head of every panel of the dialog. */
  .head {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    margin-right: calc(-1 * var(--sp-24));
    padding: 0 var(--sp-24) var(--sp-12) 0;
    background: var(--color-window);
    color: var(--color-label-secondary);
  }
  .head::after {
    content: '';
    position: absolute;
    right: var(--sp-24);
    bottom: 0;
    left: 0;
    border-bottom: 1px solid var(--color-separator);
  }
  .head + :global(*) {
    margin-top: var(--sp-16);
  }
  .title {
    flex: none;
    margin: 0;
    color: var(--color-label);
    font: var(--type-title);
  }
  .sub {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-body);
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mark {
    display: inline-flex;
    flex: none;
    color: var(--color-warning);
  }
  .mark.ok {
    color: var(--color-success);
  }
  .panel > :global(.callout) {
    margin-bottom: var(--sp-16);
  }
  /* A section the footer leads to comes to rest under the head, not behind it. */
  .panel :global(.section) {
    scroll-margin-top: calc(var(--sp-32) + var(--sp-8));
  }
  /* The first section follows the head or what is said under it: no space above it. */
  .head + :global(.section),
  .result + :global(.section),
  .panel > :global(.callout) + :global(.section) {
    padding-top: 0;
  }
  /* The colours bring a section of their own: its space below is the outer section's. */
  .palette :global(.section:last-child) {
    padding-bottom: 0;
  }
  /* The names and the fields stand where the template's properties have theirs, on every panel. */
  .panel :global(.form) {
    grid-template-columns: calc(var(--form-label-width) + var(--sp-32) + var(--sp-8)) minmax(
        0,
        1fr
      );
  }
  .chosen {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
    padding-top: calc((var(--control-md) - 18px) / 2);
  }
  .count {
    margin: 0;
    color: var(--color-label);
    font: var(--type-body);
  }
  .chosen ul {
    gap: var(--sp-4);
    color: var(--color-label-secondary);
  }
  .chosen li {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .checks {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-8);
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-label);
    font: var(--type-body);
  }
  .open li {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-8);
  }
  .open .mark {
    padding-top: 1px;
  }
  .quiet {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .result {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    padding-bottom: var(--sp-16);
    border-bottom: 1px solid var(--color-separator);
    margin-bottom: var(--sp-16);
  }
  .done {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-8);
    margin: 0;
    color: var(--color-label);
    font: var(--type-body);
    overflow-wrap: anywhere;
  }
  .done .mark {
    padding-top: 1px;
  }
  .counted {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    min-width: 0;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  .places {
    gap: var(--sp-4);
  }
</style>
