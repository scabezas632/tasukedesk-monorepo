<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import type { FilterField } from '../../composables/useFilterFields';
import type { OrderOption } from '../../utils/column-order';
import { countWords } from '../../utils/escalation-counts';
import { isEscalationSort } from '../../utils/escalation-order';
import { isFiltered, onlyState, withoutFilter } from '../../utils/escalation-query';
import type { EscalationFilters, EscalationScreen, EscalationSlaFilter } from '../../utils/escalation-query';
import type { ColumnCount } from '../../utils/kanban';
import FilterPill from '../inbox/FilterPill.vue';
import FilterSheet from '../inbox/FilterSheet.vue';
import QueueFilterButton from '../queue/QueueFilterButton.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * ADR-0161 §4: the filters of an escalation screen on one line, as the inbox has them (`InboxFilters`): «Vencidas» and «En riesgo» with how many each lists, one at a time since no escalation is both; then
 * whose they are: in a team's queue «Asignadas a mí» and the team, in «Mis derivaciones» its views, «Asignadas a mí» or «Derivé yo». An old address of the closed ones, which no tab says, shows as a filter to take
 * off. On a phone what is not an SLA waits behind «Filtros», in a sheet, with the order of the list. It holds no filter of its own: each change is a new `EscalationFilters`.
 */
const props = withDefaults(
  defineProps<{
    screen: EscalationScreen;
    filters: EscalationFilters;
    /** Whether the list has the tabs that say its state: the board shows every one. */
    tabs: boolean;
    /** The teams of the queue; with only one there is nothing to choose. */
    teams?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    slaCounts?: { readonly breached?: ColumnCount | undefined; readonly atRisk?: ColumnCount | undefined };
    /** The orders of the list, for the sheet: only where the page has no room for them in its head (a phone). */
    order?: { readonly sort: string; readonly options: readonly OrderOption[] } | undefined;
  }>(),
  { teams: () => [], slaCounts: () => ({}), order: undefined },
);
const emit = defineEmits<{ 'update:filters': [filters: EscalationFilters] }>();
const { t } = useI18n();

type Key = 'sla' | 'teamId' | 'assignee' | 'scope' | 'sort';
/** The filters with one of them changed; one that is off is absent. */
const having = <K extends Key>(key: K, value: EscalationFilters[K] | undefined): EscalationFilters => {
  const others = withoutFilter(props.filters, key);
  return value === undefined ? others : { ...others, [key]: value };
};
const change = (filters: EscalationFilters): void => emit('update:filters', filters);

const SLA: readonly EscalationSlaFilter[] = ['breached', 'atRisk'];
const slaFilters = computed(() => SLA.map((key) => ({ key, on: props.filters.sla === key, label: t(`escalations.filters.${key}`), ...countWords(props.slaCounts[key], t) })));

/** Whose they are: a button each on the line, one choice in the sheet. */
const mine = computed(() => {
  const { assignee, scope } = props.filters;
  if (props.screen === 'queue') {
    return { id: 'assignee', label: t('escalations.table.holder'), chosen: assignee, choices: [{ value: 'me', label: t('escalations.filters.assignedToMe') }], having: (value?: string) => having('assignee', value === 'me' ? value : undefined) };
  }
  const choices = [
    { value: 'assigned', label: t('escalations.filters.assignedToMe') },
    { value: 'opened', label: t('escalations.filters.openedByMe') },
  ];
  return { id: 'scope', label: t('escalations.filters.view'), chosen: scope, choices, having: (value?: string) => having('scope', value === 'assigned' || value === 'opened' ? value : undefined) };
});

