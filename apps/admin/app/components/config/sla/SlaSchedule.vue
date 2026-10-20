<script setup lang="ts">
import { useId } from 'vue';
import { nextInterval, WEEKDAYS } from '../../../utils/sla';
import type { IntervalInput, SlaErrors, Weekday } from '../../../utils/sla';
import UiButton from '../../ui/UiButton.vue';

/**
 * The opening hours of each weekday (ADR-0058 §2): zero or more intervals of local `HH:MM` times, `24:00` allowed as the end of a day. A day without intervals is closed.
 * One fieldset per weekday; `error` is what the API or the form says of the whole schedule, `errors` what the form says of one day.
 */
const props = defineProps<{ schedule: Readonly<Record<Weekday, readonly IntervalInput[]>>; errors: SlaErrors; error?: string | undefined }>();
const emit = defineEmits<{ 'update:schedule': [value: Record<Weekday, IntervalInput[]>] }>();
const { t } = useI18n();
const id = useId();
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const dayErrorId = (day: Weekday): string => `${id}-${day}-error`;

const copy = (): Record<Weekday, IntervalInput[]> => Object.fromEntries(WEEKDAYS.map((day) => [day, props.schedule[day].map((interval) => ({ ...interval }))])) as Record<Weekday, IntervalInput[]>;
function edit(change: (schedule: Record<Weekday, IntervalInput[]>) => void): void {
  const next = copy();
  change(next);
  emit('update:schedule', next);
}
const set = (day: Weekday, index: number, part: keyof IntervalInput, event: Event): void =>
  edit((next) => {
    const interval = next[day][index];
    if (interval !== undefined) interval[part] = (event.target as HTMLInputElement).value;
  });
/** A new interval is one the API takes (`nextInterval`); a day that already runs until 24:00 has no room for one. */
const add = (day: Weekday): void =>
  edit((next) => {
    const proposed = nextInterval(next[day]);
    if (proposed !== undefined) next[day].push(proposed);
  });
const full = (day: Weekday): boolean => nextInterval(props.schedule[day]) === undefined;
const remove = (day: Weekday, index: number): void => edit((next) => void next[day].splice(index, 1));
const dayLabel = (day: Weekday): string => t(`config.sla.weekday.${day}`);
const dayError = (day: Weekday): string | undefined => {
  const key = props.errors[`weeklySchedule.${day}`];
  return key === undefined ? undefined : t(key);
};
const describedBy = (day: Weekday): string => [dayError(day) === undefined ? '' : dayErrorId(day), props.error === undefined ? '' : errorId, hintId].filter(Boolean).join(' ');
</script>

<template>
  <div
    class="schedule"
    data-part="sla-schedule"
    role="group"
    :aria-labelledby="`${id}-title`"
    :aria-invalid="error ? 'true' : undefined"
    :aria-describedby="error ? errorId : undefined"
  >
    <h4
      :id="`${id}-title`"
      class="schedule__title"
    >
      {{ t('config.sla.calendar.schedule') }}
    </h4>
    <p
      :id="hintId"
      class="schedule__hint"
    >
      {{ t('config.sla.calendar.scheduleHint') }}
    </p>
    <p
      v-if="error"
      :id="errorId"
      class="schedule__error"
      data-part="sla-error-weeklySchedule"
    >
      {{ error }}
    </p>
    <fieldset
      v-for="day in WEEKDAYS"
      :key="day"
      class="schedule__day"
      :data-part="`sla-day-${day}`"
    >
      <legend class="schedule__legend">
        {{ dayLabel(day) }}
      </legend>
      <p
        v-if="schedule[day].length === 0"
        class="schedule__closed"
      >
        {{ t('config.sla.calendar.closed') }}
      </p>
      <div
        v-for="(interval, index) in schedule[day]"
        :key="index"
        class="schedule__interval"
        data-part="sla-interval"
      >
        <label class="schedule__time">
          <span aria-hidden="true">{{ t('config.sla.calendar.from') }}</span>
          <input
            class="schedule__control"
            type="text"
            inputmode="numeric"
            placeholder="09:00"
            maxlength="5"
            :value="interval.start"
            :aria-label="t('config.sla.calendar.intervalStart', { day: dayLabel(day), n: index + 1 })"
            :aria-invalid="dayError(day) || error ? 'true' : undefined"
            :aria-describedby="describedBy(day)"
            @input="set(day, index, 'start', $event)"
          >
        </label>
        <label class="schedule__time">
          <span aria-hidden="true">{{ t('config.sla.calendar.to') }}</span>
          <input
            class="schedule__control"
            type="text"
            inputmode="numeric"
            placeholder="18:00"
            maxlength="5"
            :value="interval.end"
            :aria-label="t('config.sla.calendar.intervalEnd', { day: dayLabel(day), n: index + 1 })"
            :aria-invalid="dayError(day) || error ? 'true' : undefined"
            :aria-describedby="describedBy(day)"
            @input="set(day, index, 'end', $event)"
          >
        </label>
        <button
          type="button"
          class="schedule__remove"
          :aria-label="t('config.sla.calendar.removeInterval', { day: dayLabel(day), n: index + 1 })"
          @click="remove(day, index)"
        >
          {{ t('config.sla.calendar.remove') }}
        </button>
      </div>
      <p
        v-if="dayError(day)"
        :id="dayErrorId(day)"
        class="schedule__error"
      >
        {{ dayError(day) }}
      </p>
      <UiButton
        type="button"
        variant="quiet"
        :blocked="full(day)"
        :aria-label="t('config.sla.calendar.addIntervalTo', { day: dayLabel(day) })"
        :aria-describedby="full(day) ? `${id}-${day}-full` : undefined"
        @click="add(day)"
      >
        {{ t('config.sla.calendar.addInterval') }}
      </UiButton>
      <p
        v-if="full(day)"
        :id="`${id}-${day}-full`"
        class="schedule__hint"
      >
        {{ t('config.sla.calendar.dayFull') }}
      </p>
    </fieldset>
  </div>
</template>

<style scoped>
.schedule {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.schedule__title {
  margin: 0;
  font-size: var(--text-base);
}

.schedule__hint,
.schedule__closed {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.schedule__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.schedule__day {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
  margin: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.schedule__legend {
  padding-inline: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
}

.schedule__interval {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.schedule__time {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.schedule__control {
  width: 5rem;
  min-height: var(--tap);
  padding: var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  color: var(--color-ink);
}

.schedule__control[aria-invalid='true'] {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.schedule__remove {
  min-height: var(--tap);
  padding-inline: var(--space-2);
  background: none;
  border: 0;
  color: var(--color-ink-muted);
  text-decoration: underline;
  cursor: pointer;
}
</style>
