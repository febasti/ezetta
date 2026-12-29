<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import type { MenuItem } from '../../lib/menu.svelte'
  import type { Scope } from '../../lib/ui.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import { scopeName } from './scope'
  import Switcher from './Switcher.svelte'

  /**
   * What a list of the right sidebar looks at: the open sheet, the selected group or the project,
   * each by its name, with how much it holds in the menu.
   */
  interface Props {
    scope: Scope
    counts: Readonly<Record<Scope, number>>
    onchange: (scope: Scope) => void
  }
  let { scope, counts, onchange }: Props = $props()

  const ICONS: Readonly<Record<Scope, IconName>> = {
    sheet: 'file',
    group: 'folder',
    project: 'books',
  }
  const kindOf = (one: Scope): string => i18n.t(`literature.scope.${one}`)
  const items = (): MenuItem[] =>
    (['sheet', 'group', 'project'] as const).map((one) => ({
      label: kindOf(one),
      name: scopeName(one),
      icon: ICONS[one],
      detail: formatNumber(counts[one], i18n.locale),
      checked: scope === one,
      onselect: () => onchange(one),
    }))
</script>

<Switcher
  icon={ICONS[scope]}
  kind={kindOf(scope)}
  name={scopeName(scope)}
  label={i18n.t('literature.scopeLabel', { kind: kindOf(scope), name: scopeName(scope) })}
  {items}
/>
