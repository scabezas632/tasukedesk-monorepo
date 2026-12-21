import { computed } from 'vue';
import type { ComputedRef } from 'vue';
import type { AgentAvatar, CustomField } from '@tasuke/sdk';
import type { DayRange } from '../utils/calendar';
import { agentsMeFirst } from '../utils/directory';
import { daysOf, hasSubtopics, withDays, withField, withSubtopics, withValues, withoutCustomer } from '../utils/filter-changes';
import type { ListFilter, RangeFilter } from '../utils/filter-changes';
import { displayTimeZone, formatDate } from '../utils/format';
import { clauseValueText, filterableFields } from '../utils/inbox-custom-fields';
import type { View } from '../utils/navigation';
import { personMark, priorityMark } from '../utils/select-marks';
import type { SelectMark } from '../utils/select-marks';
import { tabOf } from '../utils/status-tabs';
import { PRIORITIES, SOURCES, openingFilters } from '../utils/ticket-query';
import type { CustomFieldClause, Filters } from '../utils/ticket-query';

/** One value a filter can take, with the mark it may wear beside its word. */
export interface FilterChoice {
  readonly value: string;
  readonly label: string;
  readonly mark?: SelectMark | undefined;
}

/** Where a filter is offered (ADR-0159 §1): always on the line, or in a group of «Más filtros». */
export type FilterPlace = 'line' | 'ticket' | 'fields' | 'company' | 'dates';

/** What is chosen in a filter and how it changes; each change answers the whole new filters (`F`: those of the inbox, or of an escalation screen). */
export type FilterValue<F = Filters> =
  | { readonly kind: 'many'; readonly choices: readonly FilterChoice[]; readonly chosen: readonly string[]; readonly set: (values: readonly string[]) => F; readonly subtopics?: { readonly on: boolean; readonly set: (on: boolean) => F } }
  | { readonly kind: 'one'; readonly choices: readonly FilterChoice[]; readonly chosen: string | undefined; readonly set: (value: string) => F }
  | { readonly kind: 'days'; readonly days: DayRange; readonly set: (days: DayRange) => F }
  | { readonly kind: 'bounds'; readonly input: 'number' | 'date'; readonly from: string; readonly to: string; readonly set: (bounds: { readonly from: string; readonly to: string }) => F }
  /** A filter that is only on or off: it came with the address, and nothing here chooses another value. */
  | { readonly kind: 'fixed' };

export interface FilterField<F = Filters> {
  readonly id: string;
  readonly place: FilterPlace;
  /** The short name, on the button. */
  readonly label: string;
  /** The name in full, over its choices. */
  readonly name: string;
  /** The words of the values that are on, none when the filter is off. */
  readonly said: readonly string[];
  readonly value: FilterValue<F>;
  readonly without: () => F;
}

/** What the filters are made of: those on, the view, and the directory of the product. */
export interface FilterSources {
  readonly filters: Filters;
  readonly view: View;
  /** Whether the tabs of the table say the status (ADR-0159 §2). */
  readonly tabs: boolean;
  /** The active topics, each named by its path; `hasChildren` says whether the filter can bring its subtopics in (ADR-0042). */
  readonly topics: ReadonlyArray<{ readonly id: string; readonly name: string; readonly hasChildren?: boolean }>;
  readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  /** ADR-0091 §4: every tag of the product's catalog; an archived one is still a choice (tickets and companies keep it), marked. */
  readonly tags: ReadonlyArray<{ readonly id: string; readonly name: string; readonly archived: boolean }>;
  readonly agents: ReadonlyArray<{ readonly id: string; readonly displayName: string; readonly avatar?: AgentAvatar | null }>;
  /** The logged-in agent, whom the «Yo» option stands for: the choices do not list them again by name (ADR-0134 §3). */
  readonly meId?: string | undefined;
  /** The name the rows show for the customer of the history (never their address); `undefined` until a row is known. */
  readonly customerName?: string | undefined;
  readonly customFields: readonly CustomField[];
}

/** What stands for a value with no name here: an agent no longer listed, a tag of a catalog not read yet. */
const NAMELESS = '—';

