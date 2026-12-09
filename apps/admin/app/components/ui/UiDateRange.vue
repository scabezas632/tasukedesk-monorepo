<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';
import UiMenu from './UiMenu.vue';
import { addDays, addMonths, endOfWeek, monthOf, monthWeeks, pickDay, rangePosition, startOfWeek } from '../../utils/calendar';
import type { DayRange } from '../../utils/calendar';
import { dayOf } from '../../utils/date-range';
import { displayTimeZone, formatDate } from '../../utils/format';

/**
 * A range of calendar days (`YYYY-MM-DD`, both included) whose end is optional. The button says the range in words and opens a calendar over the page (a `UiMenu` layer, so no
 * table or card clips it): the first day picked is the start and the calendar stays open; a day on or after it is the end and the calendar closes («Listo» closes it with the start
 * alone). A day picked when the range has both ends starts a new one. What an open end means is the screen's (`openEnd`): it runs on with no end, or through today. It answers days
 * only: what a day means as instants is the caller's. The calendar is a grid of days (WAI-ARIA date picker): it opens on the start (else the end, else today) with the focus on that
 * day; the side arrows move a day, up and down a week, Home and End to the ends of the week, Page Up and Page Down a month (with Shift, a year); Escape closes it.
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
const monthId = `${id}-month`;
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const describedBy = computed(() => [props.error ? errorId : '', props.hint ? hintId : ''].filter(Boolean).join(' ') || undefined);

/** A day as written in the calendar is a calendar day, so it is put in words in UTC: no time zone moves it to the day before. */
const asDate = (day: string): Date => new Date(`${day}T00:00:00Z`);
const dayText = (day: string): string => formatDate(asDate(day).toISOString(), locale.value, 'UTC');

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

const status = computed((): string => {
  const { start, end } = props.modelValue;
  if (start !== undefined && end !== undefined) return t('common.dateRange.status.complete');
  if (start !== undefined) return t(props.openEnd === 'today' ? 'common.dateRange.status.today' : 'common.dateRange.status.onward');
  return t('common.dateRange.status.empty');
});

// The calendar. `focused` is the day that holds the focus in the grid (its only tab stop); the month shown is that day's.
const open = ref(false);
const todayDay = (): string => props.today ?? dayOf(Date.now(), displayTimeZone());
/** Today as the calendar marks it, read again each time it opens. */
const currentDay = ref(todayDay());
const focused = ref(currentDay.value);
const shownMonth = computed(() => monthOf(focused.value));
const weeks = computed(() => monthWeeks(shownMonth.value));
const blocked = (day: string): boolean => props.max !== undefined && day > props.max;
const nextBlocked = computed(() => props.max !== undefined && monthOf(addMonths(`${shownMonth.value}-01`, 1)) > monthOf(props.max));
const grid = useTemplateRef<HTMLElement>('grid');

const monthTitle = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(asDate(`${shownMonth.value}-01`)));
/** The heads of the columns, Monday first: a narrow name shown, the whole one for assistive technology. 1 January 2024 was a Monday. */
const weekdays = computed(() => {
  const narrow = new Intl.DateTimeFormat(locale.value, { weekday: 'narrow', timeZone: 'UTC' });
  const long = new Intl.DateTimeFormat(locale.value, { weekday: 'long', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, index) => {
    const date = asDate(addDays('2024-01-01', index));
    return { short: narrow.format(date), long: long.format(date) };
  });
});
const fullDate = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'full', timeZone: 'UTC' }));
const DAY_NAMES = { start: 'common.dateRange.dayStart', end: 'common.dateRange.dayEnd', single: 'common.dateRange.daySingle' } as const;
function dayName(day: string): string {
  const name = fullDate.value.format(asDate(day));
  const position = rangePosition(props.modelValue, day);
  return position === undefined || position === 'inside' ? name : t(DAY_NAMES[position], { day: name });
}
const cellClass = (day: string): string => `calendar__cell--${rangePosition(props.modelValue, day) ?? 'out'}`;

/** Opening starts on the start of the range, else its end, else today; never past `max`. */
function setOpen(value: boolean): void {
  if (value) {
    currentDay.value = todayDay();
    const first = props.modelValue.start ?? props.modelValue.end ?? currentDay.value;
    focused.value = blocked(first) && props.max !== undefined ? props.max : first;
  }
  open.value = value;
}

function pick(day: string, close: () => void): void {
  if (blocked(day)) return;
  const range = pickDay(props.modelValue, day);
  focused.value = day;
  emit('update:modelValue', range);
  if (range.start !== undefined && range.end !== undefined) close();
}

function clear(close: () => void): void {
  emit('update:modelValue', {});
  close();
}

const moveMonth = (months: number): void => void (focused.value = addMonths(focused.value, months));

const MOVES: Readonly<Record<string, (day: string, shift: boolean) => string>> = {
  ArrowLeft: (day) => addDays(day, -1),
  ArrowRight: (day) => addDays(day, 1),
  ArrowUp: (day) => addDays(day, -7),
  ArrowDown: (day) => addDays(day, 7),
  Home: startOfWeek,
  End: endOfWeek,
  PageUp: (day, shift) => addMonths(day, shift ? -12 : -1),
  PageDown: (day, shift) => addMonths(day, shift ? 12 : 1),
};

