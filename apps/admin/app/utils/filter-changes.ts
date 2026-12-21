import type { DayRange } from './calendar';
import { daysOfRange, rangeOfDays } from './date-range';
import { openingFilters } from './ticket-query';
import type { CustomFieldClause, Filters } from './ticket-query';
import type { View } from './navigation';

/** The filters that take several values, by their key. */
export type ListFilter = 'statuses' | 'assignees' | 'priorities' | 'sources' | 'topicIds' | 'teamIds' | 'tagIds' | 'companyTagIds';
/** ADR-0128 §4: the two date ranges, and the keys of their ends in the filters. */
export type RangeFilter = 'created' | 'solved';
export const RANGE_ENDS = { created: ['createdFrom', 'createdTo'], solved: ['solvedFrom', 'solvedTo'] } as const;

export interface FilterTopic {
  readonly id: string;
  readonly hasChildren?: boolean;
}

/**
 * The changes the filter bar makes, each a new `Filters` with everything else as it was. A filter that is off is absent, never an empty list, so every change here writes a value or
 * leaves the key out.
 */
function changed(filters: Filters, change: Partial<Record<keyof Filters, unknown>>): Filters {
  const next: Record<string, unknown> = { ...filters, ...change };
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0))) as unknown as Filters;
}

/** ADR-0042: some of the topics has subtopics the filter can bring in. */
export const hasSubtopics = (topicIds: readonly string[], topics: readonly FilterTopic[]): boolean => topicIds.some((id) => topics.find((topic) => topic.id === id)?.hasChildren === true);

/**
 * Whether the subtopics go with the topics left: with the last topic, or when every topic left is known and none has subtopics. A topic not (yet) known (the directory still loading,
 * an archived one) may have some, so the subtopics stay rather than be dropped unseen.
 */
const dropsSubtopics = (topicIds: readonly string[], topics: readonly FilterTopic[]): boolean =>
  topicIds.length === 0 || (topicIds.every((id) => topics.some((topic) => topic.id === id)) && !hasSubtopics(topicIds, topics));

/** One filter with these values, or off when there are none. The subtopics belong to the topics: they go when no topic left has any. */
export const withValues = (filters: Filters, key: ListFilter, values: readonly string[], topics: readonly FilterTopic[] = []): Filters =>
  changed(filters, { [key]: values, ...(key === 'topicIds' && dropsSubtopics(values, topics) ? { topicScope: undefined } : {}) });

export const withSubtopics = (filters: Filters, on: boolean): Filters => changed(filters, { topicScope: on ? 'subtree' : undefined });

/** «Vencidos» or «En riesgo» on or off; the sort stays what it is (the API orders the page). */
export const withSla = (filters: Filters, key: 'breached' | 'atRisk', on: boolean): Filters => changed(filters, { [key]: on ? true : undefined });

/** The days a range covers in `timeZone`, both included; an end that is not set is left out. */
export function daysOf(filters: Filters, name: RangeFilter, timeZone: string): DayRange {
  const [from, to] = RANGE_ENDS[name];
  const days = daysOfRange(filters[from], filters[to], timeZone);
  return { ...(days.from === undefined ? {} : { start: days.from }), ...(days.to === undefined ? {} : { end: days.to }) };
}

/** A range as the instants its days cover in `timeZone`, the last one included; no days take it off. */
export function withDays(filters: Filters, name: RangeFilter, days: DayRange, timeZone: string): Filters {
  const [from, to] = RANGE_ENDS[name];
  const range = rangeOfDays(days.start, days.end, timeZone);
  return changed(filters, { [from]: range.from, [to]: range.to });
}

/** ADR-0118 §10: the clauses on one custom field replaced as a whole; the other fields' stay, and none takes that field's filter off. */
export const withField = (filters: Filters, fieldId: string, clauses: readonly CustomFieldClause[]): Filters =>
  changed(filters, { customFields: [...(filters.customFields ?? []).filter((clause) => clause.fieldId !== fieldId), ...clauses] });

/** ADR-0118 §10: the custom fields shown as columns. Not a filter. */
export const withColumns = (filters: Filters, columns: readonly string[]): Filters => changed(filters, { columns });

/** Without the customer of the history, which was what listed every status: the list goes back to the statuses the view opens on. */
export const withoutCustomer = (filters: Filters, view: View): Filters => changed(filters, { contactId: undefined, statuses: filters.statuses ?? openingFilters(view).statuses });

/** Every filter off. The order and the columns are not filters, so they stay. */
export const cleared = (filters: Filters, view: View): Filters => changed(openingFilters(view), { sort: filters.sort, columns: filters.columns });
