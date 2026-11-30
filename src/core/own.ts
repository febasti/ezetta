/**
 * Tables whose keys are names from outside the app: the path of a group the writer named, an icon
 * id from a project file, a command in a bibliography. A plain object answers a name like
 * `constructor` or `toString` with what every object inherits, and writing to `__proto__` changes
 * the object instead of adding a key. These read and write a table's own keys only.
 */

/** The value the table has for `key` itself, or undefined. */
export const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined

/** Sets `key` in the table as a key of its own, whatever the key is called. */
export function put<T>(table: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(table, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  })
}