/** ADR-0159 §1: the filters of the inbox, one model for the line, for «Más filtros» and for the sheet of a phone. A product without tags or custom fields has none of those. */
export function useFilterFields(sources: () => FilterSources): ComputedRef<FilterField[]> {
  const { t, locale } = useI18n();

  return computed(() => {
    const { filters, view, tabs, topics, teams, tags, agents, meId, customerName, customFields } = sources();
    const zone = displayTimeZone();

    const many = (id: string, place: FilterPlace, key: ListFilter, names: { label: string; name: string }, choices: readonly FilterChoice[], word?: (value: string) => string | undefined): FilterField => {
      const chosen: readonly string[] = filters[key] ?? [];
      const wordOf = (value: string): string => word?.(value) ?? choices.find((choice) => choice.value === value)?.label ?? NAMELESS;
      return { id, place, ...names, said: chosen.map(wordOf), value: { kind: 'many', choices, chosen, set: (values) => withValues(filters, key, values, topics) }, without: () => withValues(filters, key, [], topics) };
    };

    const status = (): FilterField[] => {
      const { statuses, number, contactId } = filters;
      const tab = tabOf(statuses);
      const unsaid = tabs ? tab === undefined && (statuses !== undefined || (number === undefined && contactId === undefined)) : statuses !== undefined && tab !== 'ACTIVE';
      const label = t('inbox.filters.status');
      return !unsaid
        ? []
        : [
            {
              id: 'status',
              place: 'line',
              label,
              name: label,
              said: statuses === undefined ? [t('inbox.tabs.every')] : statuses.map((category) => t(`tickets.category.${category}`)),
              value: { kind: 'fixed' },
              without: () => withValues(filters, 'statuses', openingFilters(view).statuses ?? []),
            },
          ];
    };

    const customer = (): FilterField[] => {
      const label = t('inbox.filters.customer');
      return filters.contactId === undefined
        ? []
        : [{ id: 'customer', place: 'line', label, name: label, said: [customerName ?? t('inbox.filters.thisCustomer')], value: { kind: 'fixed' }, without: () => withoutCustomer(filters, view) }];
    };

    const assignee = (): FilterField =>
      many(
        'assignee',
        'line',
        'assignees',
        { label: t('inbox.filters.assigneeShort'), name: t('inbox.filters.assignee') },
        [
          { value: 'me', label: t('inbox.filters.me'), mark: meMark(agents, meId) },
          { value: 'unassigned', label: t('inbox.row.unassigned'), mark: { kind: 'nobody' } },
          ...agentsMeFirst(agents.filter((agent) => agent.id !== meId)).map((agent) => ({ value: agent.id, label: agent.displayName, mark: personMark(agent) })),
        ],
        (value) => agents.find((agent) => agent.id === value)?.displayName,
      );

    const topic = (): FilterField => {
      const field = many(
        'topic',
        'line',
        'topicIds',
        { label: t('inbox.filters.topic'), name: t('inbox.filters.topic') },
        topics.map((one) => ({ value: one.id, label: one.name })),
        (value) => {
          const known = topics.find((one) => one.id === value);
          return known?.hasChildren === true && filters.topicScope === 'subtree' ? t('inbox.filters.withSubtopics', { topic: known.name }) : known?.name;
        },
      );
      if (field.value.kind !== 'many' || !hasSubtopics(field.value.chosen, topics)) return field;
      return { ...field, value: { ...field.value, subtopics: { on: filters.topicScope === 'subtree', set: (on) => withSubtopics(filters, on) } } };
    };

    /** The tags as choices: the active ones by name, then the archived ones, marked. */
    const tagChoices = [...tags]
      .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))
      .map((tag) => ({ value: tag.id, label: tag.archived ? t('tags.archivedName', { name: tag.name }) : tag.name }));
    const tagField = (id: 'tag' | 'companyTag', place: FilterPlace, key: 'tagIds' | 'companyTagIds'): FilterField[] =>
      tags.length === 0 && (filters[key]?.length ?? 0) === 0 ? [] : [many(id, place, key, { label: t(`inbox.filters.${id}Short`), name: t(`inbox.filters.${id}`) }, tagChoices)];

    const range = (id: RangeFilter): FilterField => {
      const label = t(`inbox.filters.${id}`);
      const [from, to] = id === 'created' ? [filters.createdFrom, filters.createdTo] : [filters.solvedFrom, filters.solvedTo];
      const start = from === undefined ? undefined : formatDate(from, locale.value);
      const end = to === undefined ? undefined : formatDate(new Date(Date.parse(to) - 1).toISOString(), locale.value); // the last day is included: the instant before the end falls on it
      const words = start !== undefined && end !== undefined ? t('inbox.filters.rangeBetween', { from: start, to: end }) : start !== undefined ? t('inbox.filters.rangeSince', { date: start }) : end !== undefined ? t('inbox.filters.rangeUntil', { date: end }) : undefined;
      return { id, place: 'dates', label, name: label, said: words === undefined ? [] : [words], value: { kind: 'days', days: daysOf(filters, id, zone), set: (days) => withDays(filters, id, days, zone) }, without: () => withDays(filters, id, {}, zone) };
    };

    return [
      ...customer(),
      ...status(),
      ...(view === 'assigned' || view === 'unassigned' ? [] : [assignee()]),
      many('priority', 'line', 'priorities', { label: t('inbox.filters.priority'), name: t('inbox.filters.priority') }, PRIORITIES.map((value) => ({ value, label: t(`tickets.priority.${value}`), mark: priorityMark(value) }))),
      topic(),
      many('source', 'ticket', 'sources', { label: t('inbox.filters.source'), name: t('inbox.filters.source') }, SOURCES.map((value) => ({ value, label: t(`tickets.source.${value}`) }))),
      many('team', 'ticket', 'teamIds', { label: t('inbox.filters.team'), name: t('inbox.filters.team') }, teams.map((team) => ({ value: team.id, label: team.name }))),
      ...tagField('tag', 'ticket', 'tagIds'),
      ...fieldFilters(filters, customFields, t),
      ...tagField('companyTag', 'company', 'companyTagIds'),
      range('created'),
      range('solved'),
    ];
  });
}

