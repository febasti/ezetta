/** Zotero's colours by the names they have in an excerpt, and what the app calls each. */
const KEYS = {
  yellow: 'yellow',
  red: 'red',
  green: 'green',
  blue: 'blue',
  purple: 'purple',
  magenta: 'pink',
  orange: 'orange',
  gray: 'default',
  hand: 'default',
} as const

export type ZoteroColor = (typeof KEYS)[keyof typeof KEYS]

/** The name of a colour in the app's texts; null for one that is none of Zotero's. */
export const colorKey = (name: string): ZoteroColor | null =>
  Object.hasOwn(KEYS, name) ? KEYS[name as keyof typeof KEYS] : null
