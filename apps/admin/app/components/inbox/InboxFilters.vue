<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CustomField } from '@tasuke/sdk';
import { MAX_FILTER_VALUES, MAX_SEARCH_TEXT, PRIORITIES, SOURCES, STATUS_CATEGORIES, clauseText, hasFilters, openingFilters, searchOf, withNumber } from '../../utils/ticket-query';
import type { CustomFieldClause, Filters } from '../../utils/ticket-query';
import { tabOf } from '../../utils/status-tabs';
import { clauseChipText, columnFields, filterableFields } from '../../utils/inbox-custom-fields';
import { agentsMeFirst } from '../../utils/directory';
import type { View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMultiSelect from '../ui/UiMultiSelect.vue';
import SortSelect from './SortSelect.vue';
import CustomFieldFilter from './CustomFieldFilter.vue';
import DateRangeFilter from './DateRangeFilter.vue';
import { formatDate } from '../../utils/format';

/**
 * The filter bar, as one compact row: the exact number, a multi-select (checkboxes) for each of status, assignee, priority, topic, team, ticket tag and company tag (ADR-0091 §4, shown
 * once the product has tags), so one search combines several values of
 * each (OR within a filter, AND across them; the API decides), the «Vencidos» toggle (ADR-0058 §4) and, on a phone, the order of the list. A multi-select's button says what it
 * filters and what is chosen; its group of checkboxes is named in full. When the row does not fit (a phone) or a ticket is open beside the list, the controls fold behind a "Filters"
 * button («Vencidos» stays on the line beside an open ticket), and every value that is on stays visible as a chip of its own that takes it off. It holds no state beyond what is being typed: each change is a new `Filters`.
 *
 * ADR-0118 §10: with the product's custom fields (`customFields`), a filter by field value (`CustomFieldFilter`, a chip per clause) and the choice of the columns of chosen fields,
 * which is not a filter: it has no chip and «Limpiar filtros» keeps it.
 *
 * ADR-0082 §5: the box finds an exact number (a new `Filters`, so the address keeps it as today) or, for any other text of 3 to 200 characters, asks the page for a text search
 * (`search`). The page holds that text; it never becomes a filter, so it never reaches the address or the history.
 */
const props = withDefaults(defineProps<{
  filters: Filters;
  view: View;
  productPrefix: string;
  /** The active topics, each named by its path; `hasChildren` says whether the filter can bring its subtopics in (ADR-0042). */
  topics: ReadonlyArray<{ id: string; name: string; hasChildren?: boolean }>;
  teams: ReadonlyArray<{ id: string; name: string }>;
  /** ADR-0091 §4: every tag of the product's catalog; an archived one is still a choice (tickets and companies keep it), marked. */
  tags?: ReadonlyArray<{ id: string; name: string; archived: boolean }>;
  agents: ReadonlyArray<{ id: string; displayName: string }>;
  /** The logged-in agent, whom the «Yo» option stands for: the assignee choices do not list them again by name (ADR-0134 §3). */
  meId?: string;
  /** The name the rows show for the customer of the history (never their address); `undefined` until a row is known. */
  customerName?: string | undefined;
  /** Whether the bar carries the sort too: only where the page has no room for it in its head (a phone, where it folds into the Filters sheet). */
  withSort?: boolean;
  /** The text search on, held by the page (ADR-0082 §5); `undefined` when there is none. */
  searchText?: string | undefined;
  /** ADR-0118 §10: the custom field catalog of the product, archived fields included (the bar offers the active ones). */
  customFields?: readonly CustomField[];
}>(), { tags: () => [], customerName: undefined, withSort: false, searchText: undefined, customFields: () => [] });
const emit = defineEmits<{ 'update:filters': [filters: Filters]; search: [text: string | undefined] }>();
const { t, locale } = useI18n();

const open = ref(false);
const typed = ref(props.filters.number ?? props.searchText ?? '');
const tooShort = ref(false);
// Two sources compared one by one: a change of another filter (a new `Filters`) leaves what is being typed alone.
watch([() => props.filters.number, () => props.searchText], ([number, text]) => (typed.value = number ?? text ?? ''));

/** The filters that take several values, and the single ones. */
type ListKey = 'statuses' | 'assignees' | 'priorities' | 'sources' | 'topicIds' | 'teamIds' | 'tagIds' | 'companyTagIds';
type Key = ListKey | 'number' | 'contactId' | 'breached' | 'text' | 'customField' | RangeName;
/** ADR-0128 §4: the two date ranges and the keys of their ends in the filters. */
type RangeName = 'created' | 'solved';
const RANGE_ENDS = { created: ['createdFrom', 'createdTo'], solved: ['solvedFrom', 'solvedTo'] } as const;
const showAssignee = computed(() => props.view !== 'assigned' && props.view !== 'unassigned');
/** No clock runs on a discarded ticket, so the discarded list does not offer «Vencidos». */
const showBreached = computed(() => props.view !== 'discarded');
const count = computed(() => chips.value.length);

const assigneeName = (value: string): string =>
  value === 'me' ? t('inbox.filters.me') : value === 'unassigned' ? t('inbox.row.unassigned') : (props.agents.find((agent) => agent.id === value)?.displayName ?? '—');

/** ADR-0134 §3: «Yo» and «Sin asignar» first, then the other agents by name; the chip label above still resolves every agent. */
const assigneeOptions = computed(() => [
  { value: 'me', label: t('inbox.filters.me') },
  { value: 'unassigned', label: t('inbox.row.unassigned') },
  ...agentsMeFirst(props.agents.filter((agent) => agent.id !== props.meId)).map((agent) => ({ value: agent.id, label: agent.displayName })),
]);

/** The tags as choices: the active ones by name, then the archived ones, marked. */
const tagOptions = computed(() =>
  [...props.tags]
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))
    .map((tag) => ({ value: tag.id, label: tag.archived ? t('tags.archivedName', { name: tag.name }) : tag.name })),
);
const tagName = (id: string): string => tagOptions.value.find((option) => option.value === id)?.label ?? '—';

