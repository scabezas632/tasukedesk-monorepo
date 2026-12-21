<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import UiIcon from './UiIcon.vue';
import UiMenu from './UiMenu.vue';
import UiRangeCalendar from './UiRangeCalendar.vue';
import type { DayRange } from '../../utils/calendar';
import { formatDate } from '../../utils/format';

/**
 * A range of calendar days (`YYYY-MM-DD`, both included) whose end is optional. The button says the range in words and opens the calendar that picks it (`UiRangeCalendar`) over the page (a
 * `UiMenu` layer, so no table or card clips it), the focus on the day it starts on; the calendar closes when it is done, or with Escape. What an open end means is the screen's (`openEnd`):
 * it runs on with no end, or through today. It answers days only: what a day means as instants is the caller's.
 */
const props = withDefaults(
  defineProps<{
    label: string;
    modelValue: DayRange;
    /** What a start with no end means: the range runs on with no end (`onward`, the inbox) or through today (`today`, a report). Said on the button and in the calendar. */
    openEnd?: 'onward' | 'today';
    /** Whether «Limpiar» may empty the range: a report always has a start. */
    clearable?: boolean;
    /** The label goes on the button instead of above it (a bar of filters): the label alone while nothing is picked, then «label: range». */
    hideLabel?: boolean;
    /** The last day that may be picked; none, any day. */
    max?: string;
    /** Today, marked in the calendar and where it opens with nothing picked. By default, today in the zone the panel shows dates in. */
    today?: string;
    error?: string;
    hint?: string;
    /** The `data-part` of the field. */
    part?: string;
  }>(),
  { openEnd: 'onward', clearable: true, hideLabel: false, max: undefined, today: undefined, error: undefined, hint: undefined, part: 'date-range' },
);
const emit = defineEmits<{ 'update:modelValue': [range: DayRange] }>();
const { t, locale } = useI18n();

const id = useId();
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const describedBy = computed(() => [props.error ? errorId : '', props.hint ? hintId : ''].filter(Boolean).join(' ') || undefined);

/** A day as written in the calendar is a calendar day, so it is put in words in UTC: no time zone moves it to the day before. */
const dayText = (day: string): string => formatDate(new Date(`${day}T00:00:00Z`).toISOString(), locale.value, 'UTC');

const rangeText = computed((): string => {
  const { start, end } = props.modelValue;
  if (start !== undefined && end !== undefined) return start === end ? dayText(start) : t('common.dateRange.between', { start: dayText(start), end: dayText(end) });
  if (start !== undefined) return t(props.openEnd === 'today' ? 'common.dateRange.toToday' : 'common.dateRange.since', { start: dayText(start) });
  if (end !== undefined) return t('common.dateRange.until', { end: dayText(end) });
  return '';
});
const picked = computed(() => rangeText.value !== '');
/** What the button says: the range in words; in a bar, the label alone while nothing is picked, then the label and the range. */
const summary = computed((): string => {
  if (props.hideLabel) return picked.value ? t('common.selectedOne', { label: props.label, value: rangeText.value }) : props.label;
  return picked.value ? rangeText.value : t('common.dateRange.any');
});
const buttonName = computed(() => (props.hideLabel ? summary.value : t('common.selectedOne', { label: props.label, value: summary.value })));

const open = ref(false);
</script>

<template>
  <div
    class="date-range"
    :data-part="part"
  >
    <span
      v-if="!hideLabel"
      class="date-range__label"
      data-part="date-range-label"
    >{{ label }}</span>
    <UiMenu
      v-model:open="open"
      :label="buttonName"
      variant="secondary"
      haspopup="dialog"
      layer
      align="start"
      focus-on-open
      focus-target="[data-calendar-focus]"
      part="date-range-trigger"
      :trigger-class="error ? 'date-range__trigger date-range__trigger--invalid' : 'date-range__trigger'"
      panel-class="date-range__panel"
      :described-by="describedBy"
    >
      <template #trigger>
        <UiIcon
          name="calendar"
          :size="16"
        />
        <span class="date-range__summary">{{ summary }}</span>
      </template>
      <template #default="{ close }">
        <UiRangeCalendar
          :label="label"
          :model-value="modelValue"
          :open-end="openEnd"
          :clearable="clearable"
          :max="max"
          :today="today"
          @update:model-value="emit('update:modelValue', $event)"
          @done="close()"
        />
      </template>
    </UiMenu>
    <p
      v-if="hint"
      :id="hintId"
      class="date-range__hint"
    >
      {{ hint }}
    </p>
    <p
      v-if="error"
      :id="errorId"
      class="date-range__error"
      data-part="error"
    >
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.date-range {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.date-range__label {
  display: flex;
  align-items: center;
  min-height: 1.5rem;
  font-size: var(--text-sm);
  font-weight: 600;
}

/* A `.btn` is a column flexbox: the icon and the words go in a row, at the start. */
.date-range :deep(.date-range__trigger) {
  flex-direction: row;
  justify-content: flex-start;
  gap: var(--space-2);
  min-height: var(--control-height);
  max-width: 100%;
  padding: 0 var(--space-3) 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.date-range :deep(.date-range__trigger[aria-expanded='true']) {
  border-color: var(--color-ink);
}

.date-range :deep(.date-range__trigger--invalid) {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

/* The words of a range are lower case so they read on after a label («Creado: desde 1 dic 2026»); alone on the button, the first one is a capital. */
.date-range__summary {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.date-range__summary::first-letter {
  text-transform: uppercase;
}

.date-range__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.date-range__error {
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
