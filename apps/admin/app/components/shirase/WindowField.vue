<script setup lang="ts">
import { computed } from 'vue';
import { instantOf, scheduleOf } from '../../utils/bulletins';
import type { MaintenanceWindow } from '../../utils/bulletins';
import { dayAfter, dayOf } from '../../utils/date-range';
import { displayTimeZone, formatWeekday } from '../../utils/format';
import { daysUntil, seenDayBefore, windowLength, zoneCity } from '../../utils/maintenance';
import type { WindowProblems } from '../../utils/maintenance';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import ChoiceField from './ChoiceField.vue';

/**
 * ADR-0173 §2: when a maintenance is and since when its customers see it. No hour changes its stage: the notice says who is reminded of its start instead, or that nobody is once
 * that hour passed. No `reminds`: it began. `published`: «since you publish it» is said as past.
 */
const props = defineProps<{ problems: WindowProblems; now: number; reminds?: string | undefined; published?: boolean }>();
const model = defineModel<MaintenanceWindow>({ required: true });
const { t, locale } = useI18n();
const zone = displayTimeZone();

const set = (part: Partial<MaintenanceWindow>): void => {
  model.value = { ...model.value, ...part };
};
const isDay = (day: string): boolean => instantOf(day, '00:00', zone) !== null;
function problem(field: keyof MaintenanceWindow): string | undefined {
  const found = props.problems[field];
  if (found === undefined) return undefined;
  const missing = field === 'from' || field === 'to' ? 'time' : 'day';
  return t(`shirase.bulletins.editor.window.problem.${found === 'required' ? missing : found}`);
}

/** How long it lasts, and the day it ends when it is not the one it starts. */
const lasts = computed(() => {
  const schedule = scheduleOf(model.value, zone);
  const duration = windowLength(schedule);
  if (duration === undefined || schedule.endsAt === null) return undefined;
  const { endsAt } = schedule;
  const ends = dayOf(Date.parse(endsAt), zone) === model.value.day ? '' : ` ${t('shirase.bulletins.editor.window.ends', { day: formatWeekday(endsAt, locale.value) })}`;
  const [before = '', after = ''] = t('shirase.bulletins.editor.window.lasts', { duration: '§', city: zoneCity(zone) }).split('§');
  return { before, duration, after: `${after}${ends}` };
});

const seenOptions = computed(() => {
  const left = daysUntil(model.value.day, props.now, zone);
  const note = props.published || left === undefined || left < 0 ? undefined : t('shirase.bulletins.editor.window.nowNote', { count: left }, left);
  return [
    { value: 'NOW', label: t(`shirase.bulletins.editor.window.${props.published ? 'published' : 'now'}`), note },
    { value: 'DAY', label: t('shirase.bulletins.editor.window.later') },
  ];
});
const chooseSeen = (value: string): void => set({ seenDay: value === 'DAY' ? seenDayBefore(model.value.day, props.now, zone) : null });

const reminder = computed(() => {
  const { reminds: name } = props;
  if (name === undefined) return undefined;
  const { startsAt } = scheduleOf(model.value, zone);
  if (startsAt !== null && Date.parse(startsAt) <= props.now) return t('shirase.bulletins.editor.window.reminderLate');
  return model.value.from === '' ? t('shirase.bulletins.editor.window.reminderNoTime', { name }) : t('shirase.bulletins.editor.window.reminder', { time: model.value.from, name });
});
</script>

<template>
  <div class="window">
    <div class="window__fields">
      <UiInput
        class="window__day"
        type="date"
        data-part="window-day"
        :label="t('shirase.bulletins.editor.window.day')"
        :model-value="model.day"
        :error="problem('day')"
        @update:model-value="(day) => set({ day })"
      />
      <UiInput
        type="time"
        data-part="window-from"
        :label="t('shirase.bulletins.editor.window.from')"
        :model-value="model.from"
        :error="problem('from')"
        @update:model-value="(from) => set({ from })"
      />
      <UiInput
        type="time"
        data-part="window-to"
        :label="t('shirase.bulletins.editor.window.to')"
        :model-value="model.to"
        :error="problem('to')"
        @update:model-value="(to) => set({ to })"
      />
    </div>
    <div class="window__end">
      <p
        v-if="lasts"
        data-part="window-lasts"
      >
        {{ lasts.before }}<strong>{{ lasts.duration }}</strong>{{ lasts.after }}
      </p>
      <UiCheckbox
        data-part="window-other-day"
        :label="t('shirase.bulletins.editor.window.otherDay')"
        :model-value="model.endDay !== null"
        @update:model-value="(on) => set({ endDay: on ? (isDay(model.day) ? dayAfter(model.day) : '') : null })"
      />
    </div>
    <UiInput
      v-if="model.endDay !== null"
      class="window__other"
      type="date"
      data-part="window-end-day"
      :label="t('shirase.bulletins.editor.window.endDay')"
      :model-value="model.endDay"
      :error="problem('endDay')"
      @update:model-value="(endDay) => set({ endDay })"
    />
    <ChoiceField
      :legend="t('shirase.bulletins.editor.window.seen')"
      :options="seenOptions"
      :model-value="model.seenDay === null ? 'NOW' : 'DAY'"
      @update:model-value="chooseSeen"
    >
      <template #DAY>
        <UiInput
          class="window__other"
          type="date"
          data-part="window-seen-day"
          :label="t('shirase.bulletins.editor.window.seenDay')"
          :model-value="model.seenDay ?? ''"
          :error="problem('seenDay')"
          @update:model-value="(seenDay) => set({ seenDay })"
        />
      </template>
    </ChoiceField>
    <UiNotice
      v-if="reminder"
      tone="info"
      silent
      data-part="window-reminder"
    >
      {{ reminder }}
    </UiNotice>
  </div>
</template>

<style scoped>
.window {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

/* The day takes twice the room of an hour; on a phone it goes over the two of them. */
.window__fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-3);
}

.window__fields > * {
  flex: 1 1 7rem;
}

.window__fields > .window__day {
  flex: 2 1 14rem;
}

.window__end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-4);
}

.window__other {
  max-width: 14rem;
}
</style>