const topicOf = (id: string) => props.topics.find((topic) => topic.id === id);

/** ADR-0118 §10: the fields a filter takes, and the ones a column can show. */
const filterable = computed(() => filterableFields(props.customFields));
const columnChoices = computed(() => columnFields(props.customFields).map((field) => ({ value: field.id, label: field.label })));
const fieldWords = computed(() => ({
  yes: t('tickets.customFields.yes'),
  no: t('tickets.customFields.no'),
  from: (value: string) => t('inbox.filters.fieldChipFrom', { value }),
  to: (value: string) => t('inbox.filters.fieldChipTo', { value }),
}));
const setClauses = (clauses: readonly CustomFieldClause[]): void => {
  const next: Record<string, unknown> = { ...props.filters };
  if (clauses.length === 0) delete next['customFields'];
  else next['customFields'] = clauses;
  emit('update:filters', next as unknown as Filters);
};
const setColumns = (columns: readonly string[]): void => {
  const next: Record<string, unknown> = { ...props.filters };
  if (columns.length === 0) delete next['columns'];
  else next['columns'] = columns;
  emit('update:filters', next as unknown as Filters);
};

/** Every value that is on, in the order of the bar, as the words of a chip: a filter of several values has a chip per value, which takes that value alone off. */
const chips = computed(() => {
  const f = props.filters;
  const list: { key: Key; value?: string; text: string }[] = [];
  const each = (key: ListKey, values: readonly string[] | undefined, title: string, name: (value: string) => string): void => {
    for (const value of values ?? []) list.push({ key, value, text: `${title}: ${name(value)}` });
  };
  if (props.searchText !== undefined) list.push({ key: 'text', text: `${t('inbox.filters.textShort')}: ${props.searchText}` });
  if (f.number !== undefined) list.push({ key: 'number', text: `${t('inbox.filters.numberShort')}: ${f.number}` });
  if (tabOf(f.statuses) !== 'ACTIVE') each('statuses', f.statuses, t('inbox.filters.status'), (value) => t(`tickets.category.${value}`));
  if (showAssignee.value) each('assignees', f.assignees, t('inbox.filters.assignee'), assigneeName);
  each('priorities', f.priorities, t('inbox.filters.priority'), (value) => t(`tickets.priority.${value}`));
  each('sources', f.sources, t('inbox.filters.source'), (value) => t(`tickets.source.${value}`));
  each('topicIds', f.topicIds, t('inbox.filters.topic'), (value) => {
    const topic = topicOf(value);
    const name = topic?.name ?? '—';
    return f.topicScope === 'subtree' && topic?.hasChildren === true ? t('inbox.filters.withSubtopics', { topic: name }) : name;
  });
  each('teamIds', f.teamIds, t('inbox.filters.team'), (value) => props.teams.find((team) => team.id === value)?.name ?? '—');
  each('tagIds', f.tagIds, t('inbox.filters.tag'), tagName);
  each('companyTagIds', f.companyTagIds, t('inbox.filters.companyTag'), tagName);
  if (f.contactId !== undefined) list.push({ key: 'contactId', text: `${t('inbox.filters.customer')}: ${props.customerName ?? t('inbox.filters.thisCustomer')}` });
  if (f.breached === true && showBreached.value) list.push({ key: 'breached', text: t('inbox.filters.breachedChip') });
  for (const name of ['created', 'solved'] as const) {
    const words = rangeWords(f[RANGE_ENDS[name][0]], f[RANGE_ENDS[name][1]]);
    if (words !== undefined) list.push({ key: name, text: `${t(`inbox.filters.${name}`)}: ${words}` });
  }
  for (const clause of f.customFields ?? []) {
    list.push({ key: 'customField', value: clauseText(clause), text: clauseChipText(clause, props.customFields.find((field) => field.id === clause.fieldId), fieldWords.value) });
  }
  return list;
});

