<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PRIORITIES, SORTS, STATUS_CATEGORIES, hasFilters, normalizeNumber } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import type { View } from '../../utils/navigation';
import UiIcon from '../ui/UiIcon.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The filter bar, as one compact row: the exact number and a select for each of status, assignee, priority, topic, team and sort. A select is named by a label only assistive
 * technology reads; sighted users read its name in the first option ("Status: all"). When the row does not fit (a phone, or the list beside an open ticket) the selects fold behind
 * a "Filters" button, and every filter that is on stays visible as a chip that takes it off. It holds no state beyond the number being typed: each change is a new `Filters`.
 */
const props = defineProps<{
  filters: Filters;
  view: View;
  productPrefix: string;
  topics: ReadonlyArray<{ id: string; name: string }>;
  teams: ReadonlyArray<{ id: string; name: string }>;
  agents: ReadonlyArray<{ id: string; displayName: string }>;
}>();
const emit = defineEmits<{ 'update:filters': [filters: Filters] }>();
const { t } = useI18n();

const open = ref(false);
const typed = ref(props.filters.number ?? '');
const numberError = ref(false);
watch(() => props.filters.number, (number) => (typed.value = number ?? ''));

type Key = 'status' | 'assignee' | 'priority' | 'topicId' | 'teamId' | 'number';
const showAssignee = computed(() => props.view !== 'assigned' && props.view !== 'unassigned');
const count = computed(() => chips.value.length);

const assigneeName = (value: string): string =>
  value === 'me' ? t('inbox.filters.me') : value === 'unassigned' ? t('inbox.row.unassigned') : (props.agents.find((agent) => agent.id === value)?.displayName ?? '—');

/** Every filter that is on, in the order of the bar, as the words of a chip. */
const chips = computed(() => {
  const f = props.filters;
  const list: { key: Key; text: string }[] = [];
  if (f.number !== undefined) list.push({ key: 'number', text: `${t('inbox.filters.numberShort')}: ${f.number}` });
  if (f.status !== undefined) list.push({ key: 'status', text: `${t('inbox.filters.status')}: ${t(`tickets.category.${f.status}`)}` });
  if (f.assignee !== undefined && showAssignee.value) list.push({ key: 'assignee', text: `${t('inbox.filters.assignee')}: ${assigneeName(f.assignee)}` });
  if (f.priority !== undefined) list.push({ key: 'priority', text: `${t('inbox.filters.priority')}: ${t(`tickets.priority.${f.priority}`)}` });
  if (f.topicId !== undefined) list.push({ key: 'topicId', text: `${t('inbox.filters.topic')}: ${props.topics.find((topic) => topic.id === f.topicId)?.name ?? '—'}` });
  if (f.teamId !== undefined) list.push({ key: 'teamId', text: `${t('inbox.filters.team')}: ${props.teams.find((team) => team.id === f.teamId)?.name ?? '—'}` });
  return list;
});

function without(key: Key): Filters {
  const next: Record<string, unknown> = { ...props.filters };
  delete next[key];
  return next as unknown as Filters;
}

function change(key: Exclude<Key, 'number'>, value: string): void {
  if (value === '') return void emit('update:filters', without(key));
  emit('update:filters', { ...props.filters, [key]: value });
}

