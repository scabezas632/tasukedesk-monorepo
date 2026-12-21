import { STATUS_CATEGORIES } from '../../shared/kernel/status-category.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { CustomFieldSortField } from './ports/ticket-list.reader.js';
import type { StatusPlace } from './ports/status-board.directory.js';
import type { SortDirection } from './ticket-cursor.js';

/** ADR-0161 §5: text is compared without telling letter case or accents apart, by the rules of Spanish (the collation of the store: `es`, strength 1). */
export const TEXT_COLLATOR = new Intl.Collator('es', { sensitivity: 'base' });

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * ADR-0161 §5: the statuses in the order of the columns of the panel's board (`orderedStatuses`): the category in the order a ticket travels, the active ones by name and then
 * the archived ones by name; with several products, the category first, then the name, then the id. Only the categories (and the statuses) given when the query already
 * narrows to them. The direction turns the whole list around.
 */
export function statusGroupsOf(places: readonly StatusPlace[], options: { readonly direction: SortDirection; readonly categories?: readonly StatusCategory[]; readonly statusIds?: readonly string[] }): string[] {
  const kept = places.filter((place) => (options.categories === undefined || options.categories.includes(place.category)) && (options.statusIds === undefined || options.statusIds.includes(place.statusId)));
  const ordered = [...kept].sort(
    (a, b) => STATUS_CATEGORIES.indexOf(a.category) - STATUS_CATEGORIES.indexOf(b.category) || Number(a.archived) - Number(b.archived) || TEXT_COLLATOR.compare(a.name, b.name) || byId(a.statusId, b.statusId),
  );
  const ids = ordered.map((place) => place.statusId);
  return options.direction === 'asc' ? ids : ids.reverse();
}

/**
 * ADR-0161 §5: the agents in the order of their names (letters only, id breaking a tie so the place is total); an agent without a readable name goes after the named
 * ones, by id. A deactivated agent keeps their name, so their place. Nobody is not here: it is always last, in both directions.
 */
export function assigneeGroupsOf(agentIds: readonly string[], names: ReadonlyMap<string, string>, direction: SortDirection): string[] {
  const named = agentIds.filter((id) => names.has(id)).sort((a, b) => TEXT_COLLATOR.compare(names.get(a) as string, names.get(b) as string) || byId(a, b));
  const unnamed = agentIds.filter((id) => !names.has(id)).sort(byId);
  return direction === 'asc' ? [...named, ...unnamed] : [...named.reverse(), ...unnamed.reverse()];
}

/**
 * ADR-0161 §9: the value a ticket is ordered by in the field, or `null` for no value (last in both directions). A number or a date (`YYYY-MM-DD`, which sorts as text) is
 * itself; a text is itself; a CHECKBOX is 0 (no) or 1 (yes); a SELECT is the place of its option in the field's list (an option no longer in it goes after the listed ones); a
 * MULTI_SELECT is the place of its first option in the list; a FILE is 1 when it has files. An empty text, an empty list and an absent value are no value. The store computes
 * the same in its pipeline (`mongo-ticket-column-order.ts`), and a contract test holds both to it.
 */
export function customFieldSortValueOf(field: CustomFieldSortField, values: readonly TicketCustomFieldValue[] | undefined): string | number | null {
  const data = values?.find((value) => value.fieldId === field.fieldId)?.value;
  if (data === undefined) return null;
  const place = (option: string): number => {
    const at = field.options.indexOf(option);
    return at < 0 ? field.options.length : at;
  };
  switch (field.type) {
    case 'NUMBER':
      return typeof data === 'number' ? data : null;
    case 'DATE':
    case 'TEXT':
      return typeof data === 'string' && data !== '' ? data : null;
    case 'CHECKBOX':
      return typeof data === 'boolean' ? Number(data) : null;
    case 'SELECT':
      return typeof data === 'string' && data !== '' ? place(data) : null;
    case 'MULTI_SELECT':
      return Array.isArray(data) && data.length > 0 ? Math.min(...data.map(place)) : null;
    case 'FILE':
      return Array.isArray(data) && data.length > 0 ? 1 : null;
  }
}
