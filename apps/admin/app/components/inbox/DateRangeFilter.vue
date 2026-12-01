<script setup lang="ts">
/**
 * ADR-0128 §4: a range of days of the inbox («Creado», «Resuelto»), both days included. It shows the instants it gets as the days they cover in the zone the panel shows
 * dates in, and answers the end that changed as an instant: the start of the day picked, or of the day after the last one. The other end goes back as it came.
 */
import { computed } from 'vue';
import { daysOfRange, rangeOfDays } from '../../utils/date-range';
import { displayTimeZone } from '../../utils/format';

const props = defineProps<{ name: string; label: string; from?: string | undefined; to?: string | undefined }>();
const emit = defineEmits<{ 'update:range': [range: { from?: string; to?: string }] }>();
const { t } = useI18n();

const days = computed(() => daysOfRange(props.from, props.to, displayTimeZone()));

function pick(end: 'from' | 'to', event: Event): void {
  const day = (event.target as HTMLInputElement).value;
  const picked = end === 'from' ? rangeOfDays(day, undefined, displayTimeZone()).from : rangeOfDays(undefined, day, displayTimeZone()).to;
  const other = end === 'from' ? props.to : props.from;
  // A day that crosses the other end would make a range that ends before it starts, which the API refuses: the other end goes.
  const crosses = picked !== undefined && other !== undefined && (end === 'from' ? Date.parse(other) <= Date.parse(picked) : Date.parse(picked) <= Date.parse(other));
  const kept = crosses ? undefined : other;
  const range = { [end]: picked, [end === 'from' ? 'to' : 'from']: kept };
  emit('update:range', Object.fromEntries(Object.entries(range).filter(([, value]) => value !== undefined)) as { from?: string; to?: string });
}
</script>

<template>
  <fieldset
    class="range"
    :data-part="`range-${name}`"
  >
    <legend class="range__legend">
      {{ label }}
    </legend>
    <label
      class="range__label"
      :for="`filter-${name}-from`"
    >{{ t('inbox.filters.rangeFrom') }}</label>
    <input
      :id="`filter-${name}-from`"
      class="range__control"
      type="date"
      data-end="from"
      :value="days.from ?? ''"
      :max="days.to"
      @change="pick('from', $event)"
    >
    <label
      class="range__label"
      :for="`filter-${name}-to`"
    >{{ t('inbox.filters.rangeTo') }}</label>
    <input
      :id="`filter-${name}-to`"
      class="range__control"
      type="date"
      data-end="to"
      :value="days.to ?? ''"
      :min="days.from"
      @change="pick('to', $event)"
    >
  </fieldset>
</template>

<style scoped>
.range {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.range__legend {
  float: left;
  margin-inline-end: var(--space-2);
  padding: 0;
  font-weight: 600;
}

.range__label {
  color: var(--color-ink-muted);
}

.range__control {
  min-height: 2rem;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: inherit;
  font: inherit;
}
</style>