const meMark = (agents: FilterSources['agents'], meId: string | undefined): SelectMark | undefined => {
  const me = agents.find((agent) => agent.id === meId);
  return me === undefined ? { kind: 'initials', initials: '' } : personMark(me);
};

type Translate = (key: string, named?: Record<string, unknown>) => string;

/**
 * ADR-0118 §10, Q9: a filter per custom field that takes one: one option of a SELECT or yes/no of a CHECKBOX, any of the options of a MULTI_SELECT, from and to of a NUMBER or a DATE. A clause
 * on a field the catalog does not (yet) have still shows, so that it can be taken off.
 */
function fieldFilters(filters: Filters, customFields: readonly CustomField[], t: Translate): FilterField[] {
  const clauses = filters.customFields ?? [];
  const words = { yes: t('tickets.customFields.yes'), no: t('tickets.customFields.no'), from: (value: string) => t('inbox.filters.fieldSaidFrom', { value }), to: (value: string) => t('inbox.filters.fieldSaidTo', { value }) };
  const offered = filterableFields(customFields);
  const set = (fieldId: string, next: readonly CustomFieldClause[]): Filters => withField(filters, fieldId, next);

  const valueOf = (field: CustomField, own: readonly CustomFieldClause[]): FilterValue => {
    const at = (op: CustomFieldClause['op']): string | undefined => own.find((clause) => clause.op === op)?.value;
    const choices = field.type === 'CHECKBOX' ? [{ value: 'true', label: words.yes }, { value: 'false', label: words.no }] : field.options.map((option) => ({ value: option.value, label: option.label }));
    if (field.type === 'MULTI_SELECT') return { kind: 'many', choices, chosen: own.map((clause) => clause.value), set: (values) => set(field.id, values.map((value) => ({ fieldId: field.id, op: 'includes', value }))) };
    if (field.type !== 'NUMBER' && field.type !== 'DATE') return { kind: 'one', choices, chosen: at('is'), set: (value) => set(field.id, [{ fieldId: field.id, op: 'is', value }]) };
    return {
      kind: 'bounds',
      input: field.type === 'DATE' ? 'date' : 'number',
      from: at('gte') ?? '',
      to: at('lte') ?? '',
      set: ({ from, to }) => set(field.id, [...(from === '' ? [] : [{ fieldId: field.id, op: 'gte' as const, value: from }]), ...(to === '' ? [] : [{ fieldId: field.id, op: 'lte' as const, value: to }])]),
    };
  };

  const unknown = [...new Set(clauses.map((clause) => clause.fieldId))].filter((id) => !offered.some((field) => field.id === id));
  return [
    ...offered.map((field): FilterField => {
      const own = clauses.filter((clause) => clause.fieldId === field.id);
      return { id: `field:${field.id}`, place: 'fields', label: field.label, name: field.label, said: own.map((clause) => clauseValueText(clause, field, words)), value: valueOf(field, own), without: () => set(field.id, []) };
    }),
    ...unknown.map((id): FilterField => {
      const label = t('inbox.filters.field');
      return { id: `field:${id}`, place: 'fields', label, name: label, said: clauses.filter((clause) => clause.fieldId === id).map((clause) => clauseValueText(clause, undefined, words)), value: { kind: 'fixed' }, without: () => set(id, []) };
    }),
  ];
}
