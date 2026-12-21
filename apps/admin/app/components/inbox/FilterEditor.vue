<script setup lang="ts" generic="F = Filters">
import type { FilterField } from '../../composables/useFilterFields';
import { MAX_CLAUSE_VALUE, MAX_FILTER_VALUES } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiRangeCalendar from '../ui/UiRangeCalendar.vue';
import ChoiceList from './ChoiceList.vue';

/**
 * What chooses the value of one filter, whatever it takes: any of several choices, one of them, a range of days on a calendar, or from and to. It is the same under the button of the line and in the
 * sheet of a phone. Each change is the whole new filters (`change`); `done` says there is nothing left to choose (one choice, the last day), for a panel that closes then.
 */
const props = withDefaults(defineProps<{ field: FilterField<F>; hideName?: boolean }>(), { hideName: false });
const emit = defineEmits<{ change: [filters: F]; done: [] }>();
const { t } = useI18n();

function chooseOne(value: string | undefined): void {
  if (props.field.value.kind !== 'one' || value === undefined) return;
  emit('change', props.field.value.set(value));
  emit('done');
}
function setBound(end: 'from' | 'to', event: Event): void {
  if (props.field.value.kind !== 'bounds') return;
  const { from, to, set } = props.field.value;
  emit('change', set({ from, to, [end]: (event.target as HTMLInputElement).value.trim().slice(0, MAX_CLAUSE_VALUE) }));
}
</script>

<template>
  <div
    v-if="field.value.kind === 'many'"
    class="editor"
  >
    <ChoiceList
      class="editor__choices"
      :label="field.name"
      :hide-label="hideName"
      :choices="field.value.choices"
      :chosen="field.value.chosen"
      :max="MAX_FILTER_VALUES"
      @update:chosen="emit('change', field.value.set($event))"
    />
    <div
      v-if="field.value.subtopics !== undefined"
      class="editor__foot"
      data-part="subtopics"
    >
      <UiCheckbox
        :label="t('inbox.filters.subtopics')"
        :model-value="field.value.subtopics.on"
        @update:model-value="emit('change', field.value.subtopics.set($event))"
      />
    </div>
  </div>
  <div
    v-else-if="field.value.kind === 'one'"
    class="editor"
  >
    <ChoiceList
      class="editor__choices"
      single
      :label="field.name"
      :hide-label="hideName"
      :choices="field.value.choices"
      :chosen="field.value.chosen === undefined ? [] : [field.value.chosen]"
      @update:chosen="chooseOne($event[0])"
    />
  </div>
  <UiRangeCalendar
    v-else-if="field.value.kind === 'days'"
    role="group"
    :label="field.name"
    :model-value="field.value.days"
    @update:model-value="emit('change', field.value.set($event))"
    @done="emit('done')"
  />
  <div
    v-else-if="field.value.kind === 'bounds'"
    class="editor editor--bounds"
    role="group"
    :aria-label="field.name"
  >
    <label
      v-for="end in (['from', 'to'] as const)"
      :key="end"
      class="editor__bound"
    >
      <span>{{ t(end === 'from' ? 'inbox.filters.fieldFrom' : 'inbox.filters.fieldTo') }}</span>
      <input
        class="editor__input"
        :type="field.value.input"
        :value="field.value[end]"
        :data-part="`bound-${end}`"
        :aria-label="t(end === 'from' ? 'inbox.filters.fieldFromLabel' : 'inbox.filters.fieldToLabel', { field: field.name })"
        @change="setBound(end, $event)"
      >
    </label>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  padding: var(--space-2);
}

.editor__choices {
  max-height: 20rem;
  overflow-y: auto;
}

.editor__foot {
  margin-top: var(--space-1);
  padding: var(--space-1) var(--space-2) 0;
  border-top: 1px solid var(--color-line);
}

.editor--bounds {
  gap: var(--space-2);
  padding: var(--space-3);
}

.editor__bound {
  display: grid;
  grid-template-columns: 3rem minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
}

.editor__input {
  min-width: 0;
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font: inherit;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
