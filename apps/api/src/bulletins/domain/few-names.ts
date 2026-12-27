const MAX_NAMED = 4;

/** Some names to read at a glance, and how many more there are. */
export interface FewNames {
  readonly names: readonly string[];
  readonly more: number;
}

/** Up to four names; of more, the first three, so what is left is never only one. A name that two of them share is said once. */
export function fewNames(all: Iterable<string>): FewNames {
  const names = [...new Set(all)];
  const shown = names.length > MAX_NAMED ? MAX_NAMED - 1 : names.length;
  return { names: names.slice(0, shown), more: names.length - shown };
}