/** ADR-0128 §4: a range as the days it covers, the last one included: «1 nov 2026 – 30 nov 2026», «desde …», «hasta …». */
function rangeWords(from: string | undefined, to: string | undefined): string | undefined {
  const start = from === undefined ? undefined : formatDate(from, locale.value);
  const end = to === undefined ? undefined : formatDate(new Date(Date.parse(to) - 1).toISOString(), locale.value);
  if (start !== undefined && end !== undefined) return t('inbox.filters.rangeBetween', { from: start, to: end });
  if (start !== undefined) return t('inbox.filters.rangeSince', { date: start });
  return end === undefined ? undefined : t('inbox.filters.rangeUntil', { date: end });
}

/** ADR-0042: some chosen topic has subtopics the filter can bring in. */
const hasSubtopics = (topicIds: readonly string[] | undefined): boolean => (topicIds ?? []).some((id) => topicOf(id)?.hasChildren === true);
const offersSubtopics = computed(() => hasSubtopics(props.filters.topicIds));

/**
 * Whether the subtopics go with the topics left: with the last topic, or when every topic left is known and none has subtopics. A topic not (yet) in `topics` (the directory still
 * loading, an archived one) may have some, so the subtopics stay rather than be dropped unseen.
 */
const dropsSubtopics = (topicIds: readonly string[]): boolean => topicIds.length === 0 || (topicIds.every((id) => topicOf(id) !== undefined) && !hasSubtopics(topicIds));

/** The filters with `key` set to `values`, or off when there are none. The subtopics belong to the topics: they go when no chosen topic has any. */
function withValues(key: ListKey, values: readonly string[]): Filters {
  const next: Record<string, unknown> = { ...props.filters };
  if (values.length === 0) delete next[key];
  else next[key] = values;
  if (key === 'topicIds' && dropsSubtopics(values)) delete next['topicScope'];
  return next as unknown as Filters;
}

