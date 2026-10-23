<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { MAX_FILTER_VALUES, PRIORITIES, STATUS_CATEGORIES, hasFilters, normalizeSearch } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import type { View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMultiSelect from '../ui/UiMultiSelect.vue';
import SortSelect from './SortSelect.vue';

/**
 * The filter bar, as one compact row: the exact number, a multi-select (checkboxes) for each of status, assignee, priority, topic and team, so one search combines several values of
 * each (OR within a filter, AND across them; the API decides), the «Vencidos» toggle (ADR-0058 §4) and, on a phone, the order of the list. A multi-select's button says what it
 * filters and what is chosen; its group of checkboxes is named in full. When the row does not fit (a phone, or the list beside an open ticket) the controls fold behind a "Filters"
 * button, and every value that is on stays visible as a chip of its own that takes it off. It holds no state beyond the number being typed: each change is a new `Filters`.
 */
const props = withDefaults(defineProps<{
  filters: Filters;
  view: View;
  productPrefix: string;
  /** The active topics, each named by its path; `hasChildren` says whether the filter can bring its subtopics in (ADR-0042). */
  topics: ReadonlyArray<{ id: string; name: string; hasChildren?: boolean }>;
  teams: ReadonlyArray<{ id: string; name: string }>;
  agents: ReadonlyArray<{ id: string; displayName: string }>;
  /** The name the rows show for the customer of the history (never their address); `undefined` until a row is known. */
  customerName?: string | undefined;
  /** Whether the bar carries the sort too: only where the page has no room for it in its head (a phone, where it folds into the Filters sheet). */
  withSort?: boolean;
}>(), { customerName: undefined, withSort: false });
const emit = defineEmits<{ 'update:filters': [filters: Filters] }>();
const { t } = useI18n();

const open = ref(false);
const typed = ref(props.filters.number ?? '');
const numberError = ref(false);
watch(() => props.filters.number, (number) => (typed.value = number ?? ''));

/** The filters that take several values, and the single ones. */
type ListKey = 'statuses' | 'assignees' | 'priorities' | 'topicIds' | 'teamIds';
type Key = ListKey | 'number' | 'contactId' | 'breached';
const showAssignee = computed(() => props.view !== 'assigned' && props.view !== 'unassigned');
/** No clock runs on a discarded ticket, so the discarded list does not offer «Vencidos». */
const showBreached = computed(() => props.view !== 'discarded');
const count = computed(() => chips.value.length);

const assigneeName = (value: string): string =>
  value === 'me' ? t('inbox.filters.me') : value === 'unassigned' ? t('inbox.row.unassigned') : (props.agents.find((agent) => agent.id === value)?.displayName ?? '—');

const topicOf = (id: string) => props.topics.find((topic) => topic.id === id);

/** Every value that is on, in the order of the bar, as the words of a chip: a filter of several values has a chip per value, which takes that value alone off. */
const chips = computed(() => {
  const f = props.filters;
  const list: { key: Key; value?: string; text: string }[] = [];
  const each = (key: ListKey, values: readonly string[] | undefined, title: string, name: (value: string) => string): void => {
    for (const value of values ?? []) list.push({ key, value, text: `${title}: ${name(value)}` });
  };
  if (f.number !== undefined) list.push({ key: 'number', text: `${t('inbox.filters.numberShort')}: ${f.number}` });
  each('statuses', f.statuses, t('inbox.filters.status'), (value) => t(`tickets.category.${value}`));
  if (showAssignee.value) each('assignees', f.assignees, t('inbox.filters.assignee'), assigneeName);
  each('priorities', f.priorities, t('inbox.filters.priority'), (value) => t(`tickets.priority.${value}`));
  each('topicIds', f.topicIds, t('inbox.filters.topic'), (value) => {
    const topic = topicOf(value);
    const name = topic?.name ?? '—';
    return f.topicScope === 'subtree' && topic?.hasChildren === true ? t('inbox.filters.withSubtopics', { topic: name }) : name;
  });
  each('teamIds', f.teamIds, t('inbox.filters.team'), (value) => props.teams.find((team) => team.id === value)?.name ?? '—');
  if (f.contactId !== undefined) list.push({ key: 'contactId', text: `${t('inbox.filters.customer')}: ${props.customerName ?? t('inbox.filters.thisCustomer')}` });
  if (f.breached === true && showBreached.value) list.push({ key: 'breached', text: t('inbox.filters.breachedChip') });
  return list;
});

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

function without(key: Key, value?: string): Filters {
  if (value !== undefined && key !== 'number' && key !== 'contactId' && key !== 'breached') return withValues(key, (props.filters[key] ?? []).filter((one) => one !== value));
  const next: Record<string, unknown> = { ...props.filters };
  delete next[key];
  return next as unknown as Filters;
}
function setSubtopics(on: boolean): void {
  const next: Record<string, unknown> = { ...props.filters };
  delete next['topicScope'];
  emit('update:filters', (on ? { ...next, topicScope: 'subtree' } : next) as unknown as Filters);
}

/** «Vencidos» on or off; the sort stays what it is (the API orders the page). */
const setBreached = (on: boolean): void => emit('update:filters', on ? { ...props.filters, breached: true } : without('breached'));

const change = (key: ListKey, values: readonly string[]): void => emit('update:filters', withValues(key, values));

function search(): void {
  const text = typed.value.trim();
  if (text === '') {
    numberError.value = false;
    return void emit('update:filters', without('number'));
  }
  const number = normalizeSearch(text); // a Tasuke number, or the Zendesk number of an imported ticket (ADR-0078 §5)
  numberError.value = number === undefined;
  if (number !== undefined) emit('update:filters', { ...props.filters, number });
}

const clear = (): void => emit('update:filters', { sort: props.filters.sort });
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
          :aria-invalid="numberError ? 'true' : undefined"
          :aria-describedby="numberError ? 'filter-number-error' : undefined"
          autocomplete="off"
          maxlength="24"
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
          :options="[{ value: 'me', label: t('inbox.filters.me') }, { value: 'unassigned', label: t('inbox.row.unassigned') }, ...agents.map((agent) => ({ value: agent.id, label: agent.displayName }))]"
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
    </div>
    <p
      v-if="numberError"
      id="filter-number-error"
      class="filters__error"
      data-part="error"
    >{{ t('inbox.filters.numberError', { prefix: productPrefix }) }}</p>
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
        @remove="emit('update:filters', without(chip.key, chip.value))"
      >
        {{ chip.text }}
      </UiChip>
      <li v-if="hasFilters(filters)">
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
</style>
