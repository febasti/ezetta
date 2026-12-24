import { isExcerpt, isMaterial, isTitelei } from '@core/project/paths'
import { i18n } from '../../i18n/i18n.svelte'

/** Where a sheet stands, in words: its group by its path, the Titelei, or the material. */
export function placeOf(sheet: string): string {
  if (isTitelei(sheet)) return i18n.t('titelei.title')
  if (isExcerpt(sheet)) return i18n.t('excerpt.title')
  const groups = sheet.split('/').slice(isMaterial(sheet) ? 1 : 0, -1)
  return [...(isMaterial(sheet) ? [i18n.t('sidebar.material')] : []), ...groups].join(' / ')
}
