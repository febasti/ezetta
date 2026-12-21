<script lang="ts">
  import { MIN_PANDOC, PANDOC_FORMATS, PANDOC_TRAITS } from '@core/export/pandoc/program'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Callout from '../../ui/kit/Callout.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import Form from '../../ui/kit/Form.svelte'
  import FormRow from '../../ui/kit/FormRow.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import PageList from '../../ui/kit/PageList.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import Select from '../../ui/kit/Select.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import OpenPlaces from '../export/OpenPlaces.svelte'
  import { project } from '../sidebar/project.svelte'
  import PandocSample from './PandocSample.svelte'
  import { pandoc } from './pandoc.svelte'

  /**
   * The export as Word, LaTeX, Markdown, HTML or EPUB. At the left the formats, each with what it is
   * for; beside them what the file will hold (a sample that follows the choices, and a line on what
   * is written), the choices of the format, what is still open in the text, and the export with what
   * it did. Without Pandoc it is all there to be looked at, and the way to Pandoc stands where the
   * export would.
   */
  const info = $derived(pandoc.info)
  const format = $derived(pandoc.format)
  const choice = $derived(pandoc.choice)
  const traits = $derived(PANDOC_TRAITS[format])
  const selection = $derived(pandoc.selection)
  /** The chosen sheets named in the dialog; the rest are counted. */
  const NAMED = 4
  const names = $derived(
    selection === null
      ? ''
      : [
          ...selection.sheets.slice(0, NAMED).map((path) => project.sheetLabel(path)),
          ...(selection.sheets.length > NAMED
            ? [i18n.t('export.scope.more', { count: selection.sheets.length - NAMED })]
            : []),
        ].join(', '),
  )
  const result = $derived(pandoc.busy ? null : pandoc.result)
  const failed = $derived(
    result !== null && !result.ok && result.reason !== 'cancelled' ? result : null,
  )

  const formats = $derived([
    {
      pages: PANDOC_FORMATS.map((id) => ({
        id,
        label: i18n.t(`pandoc.format.${id}`),
        detail: i18n.t(`pandoc.for.${id}`),
      })),
    },
  ])

  /** In the list of looks: not a look, but the ways to one. */
  const FROM_FILE = '+file'
  const PATTERN = '+pattern'
  const looks = $derived(
    traits.look === null
      ? []
      : [
          { value: '', label: i18n.t('pandoc.look.standard') },
          ...(pandoc.look !== null ? [{ value: 'own', label: pandoc.look }] : []),
          { value: FROM_FILE, label: i18n.t(`pandoc.look.${traits.look.kind}.choose`) },
          // Pandoc prints its own file, so it must be there.
          ...(traits.look.pattern && info?.state === 'ready'
            ? [{ value: PATTERN, label: i18n.t('pandoc.look.pattern') }]
            : []),
        ],
  )
  let chosenLook = $state('')
  $effect(() => {
    void format
    chosenLook = pandoc.look === null ? '' : 'own'
  })
  async function setLook(value: string): Promise<void> {
    if (value === PATTERN) await pandoc.savePattern()
    else if (value !== 'own') await pandoc.chooseLook(value === FROM_FILE)
    chosenLook = pandoc.look === null ? '' : 'own'
  }

  type OpenKind = 'comment' | 'missing' | 'check'
  /** Marks in the text that are still open. A comment that goes along into the file is not. */
  const marks = $derived.by((): { kind: OpenKind; count: number }[] => {
    const warnings = pandoc.warnings
    if (!warnings) return []
    return [
      { kind: 'missing' as const, count: warnings.missingCitations },
      { kind: 'check' as const, count: warnings.checks },
      { kind: 'comment' as const, count: choice.comments ? 0 : warnings.comments },
    ].filter(({ count }) => count > 0)
  })
  const open = $derived(pandoc.problems.length + marks.reduce((sum, { count }) => sum + count, 0))
  const author = $derived(
    project.titelei?.authors.find((one) => one.name.trim() !== '')?.name.trim() ?? '',
  )
</script>

<!-- Pandoc may have been installed while the window was behind. -->
<svelte:window
  onfocus={() => {
    if (pandoc.open && info?.state !== 'ready') void pandoc.lookAgain()
  }}
/>

