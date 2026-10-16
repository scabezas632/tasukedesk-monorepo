<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PRIORITIES, STATUS_CATEGORIES, hasFilters, normalizeNumber } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import type { View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiSelect from '../ui/UiSelect.vue';
import SortSelect from './SortSelect.vue';

/**
 * The filter bar, as one compact row: the exact number, a select for each of status, assignee, priority, topic, team, the «Vencidos» toggle (ADR-0058 §4) and, on a phone, the order of the list. A select is named by a label only assistive
 * technology reads; sighted users read its name in the first option ("Status: all"). When the row does not fit (a phone, or the list beside an open ticket) the selects fold behind
 * a "Filters" button, and every filter that is on stays visible as a chip that takes it off. It holds no state beyond the number being typed: each change is a new `Filters`.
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

type Key = 'status' | 'assignee' | 'priority' | 'topicId' | 'teamId' | 'number' | 'contactId' | 'breached';
const showAssignee = computed(() => props.view !== 'assigned' && props.view !== 'unassigned');
/** No clock runs on a discarded ticket, so the discarded list does not offer «Vencidos». */
const showBreached = computed(() => props.view !== 'discarded');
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
  if (f.topicId !== undefined) {
    const name = props.topics.find((topic) => topic.id === f.topicId)?.name ?? '—';
    list.push({ key: 'topicId', text: `${t('inbox.filters.topic')}: ${f.topicScope === 'subtree' ? t('inbox.filters.withSubtopics', { topic: name }) : name}` });
  }
  if (f.teamId !== undefined) list.push({ key: 'teamId', text: `${t('inbox.filters.team')}: ${props.teams.find((team) => team.id === f.teamId)?.name ?? '—'}` });
  if (f.contactId !== undefined) list.push({ key: 'contactId', text: `${t('inbox.filters.customer')}: ${props.customerName ?? t('inbox.filters.thisCustomer')}` });
  if (f.breached === true && showBreached.value) list.push({ key: 'breached', text: t('inbox.filters.breachedChip') });
  return list;
});

function without(key: Key): Filters {
  const next: Record<string, unknown> = { ...props.filters };
  delete next[key];
  if (key === 'topicId') delete next['topicScope']; // the subtopics belong to the topic
  return next as unknown as Filters;
}

/** ADR-0042: the chosen topic has subtopics the filter can bring in. */
const offersSubtopics = computed(() => props.filters.topicId !== undefined && props.topics.find((topic) => topic.id === props.filters.topicId)?.hasChildren === true);
function setSubtopics(on: boolean): void {
  const next: Record<string, unknown> = { ...props.filters };
  delete next['topicScope'];
  emit('update:filters', (on ? { ...next, topicScope: 'subtree' } : next) as unknown as Filters);
}

/** «Vencidos» on or off; the sort stays what it is (the API orders the page). */
const setBreached = (on: boolean): void => emit('update:filters', on ? { ...props.filters, breached: true } : without('breached'));

function change(key: Exclude<Key, 'number' | 'contactId' | 'breached'>, value: string): void {
  if (value === '') return void emit('update:filters', without(key));
  const base = key === 'topicId' ? without('topicId') : props.filters; // another topic starts without the subtopics of the one before
  emit('update:filters', { ...base, [key]: value });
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
        :key="chip.key"
        data-part="chip"
        :remove-label="t('inbox.filters.remove', { filter: chip.text })"
        @remove="emit('update:filters', without(chip.key))"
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
  background: var(--hatch), var(--color-surface);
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

/* Each select takes the width of its content (assets/css/base.css) and the row wraps: nothing stretches across an empty inbox. */
.filters__controls :deep(.field) {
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
