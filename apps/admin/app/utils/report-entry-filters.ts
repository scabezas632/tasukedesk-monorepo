import type { ProductAlias } from '@tasuke/sdk';

export interface EntryChoice {
  readonly value: string;
  readonly label: string;
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * ADR-0116 §15: the groups a report of the product can be filtered by, derived from the aliases that point at the product (a group with none of them has no ticket of
 * it to show), in the order the aliases came (groups oldest first), each once. `''` is every ticket.
 */
export function groupChoices(aliases: readonly ProductAlias[], t: Translate): EntryChoice[] {
  const seen = new Map<string, string>();
  for (const alias of aliases) if (!seen.has(alias.groupId)) seen.set(alias.groupId, alias.groupName);
  return [{ value: '', label: t('analytics.entryFilters.allGroups') }, ...[...seen].map(([value, label]) => ({ value, label }))];
}

/** How an alias is named where it is chosen: its label and its group, and a mark when the group's widget does not offer it now (ADR-0116 §10). */
export function aliasName(alias: ProductAlias, t: Translate): string {
  return t(alias.available ? 'analytics.entryFilters.aliasOption' : 'analytics.entryFilters.aliasUnavailable', { label: alias.label, group: alias.groupName });
}

/** The aliases a report can be filtered by: the ones of the chosen group, or of every group. `''` is every ticket. */
export function aliasChoices(aliases: readonly ProductAlias[], groupId: string, t: Translate): EntryChoice[] {
  const offered = groupId === '' ? aliases : aliases.filter((alias) => alias.groupId === groupId);
  return [{ value: '', label: t('analytics.entryFilters.allAliases') }, ...offered.map((alias) => ({ value: alias.id, label: aliasName(alias, t) }))];
}

/** The filters as query parameters of the report routes: only the ones chosen. */
export function entryFilterParams(groupId: string, aliasId: string): Record<string, string> {
  return { ...(groupId === '' ? {} : { groupId }), ...(aliasId === '' ? {} : { aliasId }) };
}