function without(key: Exclude<Key, 'text'>, value?: string): Filters {
  if (key === 'created' || key === 'solved') return withRange(key, {});
  if (key === 'customField') {
    const clauses = (props.filters.customFields ?? []).filter((clause) => clauseText(clause) !== value);
    const next: Record<string, unknown> = { ...props.filters, customFields: clauses };
    if (clauses.length === 0) delete next['customFields'];
    return next as unknown as Filters;
  }
  if (value !== undefined && key !== 'number' && key !== 'contactId' && key !== 'breached') return withValues(key, (props.filters[key] ?? []).filter((one) => one !== value));
  if (key === 'number') return withNumber(props.filters, undefined, props.view);
  const next: Record<string, unknown> = { ...props.filters };
  delete next[key];
  if (key === 'contactId' && props.filters.statuses === undefined) next['statuses'] = openingFilters(props.view).statuses; // the history of the customer was what listed every status
  return next as unknown as Filters;
}
function setSubtopics(on: boolean): void {
  const next: Record<string, unknown> = { ...props.filters };
  delete next['topicScope'];
  emit('update:filters', (on ? { ...next, topicScope: 'subtree' } : next) as unknown as Filters);
}

/** ADR-0128 §4: the filters with the ends of a range replaced; an end left out is off. */
function withRange(name: RangeName, range: { from?: string; to?: string }): Filters {
  const [fromKey, toKey] = RANGE_ENDS[name];
  const next: Record<string, unknown> = { ...props.filters };
  delete next[fromKey];
  delete next[toKey];
  return { ...next, ...(range.from === undefined ? {} : { [fromKey]: range.from }), ...(range.to === undefined ? {} : { [toKey]: range.to }) } as unknown as Filters;
}
const setRange = (name: RangeName, range: { from?: string; to?: string }): void => emit('update:filters', withRange(name, range));

/** «Vencidos» on or off; the sort stays what it is (the API orders the page). */
const setBreached = (on: boolean): void => emit('update:filters', on ? { ...props.filters, breached: true } : without('breached'));

const change = (key: ListKey, values: readonly string[]): void => emit('update:filters', withValues(key, values));

/** Ends the text search, when one is on. */
const endTextSearch = (): void => {
  if (props.searchText !== undefined) emit('search', undefined);
};

function search(): void {
  const input = searchOf(typed.value);
  tooShort.value = input.kind === 'tooShort' || input.kind === 'tooLong';
  switch (input.kind) {
    case 'none':
      endTextSearch();
      return void emit('update:filters', withNumber(props.filters, undefined, props.view));
    case 'number': // a Tasuke number, or the Zendesk number of an imported ticket (ADR-0078 §5): the exact path, in the address
      endTextSearch();
      return void emit('update:filters', withNumber(props.filters, input.number, props.view));
    case 'text': // ADR-0082 §5: the page searches; the text never becomes a filter
      emit('search', input.text);
      if (props.filters.number !== undefined) emit('update:filters', withNumber(props.filters, undefined, props.view));
      return;
    case 'tooShort':
    case 'tooLong':
      return;
  }
}

/** A chip off: the text search ends in the page; any other is a new `Filters`. */
const remove = (key: Key, value?: string): void => (key === 'text' ? endTextSearch() : emit('update:filters', without(key, value)));

/** Every filter off; the order and the columns (not filters) stay. */
const clear = (): void => {
  endTextSearch();
  emit('update:filters', { ...openingFilters(props.view), sort: props.filters.sort, ...(props.filters.columns === undefined ? {} : { columns: props.filters.columns }) });
};
const options = <T extends string>(values: readonly T[], label: (value: T) => string) => values.map((value) => ({ value, label: label(value) }));
</script>

