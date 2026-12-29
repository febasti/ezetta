<script lang="ts">
  import { collectionRows } from '@core/zotero/collections'
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import type { MenuItem } from '../../lib/menu.svelte'
  import Switcher from '../sidebar/Switcher.svelte'
  import { finds } from '../zotero/finds.svelte'
  import { library } from './library.svelte'

  /** The collection of the Bibliothek. A search looks through all of them, and says so. */
  interface Props {
    searching: boolean
  }
  let { searching }: Props = $props()

  const all = $derived(searching || library.chosen === null)
  const name = $derived(searching ? i18n.t('finds.allCollections') : library.chosenName)

  /** All, then each with works the filter lets through, at its depth. */
  const items = (): MenuItem[] => [
    {
      label: i18n.t('finds.allCollections'),
      icon: 'books',
      detail: formatNumber(library.total, i18n.locale),
      checked: library.chosen === null,
      onselect: () => void finds.setCollection(library.group, null),
    },
    { separator: true },
    ...collectionRows(library.tree).flatMap(({ collection, depth }): MenuItem[] =>
      library.countOf(collection) > 0 || collection.key === library.chosenKey
        ? [
            {
              label: collection.name,
              icon: 'folder',
              depth,
              detail: formatNumber(library.countOf(collection), i18n.locale),
              checked: collection.key === library.chosenKey,
              onselect: () => void finds.setCollection(library.group, collection.key),
            },
          ]
        : [],
    ),
  ]
</script>

<Switcher
  icon={all ? 'books' : 'folder'}
  {name}
  label={i18n.t('finds.collection', { name })}
  disabled={searching}
  {items}
/>
