<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CustomField } from '@tasuke/sdk';
import { MAX_CLAUSE_VALUE, MAX_FILTER_VALUES } from '../../utils/ticket-query';
import type { CustomFieldClause } from '../../utils/ticket-query';
import { withFieldClauses } from '../../utils/inbox-custom-fields';
import UiMultiSelect from '../ui/UiMultiSelect.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0118 §10, Q9: the filter by custom field value of the inbox, one more control of the filter bar: the agent picks a field of the product, then its value by type: one
 * option of a SELECT or yes/no of a CHECKBOX («is»), any of the options of a MULTI_SELECT («includes»), or from and to of a NUMBER or a DATE. Every change is the new list of
 * clauses (`update:clauses`); a field's clauses are replaced as a whole, the other fields' stay. The bar shows each clause as a chip; the API checks them again.
 */
const props = defineProps<{
  /** The fields a filter can take (`filterableFields`), in form order. */
  fields: readonly CustomField[];
  clauses: readonly CustomFieldClause[];
}>();
const emit = defineEmits<{ 'update:clauses': [clauses: CustomFieldClause[]] }>();
const { t } = useI18n();

/** The field being set: the first one with a clause when the bar opens, so what is on can be changed; none until the agent picks one. */
const picked = ref<string>(props.clauses.find((clause) => props.fields.some((field) => field.id === clause.fieldId))?.fieldId ?? '');
watch(
  () => props.fields,
  (fields) => {
    if (picked.value !== '' && !fields.some((field) => field.id === picked.value)) picked.value = '';
  },
);
const field = computed(() => props.fields.find((candidate) => candidate.id === picked.value));
const own = computed(() => props.clauses.filter((clause) => clause.fieldId === picked.value));
const valueOf = (op: CustomFieldClause['op']): string => own.value.find((clause) => clause.op === op)?.value ?? '';

const set = (next: readonly CustomFieldClause[]): void => emit('update:clauses', withFieldClauses(props.clauses, picked.value, next));
/** «is»: one value, or the field's filter off for the empty choice. */
const setSingle = (value: string): void => set(value === '' ? [] : [{ fieldId: picked.value, op: 'is', value }]);
/** «includes»: one clause per option chosen. */
const setMany = (values: readonly string[]): void => set(values.map((value) => ({ fieldId: picked.value, op: 'includes', value })));
/** A bound of the range: the other one stays; an empty input takes that bound off. */
function setBound(op: 'gte' | 'lte', typed: string): void {
  const bounds = { gte: valueOf('gte'), lte: valueOf('lte'), [op]: typed.trim().slice(0, MAX_CLAUSE_VALUE) };
  set((['gte', 'lte'] as const).flatMap((side) => (bounds[side] === '' ? [] : [{ fieldId: picked.value, op: side, value: bounds[side] }])));
}

const options = computed(() => (field.value?.type === 'CHECKBOX' ? [{ value: 'true', label: t('tickets.customFields.yes') }, { value: 'false', label: t('tickets.customFields.no') }] : (field.value?.options ?? []).map((option) => ({ value: option.value, label: option.label }))));
const isRange = computed(() => field.value?.type === 'NUMBER' || field.value?.type === 'DATE');
const inputType = computed(() => (field.value?.type === 'DATE' ? 'date' : 'number'));
</script>

<template>
  <div
    class="field-filter"
    data-part="custom-field-filter"
  >
    <UiSelect
      id="filter-field"
      compact
      hide-label
      :label="t('inbox.filters.field')"
      :placeholder="t('inbox.filters.fieldAll')"
      :model-value="picked"
      :options="fields.map((candidate) => ({ value: candidate.id, label: candidate.label }))"
      @update:model-value="picked = $event"
    />
    <template v-if="field !== undefined">
      <UiMultiSelect
        v-if="field.type === 'MULTI_SELECT'"
        id="filter-field-options"
        :label="field.label"
        :placeholder="t('inbox.filters.fieldAny')"
        :model-value="own.map((clause) => clause.value)"
        :options="options"
        :max="MAX_FILTER_VALUES"
        @update:model-value="setMany"
      />
      <div
        v-else-if="isRange"
        class="field-filter__range"
        data-part="custom-field-range"
      >
        <label
          class="field-filter__bound"
          for="filter-field-from"
        >
          <span>{{ t('inbox.filters.fieldFrom') }}</span>
          <input
            id="filter-field-from"
            class="field-filter__input"
            :type="inputType"
            :value="valueOf('gte')"
            :aria-label="t('inbox.filters.fieldFromLabel', { field: field.label })"
            @change="setBound('gte', ($event.target as HTMLInputElement).value)"
          >
        </label>
        <label
          class="field-filter__bound"
          for="filter-field-to"
        >
          <span>{{ t('inbox.filters.fieldTo') }}</span>
          <input
            id="filter-field-to"
            class="field-filter__input"
            :type="inputType"
            :value="valueOf('lte')"
            :aria-label="t('inbox.filters.fieldToLabel', { field: field.label })"
            @change="setBound('lte', ($event.target as HTMLInputElement).value)"
          >
        </label>
      </div>
      <UiSelect
        v-else
        id="filter-field-value"
        compact
        hide-label
        :label="t('inbox.filters.fieldValue', { field: field.label })"
        :placeholder="t('inbox.filters.fieldAny')"
        :model-value="valueOf('is')"
        :options="options"
        @update:model-value="setSingle"
      />
    </template>
  </div>
</template>

<style scoped>
.field-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.field-filter__range {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.field-filter__bound {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.field-filter__input {
  width: 9rem;
  min-height: 2rem;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-ink);
  font: inherit;
}
</style>