function search(): void {
  const text = typed.value.trim();
  if (text === '') {
    numberError.value = false;
    return void emit('update:filters', without('number'));
  }
  const number = normalizeNumber(text);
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
        <UiSelect
          id="filter-status"
          hide-label
          compact
          :label="t('inbox.filters.status')"
          :model-value="filters.status ?? ''"
          :options="options(STATUS_CATEGORIES, (value) => t(`tickets.category.${value}`))"
          :placeholder="t('inbox.filters.statusAll')"
          @update:model-value="change('status', $event)"
        />
        <UiSelect
          v-if="showAssignee"
          id="filter-assignee"
          hide-label
          compact
          :label="t('inbox.filters.assignee')"
          :model-value="filters.assignee ?? ''"
          :options="[{ value: 'me', label: t('inbox.filters.me') }, { value: 'unassigned', label: t('inbox.row.unassigned') }, ...agents.map((agent) => ({ value: agent.id, label: agent.displayName }))]"
          :placeholder="t('inbox.filters.assigneeAll')"
          @update:model-value="change('assignee', $event)"
        />
        <UiSelect
          id="filter-priority"
          hide-label
          compact
          :label="t('inbox.filters.priority')"
          :model-value="filters.priority ?? ''"
          :options="options(PRIORITIES, (value) => t(`tickets.priority.${value}`))"
          :placeholder="t('inbox.filters.priorityAll')"
          @update:model-value="change('priority', $event)"
        />
        <UiSelect
          id="filter-topic"
          hide-label
          compact
          :label="t('inbox.filters.topic')"
          :model-value="filters.topicId ?? ''"
          :options="topics.map((topic) => ({ value: topic.id, label: topic.name }))"
          :placeholder="t('inbox.filters.topicAll')"
          @update:model-value="change('topicId', $event)"
        />
        <UiSelect
          id="filter-team"
          hide-label
          compact
          :label="t('inbox.filters.team')"
          :model-value="filters.teamId ?? ''"
          :options="teams.map((team) => ({ value: team.id, label: team.name }))"
          :placeholder="t('inbox.filters.teamAll')"
          @update:model-value="change('teamId', $event)"
        />
        <UiSelect
          id="filter-sort"
          hide-label
          compact
          :label="t('inbox.filters.sort')"
          :model-value="filters.sort"
          :options="options(SORTS, (value) => t(`inbox.sort.${value}`))"
          @update:model-value="emit('update:filters', { ...filters, sort: $event as Filters['sort'] })"
        />
      </div>
      <button
        class="filters__toggle"
        type="button"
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
      </button>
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
      <li
        v-for="chip in chips"
        :key="chip.key"
        class="chip"
        data-part="chip"
      >
        <span>{{ chip.text }}</span>
        <button
          class="chip__remove"
          type="button"
          data-part="chip-remove"
          :aria-label="t('inbox.filters.remove', { filter: chip.text })"
          @click="emit('update:filters', without(chip.key))"
        >
          <UiIcon
            name="x"
            :size="14"
          />
        </button>
      </li>
      <li v-if="hasFilters(filters)">
        <button
          class="filters__clear"
          type="button"
          data-part="clear"
          @click="clear"
        >
          {{ t('inbox.filters.clear') }}
        </button>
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
  min-height: 2.125rem;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  border: 1px solid var(--color-line-strong);
  border-inline-end: 0;
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
}

.filters__input[aria-invalid='true'] {
  border-width: 2px;
  background: var(--hatch), var(--color-surface);
}

.filters__go {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.125rem;
  color: var(--color-action-ink);
  background: var(--color-action);
  border: 1px solid var(--color-action);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  cursor: pointer;
}

.filters__controls {
  display: flex;
  flex: 1 1 0;
  gap: var(--space-2);
  min-width: 0;
}

.filters__controls :deep(.field) {
  flex: 1 1 5.5rem;
  min-width: 0;
}

.filters__toggle {
  display: none;
  align-items: center;
  gap: var(--space-2);
  min-height: 2.125rem;
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-action);
  background: transparent;
  border: 1px solid var(--color-action);
  border-radius: var(--radius-sm);
  cursor: pointer;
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

.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-1) 0 var(--space-2);
  min-height: 1.75rem;
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: 999px;
}

.chip__remove {
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 50%;
  cursor: pointer;
}

.filters__clear {
  min-height: 1.75rem;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-action);
  background: transparent;
  border: 0;
  cursor: pointer;
}

@container (max-width: 44rem) {
  .filters__search {
    flex: 1 1 10rem;
    max-width: none;
  }

  .filters__toggle {
    display: inline-flex;
  }

  .filters__controls {
    display: none;
  }

  .filters__controls--open {
    display: grid;
    flex: 1 1 100%;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  }
}
</style>
