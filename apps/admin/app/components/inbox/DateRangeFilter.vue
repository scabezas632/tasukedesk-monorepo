<script setup lang="ts">
/**
 * ADR-0128 §4: a range of days of the inbox («Creado», «Resuelto»), both days included, picked on a calendar whose end is optional (a start alone is every day from it on). It
 * shows the instants it gets as the days they cover in the zone the panel shows dates in, and answers the range picked as instants: the start of its first day, and the start of
 * the day after its last one. The calendar never makes a range that ends before it starts.
 */
import { computed } from 'vue';
import UiDateRange from '../ui/UiDateRange.vue';
import type { DayRange } from '../../utils/calendar';
import { daysOfRange, rangeOfDays } from '../../utils/date-range';
import { displayTimeZone } from '../../utils/format';

const props = defineProps<{ name: string; label: string; from?: string | undefined; to?: string | undefined }>();
const emit = defineEmits<{ 'update:range': [range: { from?: string; to?: string }] }>();

const days = computed((): DayRange => {
  const { from, to } = daysOfRange(props.from, props.to, displayTimeZone());
  return { ...(from === undefined ? {} : { start: from }), ...(to === undefined ? {} : { end: to }) };
});

const pick = (range: DayRange): void => emit('update:range', rangeOfDays(range.start, range.end, displayTimeZone()));
</script>

<template>
  <UiDateRange
    :model-value="days"
    :label="label"
    hide-label
    :part="`range-${name}`"
    @update:model-value="pick"
  />
</template>