/** The filters that open their choices, the ones on the line. */
const pills = computed((): FilterField<EscalationFilters>[] => {
  const { teamId, state } = props.filters;
  const fields: FilterField<EscalationFilters>[] = [];
  if (props.screen === 'queue' && props.teams.length > 1) {
    const label = t('escalations.filters.team');
    const chosen = props.teams.find((team) => team.id === teamId);
    const choices = props.teams.map((team) => ({ value: team.id, label: team.name }));
    fields.push({ id: 'team', place: 'line', label, name: label, said: chosen === undefined ? [] : [chosen.name], value: { kind: 'one', choices, chosen: chosen?.id, set: (value) => having('teamId', value) }, without: () => having('teamId', undefined) });
  }
  if (props.tabs && state === 'closed') {
    const label = t('escalations.filters.state');
    fields.push({ id: 'state', place: 'line', label, name: label, said: [t('escalations.tabs.closed')], value: { kind: 'fixed' }, without: () => ({ ...props.filters, state: 'open' }) });
  }
  return fields;
});
const sheetFields = computed((): FilterField<EscalationFilters>[] => {
  const { id, label, chosen, choices, having: set } = mine.value;
  return [{ id, place: 'line', label, name: label, said: choices.filter((choice) => choice.value === chosen).map((choice) => choice.label), value: { kind: 'one', choices, chosen, set }, without: () => set() }, ...pills.value];
});
const active = computed(() => sheetFields.value.filter((field) => field.said.length > 0).length);
const clearable = computed(() => isFiltered(props.tabs ? props.filters : { ...props.filters, state: 'open' }));

/** The × and «Limpiar» go with what they take off, so the focus moves first: to the button of that filter, or to the first of the line. */
const line = useTemplateRef<HTMLElement>('line');
const focusOn = (selector: string): void => line.value?.querySelector<HTMLElement>(selector)?.focus();
function clear(field: FilterField<EscalationFilters>): void {
  focusOn(field.value.kind === 'fixed' ? '[data-sla]' : `[data-filter="${field.id}"] [data-part="filter-trigger"]`);
  change(field.without());
}
function clearAll(): void {
  focusOn('[data-sla]');
  change(onlyState(props.filters));
}

const sheet = ref(false);
</script>

<template>
  <section
    class="filters"
    :aria-label="t('escalations.filters.label')"
  >
    <div
      ref="line"
      class="filters__line"
    >
      <QueueFilterButton
        v-for="sla in slaFilters"
        :key="sla.key"
        :data-sla="sla.key"
        icon="clock"
        :tone="sla.key"
        :label="sla.label"
        :count="sla.count"
        :said="sla.said"
        count-part="sla-count"
        :pressed="sla.on"
        @click="change(having('sla', sla.on ? undefined : sla.key))"
      />
      <QueueFilterButton
        class="filters__toggle"
        data-part="toggle"
        aria-haspopup="dialog"
        icon="funnel"
        :label="t('inbox.filters.toggle')"
        :count="active > 0 ? String(active) : undefined"
        :said="t('inbox.filters.activeCount', { count: active }, active)"
        count-part="toggle-count"
        @click="sheet = true"
      />
      <div class="filters__more">
        <span
          class="filters__divider"
          aria-hidden="true"
        />
        <QueueFilterButton
          v-for="choice in mine.choices"
          :key="choice.value"
          :data-mine="choice.value"
          :label="choice.label"
          :pressed="choice.value === mine.chosen"
          @click="change(mine.having(choice.value === mine.chosen ? undefined : choice.value))"
        />
        <FilterPill
          v-for="field in pills"
          :key="field.id"
          :field="field"
          @change="change"
          @clear="clear(field)"
        />
        <UiButton
          v-if="clearable"
          class="filters__clear"
          variant="quiet"
          data-part="clear"
          @click="clearAll()"
        >
          {{ t('inbox.filters.clearShort') }}
        </UiButton>
      </div>
    </div>
    <FilterSheet
      :open="sheet"
      :fields="sheetFields"
      :clearable="clearable"
      :order="order"
      :show="t('escalations.filters.show')"
      @change="change"
      @clear="(field) => change(field.without())"
      @clear-all="change(onlyState(filters))"
      @update:sort="(sort) => change(having('sort', isEscalationSort(sort) ? sort : undefined))"
      @close="sheet = false"
    />
  </section>
</template>

<style scoped>
.filters {
  padding: 0 var(--space-4) var(--space-3);
}

.filters__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

/* The filters are one with the line where they fit; on a phone the whole of them goes at once. */
.filters__more {
  display: contents;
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

.filters__line > .filters__toggle {
  display: none;
}

/* A phone: the three buttons share the line, each as tall as a tap. */
@container queue (max-width: 40rem) {
  .filters {
    padding-inline: var(--space-3);
  }

  .filters__more {
    display: none;
  }

  .filters__line > .filters__toggle {
    display: inline-flex;
  }
}
</style>
