<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { CustomField } from '@tasuke/sdk';
import { useFilterFields } from '../../composables/useFilterFields';
import type { FilterField, FilterSources } from '../../composables/useFilterFields';
import { cleared, withSla } from '../../utils/filter-changes';
import type { OrderOption } from '../../utils/column-order';
import { sortOf } from '../../utils/inbox-order';
import type { ColumnCount } from '../../utils/kanban';
import { MAX_SEARCH_TEXT, hasFilters, searchOf, withNumber } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import type { View } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import FilterPill from './FilterPill.vue';
import FilterSheet from './FilterSheet.vue';
import MoreFilters from './MoreFilters.vue';

/**
 * ADR-0159 §1: the filters of the inbox on one line: the search, «Vencidos» and «En riesgo» with how many tickets each lists, the filters used the most, and «Más filtros» with the rest, which join the
 * line while they have a value. A filter that is on says its value on its own button, so there is no row of chips. By the width of the nearest `queue` container, beside an open ticket and on a
 * phone the filters wait behind «Filtros», in a sheet (§5). It holds no state beyond what is being typed or open: each change is a new `Filters`.
 *
 * ADR-0082 §5: the box finds an exact number (a new `Filters`, so the address keeps it) or, for any other text of 3 to 200 characters, asks the page for a text search (`search`). The page holds that text; it
 * never becomes a filter, so it never reaches the address or the history.
 */
const props = withDefaults(defineProps<{
  filters: Filters;
  view: View;
  /** Whether the list has the tabs that say its status. */
  tabs: boolean;
  productPrefix: string;
  topics: FilterSources['topics'];
  teams: FilterSources['teams'];
  tags?: FilterSources['tags'];
  agents: FilterSources['agents'];
  meId?: string;
  customerName?: string | undefined;
  /** How many tickets «Vencidos» and «En riesgo» would list; nothing until it is known. */
  slaCounts?: { readonly breached?: ColumnCount | undefined; readonly atRisk?: ColumnCount | undefined };
  /** The orders of the list, for the sheet: only where the page has no room for them in its head (a phone). */
  order?: { readonly sort: string; readonly options: readonly OrderOption[] } | undefined;
  /** The text search on, held by the page (ADR-0082 §5); `undefined` when there is none. */
  searchText?: string | undefined;
  /** ADR-0118 §10: the custom field catalog of the product, archived fields included (the active ones are offered). */
  customFields?: readonly CustomField[];
}>(), { tags: () => [], customerName: undefined, slaCounts: () => ({}), order: undefined, searchText: undefined, customFields: () => [] });
const emit = defineEmits<{ 'update:filters': [filters: Filters]; search: [text: string | undefined] }>();
const { t } = useI18n();

const typed = ref(props.filters.number ?? props.searchText ?? '');
const tooShort = ref(false);
// Two sources compared one by one: a change of another filter (a new `Filters`) leaves what is being typed alone.
watch([() => props.filters.number, () => props.searchText], ([number, text]) => (typed.value = number ?? text ?? ''));

const fields = useFilterFields(() => props);
/** The filter of «Más filtros» being set: it is on the line, open, though it has no value yet. */
const adding = ref<string>();
const onLine = computed(() => fields.value.filter((field) => field.place === 'line' || field.said.length > 0 || field.id === adding.value));
const active = computed(() => fields.value.filter((field) => field.said.length > 0).length);
const clearable = computed(() => hasFilters(props.filters, { tabs: props.tabs }) || props.searchText !== undefined);
const change = (filters: Filters): void => emit('update:filters', filters);

const pills = useTemplateRef<Array<{ $props: { field: FilterField }; open: (back: HTMLElement | null) => void; focus: () => void }>>('pills');
const more = useTemplateRef<{ focus: () => void }>('more');
const input = useTemplateRef<HTMLInputElement>('input');
const pillOf = (id: string) => pills.value?.find((pill) => pill.$props.field.id === id);