<template>
  <section
    class="filters"
    :aria-label="t('inbox.filters.label')"
  >
    <div class="filters__row">
      <form
        class="filters__search"
        role="search"
        novalidate
        @submit.prevent="search"
      >
        <label
          class="sr-only"
          for="filter-number"
        >{{ t('inbox.filters.number') }}</label>
        <input
          id="filter-number"
          v-model="typed"
          class="filters__input"
          type="search"
          :placeholder="t('inbox.filters.numberPlaceholder', { prefix: productPrefix })"
          :aria-invalid="tooShort ? 'true' : undefined"
          :aria-describedby="tooShort ? 'filter-number-error' : undefined"
          autocomplete="off"
          :maxlength="MAX_SEARCH_TEXT"
        >
        <button
          class="filters__go"
          type="submit"
          :aria-label="t('inbox.filters.search')"
        >
          <UiIcon
            name="search"
            :size="16"
          />
        </button>
      </form>
      <UiButton
        class="filters__toggle"
        variant="secondary"
        data-part="toggle"
        aria-controls="filter-controls"
        :aria-expanded="open ? 'true' : 'false'"
        @click="open = !open"
      >
        {{ t('inbox.filters.toggle') }}<span v-if="count > 0"> ({{ count }})</span>
        <UiIcon
          :name="open ? 'chevron-up' : 'chevron-down'"
          :size="16"
        />
      </UiButton>
      <div
        id="filter-controls"
        class="filters__controls"
        :class="{ 'filters__controls--open': open }"
      >
        <UiMultiSelect
          id="filter-status"
          :label="t('inbox.filters.status')"
          :placeholder="t('inbox.filters.statusAll')"
          :model-value="filters.statuses ?? []"
          :options="options(STATUS_CATEGORIES, (value) => t(`tickets.category.${value}`))"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('statuses', $event)"
        />
        <UiMultiSelect
          v-if="showAssignee"
          id="filter-assignee"
          :label="t('inbox.filters.assignee')"
          :placeholder="t('inbox.filters.assigneeAll')"
          :model-value="filters.assignees ?? []"
          :options="assigneeOptions"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('assignees', $event)"
        />
        <UiMultiSelect
          id="filter-priority"
          :label="t('inbox.filters.priority')"
          :placeholder="t('inbox.filters.priorityAll')"
          :model-value="filters.priorities ?? []"
          :options="options(PRIORITIES, (value) => t(`tickets.priority.${value}`))"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('priorities', $event)"
        />
        <UiMultiSelect
          id="filter-source"
          :label="t('inbox.filters.source')"
          :placeholder="t('inbox.filters.sourceAll')"
          :model-value="filters.sources ?? []"
          :options="options(SOURCES, (value) => t(`tickets.source.${value}`))"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('sources', $event)"
        />
        <UiMultiSelect
          id="filter-topic"
          :label="t('inbox.filters.topic')"
          :placeholder="t('inbox.filters.topicAll')"
          :model-value="filters.topicIds ?? []"
          :options="topics.map((topic) => ({ value: topic.id, label: topic.name }))"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('topicIds', $event)"
        />
        <div
          v-if="offersSubtopics"
          class="filters__subtopics"
          data-part="subtopics"
        >
          <UiCheckbox
            :label="t('inbox.filters.subtopics')"
            :model-value="filters.topicScope === 'subtree'"
            @update:model-value="setSubtopics"
          />
        </div>
        <UiMultiSelect
          id="filter-team"
          :label="t('inbox.filters.team')"
          :placeholder="t('inbox.filters.teamAll')"
          :model-value="filters.teamIds ?? []"
          :options="teams.map((team) => ({ value: team.id, label: team.name }))"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('teamIds', $event)"
        />
        <UiMultiSelect
          v-if="tags.length > 0 || (filters.tagIds?.length ?? 0) > 0"
          id="filter-tag"
          :label="t('inbox.filters.tag')"
          :placeholder="t('inbox.filters.tagAll')"
          :model-value="filters.tagIds ?? []"
          :options="tagOptions"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('tagIds', $event)"
        />
        <UiMultiSelect
          v-if="tags.length > 0 || (filters.companyTagIds?.length ?? 0) > 0"
          id="filter-company-tag"
          :label="t('inbox.filters.companyTag')"
          :placeholder="t('inbox.filters.companyTagAll')"
          :model-value="filters.companyTagIds ?? []"
          :options="tagOptions"
          :max="MAX_FILTER_VALUES"
          @update:model-value="change('companyTagIds', $event)"
        />
        <CustomFieldFilter
          v-if="filterable.length > 0"
          :fields="filterable"
          :clauses="filters.customFields ?? []"
          @update:clauses="setClauses"
        />
        <UiMultiSelect
          v-if="columnChoices.length > 0"
          id="filter-columns"
          :label="t('inbox.filters.columns')"
          :placeholder="t('inbox.filters.columnsAll')"
          :model-value="filters.columns ?? []"
          :options="columnChoices"
          :max="MAX_FILTER_VALUES"
          @update:model-value="setColumns"
        />
        <DateRangeFilter
          name="created"
          :label="t('inbox.filters.created')"
          :from="filters.createdFrom"
          :to="filters.createdTo"
          @update:range="setRange('created', $event)"
        />
        <DateRangeFilter
          name="solved"
          :label="t('inbox.filters.solved')"
          :from="filters.solvedFrom"
          :to="filters.solvedTo"
          @update:range="setRange('solved', $event)"
        />
        <div
          v-if="showBreached"
          class="filters__breached"
          data-part="breached"
        >
          <UiCheckbox
            :label="t('inbox.filters.breached')"
            :model-value="filters.breached === true"
            @update:model-value="setBreached"
          />
        </div>
        <SortSelect
          v-if="withSort"
          :sort="filters.sort"
          @update:sort="(sort) => emit('update:filters', { ...filters, sort })"
        />
      </div>
    </div>
    <p
      v-if="tooShort"
      id="filter-number-error"
      class="filters__error"
      data-part="error"
    >{{ t('inbox.filters.searchTooShort', { prefix: productPrefix }) }}</p>
    <ul
      v-if="chips.length > 0"
      class="filters__chips"
      :aria-label="t('inbox.filters.active')"
    >
      <UiChip
        v-for="chip in chips"
        :key="`${chip.key}:${chip.value ?? ''}`"
        data-part="chip"
        :remove-label="t('inbox.filters.remove', { filter: chip.text })"
        @remove="remove(chip.key, chip.value)"
      >
        {{ chip.text }}
      </UiChip>
      <li v-if="hasFilters(filters) || searchText !== undefined">
        <UiButton
          variant="link"
          data-part="clear"
          @click="clear"
        >
          {{ t('inbox.filters.clear') }}
        </UiButton>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* The row folds by the width of the bar itself, not of the screen: the list beside an open ticket is narrower than the screen it is on. */