{#snippet side()}
  <PageList
    groups={formats}
    value={format}
    label={i18n.t('pandoc.format')}
    idPrefix="pandoc-format"
    panelId="pandoc-panel"
    onchange={(id) => pandoc.setFormat(id)}
  />
  {#if info?.version}
    <p class="version">{i18n.t('pandoc.by', { version: info.version })}</p>
  {/if}
{/snippet}

{#if pandoc.open && info}
  <Dialog
    title={i18n.t('pandoc.dialog')}
    closeLabel={i18n.t('export.close')}
    {side}
    sideWidth="medium"
    onclose={() => pandoc.close()}
  >
    <div id="pandoc-panel" class="panel" role="tabpanel" aria-labelledby="pandoc-format-{format}">
      <PandocSample {format} {choice} citation={pandoc.citation} {author} />

      <div class="settings" use:scrollbar>
        <p class="facts">
          {i18n.t(`pandoc.facts.${format}`, { style: pandoc.styleName })}
          {#if pandoc.look !== null}{i18n.t('pandoc.look.own')}{/if}
        </p>
        <Form>
          <!-- A selection of sheets: which, whether the Titelei comes along, and the way back to all. -->
          {#if selection}
            <FormRow label={i18n.t('export.scope')}>
              <div class="scope">
                <div class="which">
                  <p>
                    {i18n.t('export.scope.count', { count: selection.sheets.length })}:
                    <span class="named">{names}</span>
                  </p>
                  <Button
                    size="sm"
                    disabled={pandoc.busy}
                    onclick={() => void pandoc.setScope(null)}
                  >
                    {i18n.t('export.scope.whole')}
                  </Button>
                </div>
                <Checkbox
                  checked={selection.titelei}
                  disabled={pandoc.busy}
                  onchange={(on) => void pandoc.setScope(on)}
                >
                  {i18n.t('titelei.title')}
                </Checkbox>
                <p class="quiet">{i18n.t(`pandoc.scope.numbers.${traits.numbers}`)}</p>
              </div>
            </FormRow>
          {/if}
          {#if traits.look}
            <FormRow label={i18n.t('pandoc.look')} for="pandoc-look">
              <div class="look">
                <span class="control">
                  <Select
                    id="pandoc-look"
                    bind:value={chosenLook}
                    options={looks}
                    disabled={pandoc.busy}
                    onchange={(value) => void setLook(value)}
                  />
                </span>
                {#if pandoc.look !== null}
                  <Button size="sm" onclick={() => void pandoc.showFile('reveal', true)}>
                    {i18n.t('export.result.reveal')}
                  </Button>
                {/if}
              </div>
            </FormRow>
          {/if}
          <FormRow label={i18n.t('pandoc.headings')}>
            <Checkbox
              checked={choice.numberHeadings}
              disabled={pandoc.busy}
              onchange={(numberHeadings) => pandoc.choose({ numberHeadings })}
            >
              {i18n.t('pandoc.numberHeadings')}
            </Checkbox>
          </FormRow>
          <FormRow label={i18n.t('export.marks')}>
            <span class="control">
              <Segmented
                stretch
                label={i18n.t('export.marks')}
                value={choice.marks ? 'show' : 'hide'}
                options={[
                  { value: 'hide', label: i18n.t('export.marks.hide') },
                  { value: 'show', label: i18n.t('export.marks.show') },
                ]}
                disabled={pandoc.busy}
                onchange={(value) => pandoc.choose({ marks: value === 'show' })}
              />
            </span>
          </FormRow>
          <FormRow label={i18n.t('export.comments')}>
            <span class="control">
              <Segmented
                stretch
                label={i18n.t('export.comments')}
                value={choice.comments ? 'show' : 'remove'}
                options={[
                  { value: 'remove', label: i18n.t('export.comments.remove') },
                  { value: 'show', label: i18n.t(`pandoc.comments.${traits.comments}`) },
                ]}
                disabled={pandoc.busy}
                onchange={(value) => pandoc.choose({ comments: value === 'show' })}
              />
            </span>
          </FormRow>
        </Form>

        <section class="open" aria-label={i18n.t('export.warnings')}>
          {#if failed}
            <div role="status" aria-live="polite">
              <Callout tone="danger">
                {failed.reason === 'no_pandoc'
                  ? i18n.t('pandoc.missing')
                  : failed.reason === 'no_look'
                    ? i18n.t('pandoc.look.gone', { name: failed.message })
                    : i18n.t('pandoc.failed')}
              </Callout>
              {#if failed.reason === 'failed' && failed.message}
                <p class="message selectable">{failed.message}</p>
              {/if}
            </div>
          {/if}
          {#if open === 0}
            <p class="nothing">
              <span class="ok"><Icon name="circle-check" size={16} /></span>
              {i18n.t('export.none')}
            </p>
          {:else}
            <h4>{i18n.t('export.warnings')} <span class="total">{open}</span></h4>
            <ul>
              {#each pandoc.problems as problem, index (index)}
                <li>
                  <span class="mark"><Icon name="warning" size={16} /></span>
                  <span class="what">
                    {i18n.t(`pandoc.problem.${problem.kind}`, { detail: problem.detail })}
                  </span>
                  <Link onclick={() => void pandoc.goTo(problem.sheet, problem.line)}>
                    {project.sheetLabel(problem.sheet)}, {i18n.t('export.line', {
                      line: problem.line,
                    })}
                  </Link>
                </li>
              {/each}
              {#each marks as { kind, count } (kind)}
                <OpenPlaces
                  {kind}
                  {count}
                  places={pandoc.warnings?.open.filter((place) => place.kind === kind) ?? []}
                  go={(sheet, line) => void pandoc.goTo(sheet, line)}
                />
              {/each}
            </ul>
          {/if}
        </section>
      </div>

      <div class="foot">
        {#if info.state !== 'ready'}
          <span class="said">
            {info.state === 'missing'
              ? i18n.t('pandoc.needed')
              : i18n.t('pandoc.old', {
                  version: info.version ?? '',
                  needed: MIN_PANDOC.join('.'),
                })}
          </span>
          <Button variant="primary" onclick={() => void pandoc.openInstallPage()}>
            {info.state === 'missing'
              ? i18n.t('pandoc.install.run')
              : i18n.t('pandoc.install.newer')}
          </Button>
        {:else}
          <!-- What the last export did stands beside the button that started it. -->
          <span class="said" role="status" aria-live="polite">
            {#if result?.ok}
              <span class="ok"><Icon name="circle-check" size={16} /></span>
              <span title={result.path}>{i18n.t('pandoc.saved')}</span>
              <Button size="sm" onclick={() => void pandoc.showFile('open')}>
                {i18n.t('export.result.open')}
              </Button>
              <Button size="sm" onclick={() => void pandoc.showFile('reveal')}>
                {i18n.t('export.result.reveal')}
              </Button>
            {/if}
          </span>
          <Button variant="primary" disabled={pandoc.busy} onclick={() => void pandoc.run()}>
            {pandoc.busy ? i18n.t('export.running') : i18n.t(`pandoc.run.${format}`)}
          </Button>
        {/if}
      </div>
    </div>
  </Dialog>
{/if}

<style>
  .version {
    margin: auto var(--sp-8) 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .settings {
    flex: 1;
    min-height: 0;
    padding: var(--sp-12) var(--sp-24) var(--sp-16);
    overflow-y: auto;
  }
  .facts {
    margin: 0 0 var(--sp-16);
    color: var(--color-label-secondary);
    font: var(--type-body);
    text-wrap: pretty;
  }
  .scope {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-4) 0;
    font: var(--type-body);
  }
  .which {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-16);
  }
  .scope p {
    margin: 0;
  }
  .named,
  .quiet {
    color: var(--color-label-secondary);
  }
  /* The controls end on one line. */
  .control {
    display: grid;
    width: 240px;
  }
  .look {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .open {
    margin-top: var(--sp-16);
    padding-top: var(--sp-12);
    border-top: 1px solid var(--color-separator);
  }
  h4 {
    margin: 0 0 var(--sp-4);
    font: var(--type-emphasis);
  }
  .total {
    margin-left: var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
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
  .what {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .nothing,
  .said {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    margin: 0;
    font: var(--type-body);
  }
  .ok {
    display: inline-flex;
    color: var(--color-success);
  }
  .message {
    margin: var(--sp-8) 0 var(--sp-12);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-16);
    padding: var(--sp-12) var(--sp-24);
    border-top: 1px solid var(--color-separator);
  }
</style>
