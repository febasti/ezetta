/** The choices drawn as small pictures, with the values each picture is for. */
export const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  orientation: ['portrait', 'landscape'],
  facing: ['facing', 'single'],
  columns: ['1', '2', '3'],
  break_before: ['none', 'page', 'odd'],
  caption_position: ['below', 'above'],
  box_border: ['none', 'around', 'ends'],
  source_position: ['after', 'line'],
  translation_position: ['below', 'side'],
  border_style: ['rows', 'booktabs', 'grid', 'none'],
  placement: ['bottom', 'margin'],
  number_style: ['inline', 'hanging'],
  divider_mark: ['asterisks', 'asterism', 'line', 'custom', 'space'],
  zone: ['top', 'middle', 'bottom'],
}