.filters {
  container-type: inline-size;
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.filters__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.filters__search {
  display: flex;
  flex: 1 1 9rem;
  min-width: 0;
  max-width: 14rem;
}

.filters__input {
  flex: 1;
  width: 100%; /* a text field's own width would set the minimum of the whole row: a phone is 320 px */
  min-width: 0;
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  border: 1px solid var(--color-line-strong);
  border-inline-end: 0;
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
}

.filters__input[aria-invalid='true'] {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.filters__go {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--control-height);
  color: var(--color-action-ink);
  background: var(--color-action);
  border: 1px solid var(--color-action);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  cursor: pointer;
}

.filters__controls {
  display: flex;
  flex-wrap: wrap;
  flex: 1 1 0;
  gap: var(--space-2);
  min-width: 0;
}

/* Each control takes the width of its content (assets/css/base.css) and the row wraps: nothing stretches across an empty inbox. */
.filters__controls :deep(.field),
.filters__controls :deep(.multi) {
  flex: 0 1 auto;
  min-width: 0;
}

.filters__row .filters__toggle {
  display: none; /* shown by the container query below, when the controls fold; the row in the selector outweighs the display of .btn, whatever order the styles load in */
}

.filters__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

.filters__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

@container (max-width: 44rem) {
  .filters__search {
    flex: 1 1 10rem;
    max-width: none;
  }

  .filters__row .filters__toggle {
    display: inline-flex;
    flex-direction: row;
    min-height: var(--control-height);
  }

  .filters__controls {
    display: none;
  }

  .filters__controls--open {
    display: flex;
    flex: 1 1 100%;
  }
}

/* An open ticket beside the list (the page's `workspace--open`, whatever the width of the bar): the same fold, with «Vencidos» left on the line of the search and the button. */
.workspace--open .filters__search {
  flex: 1 1 10rem;
  max-width: none;
}

.workspace--open .filters__row .filters__toggle {
  display: inline-flex;
  flex-direction: row;
  min-height: var(--control-height);
}

.workspace--open .filters__controls:not(.filters__controls--open) {
  display: contents;
}

.workspace--open .filters__controls:not(.filters__controls--open) > :deep(:not(.filters__breached)) {
  display: none;
}

.workspace--open .filters__controls--open {
  display: flex;
  flex: 1 1 100%;
}
</style>
