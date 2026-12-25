/**
 * The order `sort` has when it is given nothing: by the codes of the characters, the same on every machine and in every
 * language. `localeCompare` is not that, and several of these orders decide which entry is taken or what is shown first.
 */
export function byCode(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
