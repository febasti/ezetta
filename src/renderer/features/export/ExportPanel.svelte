<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { project } from '../sidebar/project.svelte'
  import { fontProblemText } from '../templates/fontProblems'
  import { elementById, PROPS } from '@core/export/elements'
  import { FRONT_MATTER_OPTIONS } from '@core/export/selection'
  import DocumentField from './DocumentField.svelte'
  import Diagnostics from './Diagnostics.svelte'
  import { FOLDER, MAIN, exporting, TEMPLATES } from './export.svelte'
  import { inspector } from './inspector.svelte'
  import { pageFields } from './pageFields'

  /**
   * The document's half of the dialog: its template, everything its export needs in one column, what
   * is still open in the text, and the export itself with what it did. The last two stay in sight
   * while the settings scroll.
   */
  const info = $derived(exporting.info)
  const profile = $derived(exporting.profile)
  const template = $derived(info?.templates.find((t) => t.id === profile?.template))
  const lang = $derived(i18n.locale)
  const warnings = $derived(info?.warnings)
  /** What the last export did, while no other one is running. */
  const result = $derived(exporting.busy ? null : exporting.result)
  const failed = $derived(
    result !== null && !result.ok && result.reason !== 'cancelled' ? result : null,
  )

  const selection = $derived(exporting.selection)
  /** The front matter a selection leaves out: its options are not offered while it does. */
  const leftOut = $derived<readonly string[]>(
    selection && !selection.titelei ? FRONT_MATTER_OPTIONS : [],
  )
  /** What the template offers, as the document's own settings. */
  const offered = $derived(
    template?.options.filter((o) => !o.hidden && !leftOut.includes(o.id)) ?? [],
  )
  /** The parts a document may have, and how it is set: the short names two in a line, the long ones last. */
  const LONG_NAME = 24
  const parts = $derived.by(() => {
    const all = [
      ...offered
        .filter((o) => o.type === 'bool')
        .map((o) => ({
          field: `option:${o.id}`,
          id: `export-option-${o.id}`,
          name: o.label[lang],
        })),
      { field: 'hyphenate', id: 'export-hyphenate', name: i18n.t('export.hyphenate') },
    ].map((part) => ({ ...part, long: part.name.length > LONG_NAME }))
    return [...all.filter((part) => !part.long), ...all.filter((part) => part.long)]
  })
  /** The chosen sheets named in the panel; the rest are counted. */
  const NAMED = 4

  type OpenKind = 'comment' | 'missing' | 'check'
  /** The kinds of places in the text that are still open: what is missing first, the notes last. */
  const OPEN_KINDS: readonly { kind: OpenKind; icon: IconName; count: () => number }[] = [
    { kind: 'missing', icon: 'book', count: () => warnings?.missingCitations ?? 0 },
    { kind: 'check', icon: 'flag', count: () => warnings?.checks ?? 0 },
    { kind: 'comment', icon: 'comment', count: () => warnings?.comments ?? 0 },
  ]
  /** So many places of a kind are listed at once; more stand behind their count. */
  const LISTED = 3
  /** The counts whose places are shown. */
  const shown = $state<Partial<Record<OpenKind, boolean>>>({})

  /** The place of something in the text, as the words that lead to it. */
  const placeOf = (sheet: string, line: number): string =>
    `${project.sheetLabel(sheet)}, ${i18n.t('export.line', { line })}`
</script>