/** The menu closed and its button has the focus: the filter opens from there, and gives the focus back there. */
async function add(id: string): Promise<void> {
  const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  adding.value = id;
  await nextTick();
  pillOf(id)?.open(back);
}
/** A filter of «Más filtros» closed with no value leaves the line; if the focus went with it, it goes back to that menu. */
async function onClosed(field: FilterField): Promise<void> {
  if (adding.value !== field.id) return;
  adding.value = undefined;
  await nextTick();
  if (document.activeElement === null || document.activeElement === document.body) more.value?.focus();
}
/** The × goes with the value, so the focus moves first: to the button of the filter, or to «Más filtros» when the filter leaves the line. */
function clear(field: FilterField): void {
  if (field.place === 'line' && field.value.kind !== 'fixed') pillOf(field.id)?.focus();
  else more.value?.focus();
  change(field.without());
}

const SLA = ['breached', 'atRisk'] as const;
/** No clock runs on a discarded ticket, so the discarded list offers neither. */
const slaFilters = computed(() =>
  props.view === 'discarded'
    ? []
    : SLA.map((key) => {
        const count = props.slaCounts[key];
        return { key, on: props.filters[key] === true, label: t(`inbox.filters.${key}`), count: count === undefined ? undefined : count.capped ? t('inbox.kanban.capped', { count: count.count }) : String(count.count) };
      }),
);

/** Ends the text search, when one is on. */
const endTextSearch = (): void => {
  if (props.searchText !== undefined) emit('search', undefined);
};
function search(): void {
  const asked = searchOf(typed.value);
  tooShort.value = asked.kind === 'tooShort' || asked.kind === 'tooLong';
  switch (asked.kind) {
    case 'none':
      endTextSearch();
      return change(withNumber(props.filters, undefined, props.view));
    case 'number': // a Tasuke number, or the Zendesk number of an imported ticket (ADR-0078 §5): the exact path, in the address
      endTextSearch();
      return change(withNumber(props.filters, asked.number, props.view));
    case 'text': // ADR-0082 §5: the page searches; the text never becomes a filter
      emit('search', asked.text);
      if (props.filters.number !== undefined) change(withNumber(props.filters, undefined, props.view));
      return;
    case 'tooShort':
    case 'tooLong':
      return;
  }
}
/** The box emptied, with the search it holds, if any. */
function endSearch(): void {
  typed.value = '';
  tooShort.value = false;
  input.value?.focus();
  endTextSearch();
  if (props.filters.number !== undefined) change(withNumber(props.filters, undefined, props.view));
}

/** Every filter off; the order and the columns (not filters) stay. */
function clearAll(): void {
  endTextSearch();
  change(cleared(props.filters, props.view));
}

const sheet = ref(false);
</script>

<template>
  <section
    class="filters"
    :aria-label="t('inbox.filters.label')"
  >
    <div class="filters__line">
      <form
        class="filters__search"
        role="search"
        novalidate
        @submit.prevent="search"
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
        <label
          class="sr-only"
          for="filter-number"
        >{{ t('inbox.filters.number') }}</label>
        <input
          id="filter-number"
          ref="input"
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
          v-if="typed !== ''"
          class="filters__end"
          type="button"
          data-part="search-clear"
          :aria-label="t('inbox.filters.clearSearch')"
          @click="endSearch"
        >
          <UiIcon
            name="x"
            :size="14"
          />
        </button>
      </form>
      <button
        v-for="sla in slaFilters"
        :key="sla.key"
        type="button"
        class="filters__button filters__sla"
        :data-sla="sla.key"
        :aria-pressed="sla.on ? 'true' : 'false'"
        @click="change(withSla(filters, sla.key, !sla.on))"
      >
        <UiIcon
          class="filters__clock"
          name="clock"
          :size="16"
        />
        {{ sla.label }}
        <template v-if="sla.count !== undefined">
          <strong
            data-part="sla-count"
            aria-hidden="true"
          >{{ sla.count }}</strong>
          <span class="sr-only">{{ t('inbox.kanban.count', { count: sla.count }) }}</span>
        </template>
      </button>
      <button
        type="button"
        class="filters__button filters__toggle"
        data-part="toggle"
        aria-haspopup="dialog"
        @click="sheet = true"
      >
        <UiIcon
          name="funnel"
          :size="16"
        />
        {{ t('inbox.filters.toggle') }}
        <template v-if="active > 0">
          <strong
            data-part="toggle-count"
            aria-hidden="true"
          >{{ active }}</strong>
          <span class="sr-only">{{ t('inbox.filters.activeCount', { count: active }) }}</span>
        </template>
      </button>
      <div class="filters__more">
        <span
          v-if="slaFilters.length > 0"
          class="filters__divider"
          aria-hidden="true"
        />
        <FilterPill
          v-for="field in onLine"
          :key="field.id"
          ref="pills"
          :field="field"
          @change="change"
          @clear="clear(field)"
          @closed="onClosed(field)"
        />
        <MoreFilters
          ref="more"
          :fields="fields"
          @pick="add"
        />
        <UiButton
          v-if="clearable"
          class="filters__clear"
          variant="quiet"
          data-part="clear"
          @click="more?.focus(), clearAll()"
        >
          {{ t('inbox.filters.clearShort') }}
        </UiButton>
      </div>
    </div>
    <p
      v-if="tooShort"
      id="filter-number-error"
      class="filters__error"
      data-part="error"
    >{{ t('inbox.filters.searchTooShort', { prefix: productPrefix }) }}</p>
    <FilterSheet
      :open="sheet"
      :fields="fields"
      :clearable="clearable"
      :order="order"
      @change="change"
      @clear="(field) => change(field.without())"
      @clear-all="clearAll"
      @update:sort="(sort) => change({ ...filters, sort: sortOf(sort) ?? filters.sort })"
      @close="sheet = false"
    />
  </section>
