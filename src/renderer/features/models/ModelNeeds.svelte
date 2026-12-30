<script lang="ts">
  import type { ModelsStatus } from '@shared/models'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatBytes } from '../../lib/format'
  import Icon from '../../ui/Icon.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { zotero } from '../zotero/zotero.svelte'
  import { models } from './models.svelte'
  import ProgramGuide from './ProgramGuide.svelte'
  import ZoteroLine from './ZoteroLine.svelte'

  /** What the chosen models need, beside what this computer has. */
  interface Props {
    status: ModelsStatus
    answers: boolean
    /** Told whether the disk has room for them. */
    onroom: (roomy: boolean) => void
  }
  let { status, answers, onroom }: Props = $props()

  const GIB = 1024 ** 3
  const memory = $derived(answers ? 16 : 8)
  const has = $derived(Math.round(status.computer.memory / GIB))
  /** A system keeps some of the memory for itself, and says a little less than was built in. */
  const enough = $derived(status.computer.memory >= memory * GIB * 0.9)
  /**
   * The room for the models, for what one is made from while it is made ready, and for what is read
   * from the PDFs.
   */
  const space = $derived(
    400_000_000 +
      (answers
        ? status.passages.kept + status.questions.of
        : status.passages.of + status.passages.kept),
  )
  const free = $derived(status.computer.free)
  $effect(() => onroom(free === null || free >= space))
  const size = (bytes: number): string => formatBytes(bytes, i18n.locale)
  const library = $derived(zotero.status?.state)
  const open = $derived(library === 'connected' || library === 'reading')
  let guide = $state(false)
</script>

{#snippet own(good: boolean, text: string)}
  <span class="own" class:good><Icon name={good ? 'check' : 'warning'} size={16} />{text}</span>
{/snippet}

<table>
  <thead>
    <tr>
      <th scope="col">{i18n.t('pdfs.needs')}</th>
      <td></td>
      <th scope="col">{i18n.t('pdfs.needs.here')}</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <th scope="row">{i18n.t('pdfs.needs.memory')}</th>
      <td>{memory} GB</td>
      <td
        >{@render own(
          enough,
          i18n.t(enough ? 'pdfs.size' : 'pdfs.needs.memory.low', { size: `${has} GB` }),
        )}</td
      >
    </tr>
    <tr>
      <th scope="row">{i18n.t('pdfs.needs.space')}</th>
      <td>{i18n.t('pdfs.needs.about', { size: size(space) })}</td>
      <td>
        {#if free === null}
          {i18n.t('pdfs.needs.unknown')}
        {:else}
          {@render own(
            free >= space,
            free >= space
              ? size(free)
              : i18n.t('pdfs.needs.space.low', { size: size(free), lacks: size(space - free) }),
          )}
        {/if}
      </td>
    </tr>
    <tr>
      <th scope="row">{i18n.t('pdfs.needs.graphics')}</th>
      <td>{i18n.t(answers ? 'pdfs.needs.graphics.answers' : 'pdfs.needs.graphics.passages')}</td>
      <td>
        {#if models.graphics !== null}
          {@render own(
            models.graphics,
            i18n.t(models.graphics ? 'pdfs.needs.graphics.there' : 'pdfs.needs.graphics.none'),
          )}
        {/if}
      </td>
    </tr>
    <tr>
      <th scope="row">Zotero</th>
      <td>{i18n.t('pdfs.needs.zotero')}</td>
      <td>
        {#if library === 'off'}
          <span class="own">
            <Icon name="warning" size={16} /><span
              >{i18n.t('pdfs.zotero.off')}
              <Link onclick={() => void zotero.setOn(true)}>{i18n.t('pdfs.zotero.connect')}</Link
              ></span
            >
          </span>
        {:else if library}
          {@render own(open, i18n.t(open ? 'pdfs.zotero.open' : 'pdfs.zotero.notYet'))}
        {/if}
      </td>
    </tr>
    {#if answers}
      <tr>
        <th scope="row">llama.cpp</th>
        <td>{i18n.t('pdfs.needs.program')}</td>
        <td>
          {#if status.program}
            {@render own(true, i18n.t('pdfs.program.found'))}
          {:else}
            <span class="own">
              <Icon name="warning" size={16} /><span
                >{i18n.t('pdfs.program.missing')}
                <Link expanded={guide} onclick={() => (guide = !guide)}
                  >{i18n.t('pdfs.program.how')}</Link
                ></span
              >
            </span>
          {/if}
        </td>
      </tr>
    {/if}
  </tbody>
</table>
{#if library !== 'off'}<ZoteroLine />{/if}
{#if answers && !status.program && guide}<ProgramGuide system={status.computer.system} />{/if}

<style>
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: var(--sp-4) var(--sp-12) var(--sp-4) 0;
    border-top: 1px solid var(--color-separator);
    font: var(--type-body);
    text-align: left;
    vertical-align: top;
  }
  thead :is(th, td) {
    border: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  tbody th {
    width: 150px;
  }
  td:last-child,
  thead th:last-child {
    width: 240px;
    padding-right: 0;
  }
  .own {
    display: flex;
    gap: var(--sp-4);
  }
  .own :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--color-warning);
  }
  .own.good :global(svg) {
    color: var(--color-success);
  }
</style>
