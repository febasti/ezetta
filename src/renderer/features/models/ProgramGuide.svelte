<script lang="ts">
  import type { ModelsStatus } from '@shared/models'
  import { i18n } from '../../i18n/i18n.svelte'
  import { call } from '../../lib/api'
  import Button from '../../ui/kit/Button.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import { models } from './models.svelte'

  /**
   * How the writer installs llama.cpp, which runs the model for the answers. It is no part of the
   * app and the app does not load it: this says what it is, and the one line that installs it.
   */
  let { system }: { system: ModelsStatus['computer']['system'] } = $props()
  const LINE = { mac: 'brew', linux: 'brew', windows: 'winget' } as const
  const line = $derived(`${LINE[system]} install llama.cpp`)
  /** Where it says more: how Homebrew is installed, or the other ways to llama.cpp. */
  const more = $derived(
    system === 'mac'
      ? { name: 'brew.sh', url: 'https://brew.sh' }
      : {
          name: i18n.t('pdfs.program.ways'),
          url: 'https://github.com/ggml-org/llama.cpp/blob/master/docs/install.md',
        },
  )
  let copied = $state(false)
  async function copy(): Promise<void> {
    copied = (await call(window.api.app.copyText({ text: line }))) !== null
  }
  let looked = $state(false)
  async function look(): Promise<void> {
    await models.refresh()
    looked = true
  }
</script>

<section aria-labelledby="program-guide">
  <p>
    <b id="program-guide">{i18n.t('pdfs.program.install')}</b>
    <span class="quiet">{i18n.t('pdfs.program.what')}</span>
  </p>
  <ol>
    <li>{i18n.t(`pdfs.program.terminal.${system}`)}</li>
    <li>
      {i18n.t('pdfs.program.paste')}
      <div class="line">
        <code>{line}</code>
        <Button onclick={() => void copy()}>
          {i18n.t(copied ? 'pdfs.program.copied' : 'pdfs.program.copy')}
        </Button>
      </div>
    </li>
    <li>{i18n.t('pdfs.program.back')}</li>
  </ol>
  <p class="quiet">
    {i18n.t(`pdfs.program.help.${system}`)}
    <Link onclick={() => void call(window.api.app.openExternal({ url: more.url }))}
      >{more.name}</Link
    >
  </p>
  <div class="tools">
    <Button onclick={() => void look()}>{i18n.t('pdfs.program.again')}</Button>
    <Button variant="plain" onclick={() => void models.pickProgram()}>
      {i18n.t('pdfs.program.pick')}
    </Button>
    <span class="quiet" role="status">{looked ? i18n.t('pdfs.program.notFound') : ''}</span>
  </div>
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    padding: var(--sp-12);
    border-radius: var(--r-md);
    background: var(--color-panel);
  }
  p {
    margin: 0;
  }
  b {
    font: var(--type-emphasis);
  }
  .quiet {
    color: var(--color-label-secondary);
  }
  ol {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    margin: 0;
    padding: 0 0 0 var(--sp-24);
  }
  .line,
  .tools {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .line {
    margin: var(--sp-4) 0;
  }
  code {
    flex: 1;
    padding: var(--sp-4) var(--sp-8);
    border-radius: var(--r-sm);
    background: var(--color-window);
    box-shadow: inset 0 0 0 1px var(--color-separator);
    font-family: var(--font-mono);
    user-select: text;
  }
</style>
