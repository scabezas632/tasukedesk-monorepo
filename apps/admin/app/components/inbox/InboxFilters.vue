<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PRIORITIES, SORTS, STATUS_CATEGORIES, hasFilters, normalizeNumber } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import type { View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The filter bar: status category, assignee, priority, topic, team, sort and the exact number. It holds no state of its own beyond the number being typed: every change is a new
 * `Filters` for the parent, which keeps them in the address. On a phone it folds behind a "Filters" button that says how many are on.
 */
const props = defineProps<{
  filters: Filters;
  view: View;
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

const count = computed(() => Object.keys(props.filters).filter((key) => key !== 'sort').length);
const showAssignee = computed(() => props.view !== 'assigned' && props.view !== 'unassigned');

function change(key: 'status' | 'assignee' | 'priority' | 'topicId' | 'teamId', value: string): void {
  const next: Record<string, unknown> = { ...props.filters };
  if (value === '') delete next[key];
  else next[key] = value;
  emit('update:filters', next as unknown as Filters);
}

function search(): void {
  const text = typed.value.trim();
  const next: Record<string, unknown> = { ...props.filters };
  if (text === '') delete next.number;
  else {
    const number = normalizeNumber(text);
    numberError.value = number === undefined;
    if (number === undefined) return;
    next.number = number;
  }
  numberError.value = false;
  emit('update:filters', next as unknown as Filters);
}

const clear = (): void => emit('update:filters', { sort: props.filters.sort });
const all = (key: string) => t(key);
</script>

<template>
  <section
    class="filters"
    :aria-label="t('inbox.filters.label')"
  >
    <form
      class="filters__search"
      role="search"
      novalidate
      @submit.prevent="search"
    >
      <div class="filters__number">
        <label
          class="filters__label"
          for="filter-number"
        >{{ t('inbox.filters.number') }}</label>
        <div class="filters__number-row">
          <input
            id="filter-number"
            v-model="typed"
            class="filters__input"
            type="search"
            :placeholder="t('inbox.filters.numberPlaceholder')"
            :aria-invalid="numberError ? 'true' : undefined"
            :aria-describedby="numberError ? 'filter-number-error' : undefined"
            autocomplete="off"
            maxlength="24"
          >
          <UiButton
            type="submit"
            variant="secondary"
          >
            <UiIcon
              name="search"
              :size="18"
            />
            {{ t('inbox.filters.search') }}
          </UiButton>
        </div>
        <p
          v-if="numberError"
          id="filter-number-error"
          class="filters__error"
          data-part="error"
        >{{ t('inbox.filters.numberError') }}</p>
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
    </form>
    <div
      id="filter-controls"
      class="filters__controls"
      :class="{ 'filters__controls--open': open }"
    >
      <UiSelect
        id="filter-status"
        :label="t('inbox.filters.status')"
        :model-value="filters.status ?? ''"
        :options="STATUS_CATEGORIES.map((value) => ({ value, label: t(`tickets.category.${value}`) }))"
        :placeholder="all('inbox.filters.allMasculine')"
        compact
        @update:model-value="change('status', $event)"
      />
      <UiSelect
        v-if="showAssignee"
        id="filter-assignee"
        :label="t('inbox.filters.assignee')"
        :model-value="filters.assignee ?? ''"
        :options="[{ value: 'me', label: t('inbox.filters.me') }, { value: 'unassigned', label: t('inbox.row.unassigned') }, ...agents.map((agent) => ({ value: agent.id, label: agent.displayName }))]"
        :placeholder="all('inbox.filters.allMasculine')"
        compact
        @update:model-value="change('assignee', $event)"
      />
      <UiSelect
        id="filter-priority"
        :label="t('inbox.filters.priority')"
        :model-value="filters.priority ?? ''"
        :options="PRIORITIES.map((value) => ({ value, label: t(`tickets.priority.${value}`) }))"
        :placeholder="all('inbox.filters.allFeminine')"
        compact
        @update:model-value="change('priority', $event)"
      />
      <UiSelect
        id="filter-topic"
        :label="t('inbox.filters.topic')"
        :model-value="filters.topicId ?? ''"
        :options="topics.map((topic) => ({ value: topic.id, label: topic.name }))"
        :placeholder="all('inbox.filters.allMasculine')"
        compact
        @update:model-value="change('topicId', $event)"
      />
      <UiSelect
        id="filter-team"
        :label="t('inbox.filters.team')"
        :model-value="filters.teamId ?? ''"
        :options="teams.map((team) => ({ value: team.id, label: team.name }))"
        :placeholder="all('inbox.filters.allMasculine')"
        compact
        @update:model-value="change('teamId', $event)"
      />
      <UiSelect
        id="filter-sort"
        :label="t('inbox.filters.sort')"
        :model-value="filters.sort"
        :options="SORTS.map((value) => ({ value, label: t(`inbox.sort.${value}`) }))"
        compact
        @update:model-value="emit('update:filters', { ...filters, sort: $event as Filters['sort'] })"
      />
      <UiButton
        v-if="hasFilters(filters)"
        class="filters__clear"
        variant="quiet"
        data-part="clear"
        @click="clear"
      >
        {{ t('inbox.filters.clear') }}
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.filters__search {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
  flex: 2 1 18rem;
  min-width: 0;
}

.filters__number {
  min-width: 0;
  flex: 1 1 14rem;
  display: grid;
  gap: var(--space-1);
}

.filters__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.filters__number-row {
  display: flex;
  gap: var(--space-2);
}

.filters__input {
  flex: 1;
  width: 100%; /* a text field's own width would set the minimum of the whole row: a phone is 320 px */
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.filters__input[aria-invalid='true'] {
  border-width: 2px;
  background: var(--hatch), var(--color-surface);
}

.filters__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

.filters__toggle {
  display: none;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-action);
  background: transparent;
  border: 1px solid var(--color-action);
  border-radius: var(--radius-md);
  cursor: pointer;
}

/* Wide: the controls sit in the same wrapping row as the number search, so the bar is as short as it can be. */
.filters__controls {
  display: contents;
}

.filters__controls :deep(.field) {
  flex: 1 1 7.5rem;
}

.filters__clear {
  flex: none;
}

@media (max-width: 47.99rem) {
  .filters__toggle {
    display: inline-flex;
  }

  .filters__controls {
    display: none;
  }

  .filters__controls--open {
    display: grid;
    flex: 1 1 100%;
    gap: var(--space-3);
  }

  .filters__controls--open :deep(.field) {
    flex: none;
  }
}
</style>
