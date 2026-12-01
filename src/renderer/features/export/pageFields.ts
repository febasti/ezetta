import { PAPERS } from '@core/export/paper'
import type { Profile } from './export.svelte'

/**
 * The settings of the document's page that show for now, in their order: the paper, then how a named
 * one lies or how large one of its own is, then whether pages face each other. They are fields of
 * `DocumentField.svelte`, named as the template's properties they stand for (`PROPS`).
 */
export function pageFields(profile: Pick<Profile, 'paper'> | null): string[] {
  const paper = profile?.paper
  return [
    'paper',
    ...(paper === 'custom'
      ? ['page_width', 'page_height']
      : paper !== undefined && paper in PAPERS
        ? ['orientation']
        : []),
    'facing',
  ]
}