</template>

<style scoped>
.filters {
  display: grid;
  gap: var(--space-2);
  padding: 0 var(--space-4) var(--space-3);
}

.filters__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

/* The filters are one with the line where they fit; where they do not, the whole of them goes at once. */
.filters__more {
  display: contents;
}

.filters__search {
  display: flex;
  align-items: center;
  flex: 0 1 15rem;
  min-width: 11.25rem;
  height: var(--control-height);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.filters__search:focus-within {
  outline: var(--focus-ring);
  outline-offset: 2px;
}

.filters__search:has([aria-invalid='true']) {
  background: var(--color-error-bg);
  border: 2px solid var(--color-error-line);
}

.filters__input {
  flex: 1;
  width: 100%; /* a text field's own width would set the minimum of the whole line: a phone is 320 px */
  min-width: 0;
  height: 100%;
  padding: 0;
  font: inherit;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  outline: none; /* the ring is the box's, which holds its two buttons too */
}

.filters__input::-webkit-search-cancel-button {
  display: none;
}

.filters__go,
.filters__end {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.125rem;
  height: 100%;
  padding: 0;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: calc(var(--radius-sm) - 1px);
  cursor: pointer;
}

.filters__end {
  width: 1.875rem;
}

.filters__go:hover,
.filters__end:hover {
  color: var(--color-ink);
}

.filters__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-height: var(--control-height);
  padding: 0 0.625rem;
  font: inherit;
  font-weight: 500;
  color: var(--color-ink);
  white-space: nowrap;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.filters__button:hover {
  background: var(--color-surface-sunken);
}

.filters__button[aria-pressed='true'] {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.filters__button strong {
  font-variant-numeric: tabular-nums;
}

.filters__sla[data-sla='breached'] .filters__clock {
  color: var(--color-error-line);
}

.filters__sla[data-sla='atRisk'] .filters__clock {
  color: var(--color-warning-line);
}

.filters__divider {
  width: 1px;
  height: 1.25rem;
  background: var(--color-line-strong);
  opacity: 0.5;
}

.filters__clear {
  min-height: var(--control-height);
  padding-inline: 0.625rem;
  border-radius: var(--radius-sm);
}

.filters__toggle {
  display: none;
}

.filters__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* Beside an open ticket: the search takes the line, and the filters wait behind «Filtros». */
@container queue (max-width: 62rem) {
  .filters__search {
    flex: 1 1 11.25rem;
  }

  .filters__more {
    display: none;
  }

  .filters__toggle {
    display: inline-flex;
  }
}

/* A phone: the search on its own line, the three buttons sharing the next one, each as tall as a tap. */
@container queue (max-width: 40rem) {
  .filters {
    padding-inline: var(--space-3);
  }

  .filters__search {
    flex: 1 1 100%;
    height: var(--tap);
  }

  .filters__input {
    font-size: 1rem; /* under 16 px a phone zooms into the field */
  }

  .filters__go,
  .filters__end {
    width: var(--tap);
  }

  .filters__button {
    flex: 1 1 auto;
    min-height: var(--tap);
    padding-inline: var(--space-2);
  }
}
</style>
