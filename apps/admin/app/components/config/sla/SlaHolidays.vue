<script setup lang="ts">
import { ref, useId } from 'vue';
import { addHoliday } from '../../../utils/sla';
import UiButton from '../../ui/UiButton.vue';

/** The holidays of the product (ADR-0058 §2): whole days in its zone, kept by hand, in order and once. `error` is what the API says of them. */
const props = defineProps<{ holidays: readonly string[]; error?: string | undefined }>();
const emit = defineEmits<{ 'update:holidays': [value: string[]] }>();
const { t } = useI18n();
const id = useId();
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const date = ref('');

function add(): void {
  const next = addHoliday(props.holidays, date.value);
  if (next.length !== props.holidays.length) emit('update:holidays', next);
  date.value = '';
}
const remove = (holiday: string): void => emit('update:holidays', props.holidays.filter((day) => day !== holiday));
</script>

<template>
  <div
    class="holidays"
    data-part="sla-holidays"
    role="group"
    :aria-labelledby="`${id}-title`"
    :aria-invalid="error ? 'true' : undefined"
    :aria-describedby="error ? errorId : undefined"
  >
    <h4
      :id="`${id}-title`"
      class="holidays__title"
    >
      {{ t('config.sla.calendar.holidays') }}
    </h4>
    <p
      :id="hintId"
      class="holidays__hint"
    >
      {{ t('config.sla.calendar.holidaysHint') }}
    </p>
    <p
      v-if="error"
      :id="errorId"
      class="holidays__error"
      data-part="sla-error-holidays"
    >
      {{ error }}
    </p>
    <ul
      v-if="holidays.length > 0"
      class="holidays__list"
    >
      <li
        v-for="holiday in holidays"
        :key="holiday"
        class="holidays__item"
      >
        <time :datetime="holiday">{{ holiday }}</time>
        <button
          type="button"
          class="holidays__remove"
          :aria-label="t('config.sla.calendar.removeHoliday', { date: holiday })"
          @click="remove(holiday)"
        >
          {{ t('config.sla.calendar.remove') }}
        </button>
      </li>
    </ul>
    <p
      v-else
      class="holidays__hint"
    >
      {{ t('config.sla.calendar.noHolidays') }}
    </p>
    <div class="holidays__add">
      <label
        class="holidays__label"
        :for="`${id}-date`"
      >{{ t('config.sla.calendar.holidayDate') }}</label>
      <input
        :id="`${id}-date`"
        v-model="date"
        class="holidays__control"
        type="date"
        data-part="sla-holiday-date"
        :aria-describedby="error ? `${errorId} ${hintId}` : hintId"
        @keydown.enter.prevent="add"
      >
      <UiButton
        type="button"
        variant="secondary"
        data-part="sla-holiday-add"
        @click="add"
      >
        {{ t('config.sla.calendar.addHoliday') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.holidays {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.holidays__title {
  margin: 0;
  font-size: var(--text-base);
}

.holidays__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.holidays__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.holidays__list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.holidays__item {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding-inline-start: var(--space-2);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
  font-size: var(--text-sm);
}

.holidays__remove {
  min-height: var(--tap);
  padding-inline: var(--space-2);
  background: none;
  border: 0;
  color: var(--color-ink-muted);
  text-decoration: underline;
  cursor: pointer;
}

.holidays__add {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: end;
}

.holidays__label {
  flex-basis: 100%;
  font-size: var(--text-sm);
  font-weight: 600;
}

.holidays__control {
  min-height: var(--tap);
  padding: var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  color: var(--color-ink);
}
</style>