/** The keys of the grid are its own: they are stopped here, or the menu around it would move the focus to its buttons. */
async function onGridKey(event: KeyboardEvent): Promise<void> {
  const move = MOVES[event.key];
  if (move === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  focused.value = move(focused.value, event.shiftKey);
  await nextTick();
  grid.value?.querySelector<HTMLElement>(`[data-day="${focused.value}"]`)?.focus();
}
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
      :open="open"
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
      @update:open="setOpen"
    >
      <template #trigger>
        <UiIcon
          name="calendar"
          :size="16"
        />
        <span class="date-range__summary">{{ summary }}</span>
      </template>
      <template #default="{ close }">
        <div
          role="dialog"
          class="calendar"
          data-part="calendar"
          :aria-label="t('common.dateRange.dialog', { label })"
        >
          <div class="calendar__head">
            <UiButton
              variant="icon"
              data-part="calendar-previous"
              :aria-label="t('common.dateRange.previousMonth')"
              @click="moveMonth(-1)"
            >
              <UiIcon name="chevron-left" />
            </UiButton>
            <p
              :id="monthId"
              class="calendar__month"
              data-part="calendar-month"
              aria-live="polite"
            >
              {{ monthTitle }}
            </p>
            <UiButton
              variant="icon"
              data-part="calendar-next"
              :aria-label="t('common.dateRange.nextMonth')"
              :disabled="nextBlocked"
              @click="moveMonth(1)"
            >
              <UiIcon name="chevron-right" />
            </UiButton>
          </div>
          <table
            ref="grid"
            role="grid"
            class="calendar__grid"
            :aria-labelledby="monthId"
            data-menu-nested
            @keydown="onGridKey"
          >
            <thead>
              <tr role="row">
                <th
                  v-for="weekday in weekdays"
                  :key="weekday.long"
                  role="columnheader"
                  scope="col"
                  :abbr="weekday.long"
                >
                  {{ weekday.short }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="week in weeks"
                :key="week.find((day) => day !== null) ?? ''"
                role="row"
              >
                <td
                  v-for="(day, index) in week"
                  :key="day ?? `blank-${index}`"
                  role="gridcell"
                  class="calendar__cell"
                  :class="day === null ? undefined : cellClass(day)"
                  :aria-selected="day === null ? undefined : rangePosition(modelValue, day) !== undefined"
                >
                  <button
                    v-if="day !== null"
                    type="button"
                    class="calendar__day"
                    :data-day="day"
                    :data-calendar-focus="day === focused ? '' : undefined"
                    :tabindex="day === focused ? 0 : -1"
                    :aria-label="dayName(day)"
                    :aria-current="day === currentDay ? 'date' : undefined"
                    :aria-disabled="blocked(day) ? 'true' : undefined"
                    @click="pick(day, close)"
                  >
                    {{ Number(day.slice(8)) }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <div class="calendar__foot">
            <p
              class="calendar__status"
              data-part="calendar-status"
              aria-live="polite"
            >
              {{ status }}
            </p>
            <div class="calendar__actions">
              <UiButton
                v-if="clearable && picked"
                variant="quiet"
                data-part="calendar-clear"
                @click="clear(close)"
              >
                {{ t('common.dateRange.clear') }}
              </UiButton>
              <UiButton
                variant="secondary"
                data-part="calendar-done"
                @click="close()"
              >
                {{ t('common.dateRange.done') }}
              </UiButton>
            </div>
          </div>
        </div>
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

.date-range__summary::first-letter,
.calendar__month::first-letter {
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

.calendar {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  width: max-content;
}

.calendar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.calendar__month {
  font-weight: 600;
}

.calendar__grid {
  border-collapse: separate;
  border-spacing: 0 2px;
}

.calendar__grid th {
  padding-block: var(--space-1);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-ink-muted);
  text-align: center;
}

.calendar__cell {
  padding: 0;
  text-align: center;
}

/* The days of the range lie on one band; its ends are filled with the action. */
.calendar__cell--start,
.calendar__cell--inside,
.calendar__cell--end {
  background: var(--color-selected);
}

.calendar__cell--start {
  border-start-start-radius: var(--radius-md);
  border-end-start-radius: var(--radius-md);
}

.calendar__cell--end {
  border-start-end-radius: var(--radius-md);
  border-end-end-radius: var(--radius-md);
}

.calendar__day {
  width: var(--control-height);
  height: var(--control-height);
  padding: 0;
  font: inherit;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.calendar__day:hover {
  background: var(--color-surface-sunken);
}

.calendar__cell--start .calendar__day,
.calendar__cell--end .calendar__day,
.calendar__cell--single .calendar__day {
  font-weight: 600;
  color: var(--color-action-ink);
  background: var(--color-action);
}

.calendar__day[aria-current='date'] {
  box-shadow: inset 0 0 0 1px var(--color-ink);
}

.calendar__day[aria-disabled='true'] {
  color: var(--color-ink-muted);
  text-decoration: line-through;
  cursor: not-allowed;
}

.calendar__day[aria-disabled='true']:hover {
  background: transparent;
}

.calendar__foot {
  display: grid;
  gap: var(--space-2);
}

.calendar__status {
  max-width: 18rem;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.calendar__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