{#snippet place(sheet: string, line: number)}
  <span class="place">
    <Link onclick={() => void exporting.goTo(sheet, line)}>{placeOf(sheet, line)}</Link>
  </span>
{/snippet}

<!-- The places of one kind: a few each with its place, many behind their count. -->
{#snippet openPlaces(kind: OpenKind, icon: IconName, count: number)}
  {@const places = (warnings?.open ?? []).filter((p) => p.kind === kind)}
  {@const label = i18n.t(`export.warn.${kind}s`, { count })}
  {#if places.length === 0 || places.length > LISTED}
    <li>
      <span class="mark"><Icon name={icon} size={16} /></span>
      {#if places.length === 0}
        <span class="what">{label}</span>
      {:else}
        <Link expanded={shown[kind] === true} onclick={() => (shown[kind] = !shown[kind])}>
          <span class="sr-only">{i18n.t('export.warn.places', { label })}</span>
          <span class="toggle" aria-hidden="true">
            {label}
            <Icon name={shown[kind] ? 'chevron-down' : 'chevron-right'} size={14} />
          </span>
        </Link>
      {/if}
    </li>
  {/if}
  {#if places.length <= LISTED || shown[kind]}
    {#each places as p, index (index)}
      <li>
        <span class="mark"><Icon name={icon} size={16} /></span>
        <span class="what">{i18n.t(`export.warn.${kind}`)}</span>
        {@render place(p.sheet, p.line)}
      </li>
    {/each}
  {/if}
{/snippet}

<!-- Something else that is open: what it is, in words, and the way to it. -->
{#snippet notice(text: string, way: () => void, label: string)}
  <li class="notice">
    <span class="mark"><Icon name="warning" size={16} /></span>
    <span class="what">{text} <Link onclick={way}>{label}</Link></span>
  </li>
{/snippet}

{#if info && profile}
  <section class="panel" aria-label={i18n.t('export.panel')}>
    {#if template}
      <div class="template">
        <span class="taster">
          {#if exporting.thumbnails[template.id]}
            <img src={exporting.thumbnails[template.id]} alt="" draggable="false" />
          {/if}
        </span>
        <div class="about">
          <h3>{template.name[lang]}</h3>
          <p title={template.description[lang]}>{template.description[lang]}</p>
          <Button
            size="sm"
            pressed={exporting.choosingTemplate}
            onclick={() => (exporting.choosingTemplate = !exporting.choosingTemplate)}
          >
            {i18n.t('templates.other')}
          </Button>
        </div>
      </div>
    {/if}

    <div class="settings" use:scrollbar>
      <!-- A selection of sheets: which, whether the front matter comes along, and the way back to all. -->
      {#if selection}
        <Section title={i18n.t('export.scope')} level={4}>
          <div class="chosen">
            <p class="count">{i18n.t('export.scope.count', { count: selection.sheets.length })}</p>
            <ul>
              {#each selection.sheets.slice(0, NAMED) as path (path)}
                <li>{project.sheetLabel(path)}</li>
              {/each}
              {#if selection.sheets.length > NAMED}
                <li>
                  {i18n.t('export.scope.more', { count: selection.sheets.length - NAMED })}
                </li>
              {/if}
            </ul>
          </div>
          <Checkbox
            checked={selection.titelei}
            disabled={exporting.busy}
            onchange={(on) => void exporting.setScope(on)}
          >
            {i18n.t('export.scope.titelei')}
          </Checkbox>
          <p class="quiet">{i18n.t('export.scope.note')}</p>
          <div>
            <Button
              size="sm"
              disabled={exporting.busy}
              onclick={() => void exporting.setScope(null)}
            >
              {i18n.t('export.scope.whole')}
            </Button>
          </div>
        </Section>
      {/if}

      <Section>
        <Form>
          <FormRow label={i18n.t('export.citationStyle')} for="export-style">
            <DocumentField field="citationStyle" id="export-style" />
          </FormRow>
          {#if template && !template.typst}
            {#each offered as option (option.id)}
              {#if option.type !== 'bool' && option.type !== 'number'}
                <FormRow label={option.label[lang]} for="export-option-{option.id}">
                  <DocumentField field="option:{option.id}" id="export-option-{option.id}" />
                </FormRow>
              {/if}
            {/each}
            {#each pageFields(profile) as field (field)}
              <FormRow label={PROPS[field]![lang]} for="export-{field}">
                <DocumentField {field} id="export-{field}" />
              </FormRow>
            {/each}
            <FormRow label="">
              <!-- The numbers stand side by side, each under its name. -->
              <div class="numbers">
                {#each offered as option (option.id)}
                  {#if option.type === 'number'}
                    <div class="number">
                      <label for="export-option-{option.id}">{option.label[lang]}</label>
                      <DocumentField field="option:{option.id}" id="export-option-{option.id}" />
                    </div>
                  {/if}
                {/each}
                <div class="number">
                  <label for="export-binding">{i18n.t('export.binding')}</label>
                  <DocumentField field="binding" id="export-binding" />
                </div>
              </div>
            </FormRow>
          {/if}
        </Form>
        {#if template?.typst}
          <!-- A Typst template sets its page, its type and its parts itself, in its main file. -->
          <Callout>
            {i18n.t('export.typst.note')}
            <Link onclick={() => (exporting.elementId = MAIN)}>
              {i18n.t('templates.typst.main')}
            </Link>
          </Callout>
        {/if}
      </Section>

      {#if template && !template.typst}
        <Section title={i18n.t('export.parts')} level={4}>
          <div class="parts">
            {#each parts as part (part.id)}
              <span class:long={part.long}>
                <DocumentField field={part.field} id={part.id} named />
              </span>
            {/each}
          </div>
        </Section>
      {/if}

      <Section>
        <Form>
          <FormRow label={i18n.t('export.marks')}>
            <Segmented
              stretch
              label={i18n.t('export.marks')}
              value={profile.marks}
              options={[
                { value: 'hide', label: i18n.t('export.marks.hide') },
                { value: 'show', label: i18n.t('export.marks.show') },
              ]}
              disabled={exporting.busy}
              onchange={(marks) => (profile.marks = marks)}
            />
          </FormRow>
          <FormRow label={i18n.t('export.comments')}>
            <Segmented
              stretch
              label={i18n.t('export.comments')}
              value={profile.comments}
              options={[
                { value: 'remove', label: i18n.t('export.comments.remove') },
                { value: 'footnote', label: i18n.t('export.comments.footnote') },
              ]}
              disabled={exporting.busy}
              onchange={(comments) => (profile.comments = comments)}
            />
          </FormRow>
        </Form>
      </Section>
    </div>

    <div class="end">
      {#if !info.compiler || failed?.reason === 'no_compiler'}
        <Callout tone="danger">{i18n.t('export.noCompiler')}</Callout>
      {/if}
      {#if failed?.reason === 'failed'}
        <!-- Why an export failed takes the place of what is open: it is what must be dealt with. -->
        <div class="open" role="status" aria-live="polite" data-outcome="failed">
          <h4>
            <span class="mark failed"><Icon name="warning" size={16} /></span>
            {i18n.t('export.failed')}
          </h4>
          {#if failed.diagnostics.length > 0}
            <div class="list" use:scrollbar><Diagnostics diagnostics={failed.diagnostics} /></div>
          {/if}
        </div>
      {:else if warnings}
        <section class="open" aria-label={i18n.t('export.warnings')}>
          {#if exporting.openCount === 0}
            <p class="nothing">
              <span class="mark ok"><Icon name="circle-check" size={16} /></span>
              {i18n.t('export.none')}
            </p>
          {:else}
            <h4>{i18n.t('export.warnings')} <span class="total">{exporting.openCount}</span></h4>
            <div class="list" use:scrollbar>
              <ul>
                {#if exporting.missingTemplate !== null}
                  {@render notice(
                    i18n.t('export.warn.missingTemplate', {
                      id: exporting.missingTemplate,
                      name: exporting.detail?.name ?? '',
                    }),
                    () => (exporting.elementId = TEMPLATES),
                    i18n.t('templates.choose.short'),
                  )}
                {/if}
                {#each warnings.openComments as comment, index (index)}
                  {@render notice(
                    i18n.t('export.warn.openComment'),
                    () => void exporting.goTo(comment.sheet, comment.line),
                    placeOf(comment.sheet, comment.line),
                  )}
                {/each}
                {#each warnings.references as reference, index (index)}
                  {@render notice(
                    i18n.t('export.warn.reference', { label: reference.label }),
                    () => void exporting.goTo(reference.sheet, reference.line),
                    placeOf(reference.sheet, reference.line),
                  )}
                {/each}
                {#each warnings.unknownCitations as citation, index (index)}
                  {@render notice(
                    i18n.t('export.warn.unknown', { key: citation.key }),
                    () => void exporting.goTo(citation.sheet, citation.line),
                    placeOf(citation.sheet, citation.line),
                  )}
                {/each}
                {#each warnings.emptyPassages as passage, index (index)}
                  {@render notice(
                    i18n.t('export.warn.emptyPassage', { key: passage.key }),
                    () => void exporting.goTo(passage.sheet, passage.line),
                    placeOf(passage.sheet, passage.line),
                  )}
                {/each}
                {#each warnings.emptyImages as image, index (index)}
                  {@render notice(
                    i18n.t('export.warn.emptyImage'),
                    () => void exporting.goTo(image.sheet, image.line),
                    placeOf(image.sheet, image.line),
                  )}
                {/each}
                {#if exporting.noAuthors}
                  {@render notice(
                    i18n.t('export.warn.noAuthors'),
                    () => void exporting.goToTitelei(),
                    i18n.t('titelei.title'),
                  )}
                {/if}
                {#each OPEN_KINDS as { kind, icon, count } (kind)}
                  {#if count() > 0}{@render openPlaces(kind, icon, count())}{/if}
                {/each}
                {#if warnings.oneListByNumber}
                  <li class="notice">
                    <span class="mark"><Icon name="warning" size={16} /></span>
                    <span class="what">{i18n.t('export.warn.oneListByNumber')}</span>
                  </li>
                {/if}
                {#each exporting.fontIssues as problem, index (index)}
                  {@render notice(
                    fontProblemText(problem),
                    () => inspector.choose(problem.element),
                    elementById(problem.element)?.[lang] ?? problem.element,
                  )}
                {/each}
              </ul>
            </div>
          {/if}
        </section>
      {/if}

      <!-- What the last export did stands beside the button that started it. -->
      {#if result?.ok}
        <div class="saved" role="status" aria-live="polite" data-outcome="saved">
          <span class="mark ok"><Icon name="circle-check" size={16} /></span>
          <span class="what" title={result.path}>{i18n.t('export.result.saved')}</span>
          <Button size="sm" onclick={() => void exporting.showFile('open')}>
            {i18n.t('export.result.open')}
          </Button>
          <Button size="sm" onclick={() => void exporting.showFile('reveal')}>
            {i18n.t('export.result.reveal')}
          </Button>
        </div>
      {/if}
      <div class="run">
        <Button
          variant="primary"
          size="lg"
          disabled={exporting.busy || !info.compiler}
          onclick={() => void exporting.run()}
        >
          {exporting.busy ? i18n.t('export.running') : i18n.t('export.run.pdf')}
        </Button>
      </div>
      {#if exporting.isTypst}
        <p class="also">
          <Link onclick={() => (exporting.elementId = FOLDER)}>
            {i18n.t('templates.typst.save.run')}
          </Link>
        </p>
      {/if}
    </div>
  </section>
{/if}

<style>
  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  /* The template: a taster of it, what it is, and the way to the others. */
  .template {
    display: flex;
    flex: none;
    gap: var(--sp-12);
    padding: 0 var(--sp-8) var(--sp-16);
  }
  .taster {
    flex: none;
    align-self: flex-start;
    width: 112px;
    aspect-ratio: 90 / 63;
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
  }
  .taster img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }
  .about {
    min-width: 0;
  }
  h3 {
    margin: 0;
    font: var(--type-emphasis);
  }
  .about p {
    display: -webkit-box;
    margin: 0 0 var(--sp-8);
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .settings {
    flex: 1;
    min-height: 0;
    padding: 2px var(--sp-8) 0;
    overflow-y: auto;
  }
  .settings :global(.form) {
    grid-template-columns: 104px minmax(0, 1fr);
    gap: var(--sp-8) var(--sp-12);
  }
  .numbers {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-12);
  }
  .number {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    min-width: 0;
  }
  .number label {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    white-space: nowrap;
  }
  .number :global(.short) {
    width: 100%;
  }
  .parts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-4) var(--sp-8);
  }
  .parts .long {
    grid-column: 1 / -1;
  }
  .chosen {
    font: var(--type-body);
  }
  .chosen ul {
    margin: 0;
    padding: 0;
    color: var(--color-label-secondary);
    list-style: none;
  }
  .chosen li {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    margin: 0;
  }
  .quiet {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* What is open and the export stay in sight under the settings. */
  .end {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--sp-12);
    min-height: 0;
    margin: 0 calc(-1 * var(--sp-8));
    padding: var(--sp-12) var(--sp-16) 0;
    border-top: 1px solid var(--color-separator);
  }
  h4 {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    margin: 0 0 var(--sp-4);
    font: var(--type-emphasis);
  }
  .total {
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
  }
  /* Five rows of it at most: the rest scrolls, and the settings above keep their room. */
  .open .list {
    max-height: min(132px, 18vh);
    margin: 0 calc(-1 * var(--sp-8));
    padding: 0 var(--sp-8);
    overflow-y: auto;
  }
  .open ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .open ul li {
    display: flex;
    align-items: baseline;
    gap: var(--sp-8);
    padding: 2px 0;
    font: var(--type-body);
  }
  .mark {
    display: inline-flex;
    flex: none;
    align-self: flex-start;
    color: var(--color-warning);
  }
  .mark.ok {
    color: var(--color-success);
  }
  .mark.failed {
    color: var(--color-danger);
  }
  .what {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
  }
  .notice .what {
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .place {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-4);
  }
  .nothing,
  .saved {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    margin: 0;
    font: var(--type-body);
  }
  .nothing .mark,
  .saved .mark {
    align-self: center;
  }
  .run {
    display: grid;
  }
  .also {
    margin: 0;
    font: var(--type-body);
    text-align: center;
  }
</style>
