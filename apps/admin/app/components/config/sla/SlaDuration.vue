<script setup lang="ts">
import { useId } from 'vue';
import type { DurationInput } from '../../../utils/sla';

/**
 * One SLA target in business time: whole hours and minutes. `name` is the full name of the target («Primera respuesta, Urgente»), which each field carries so it can be
 * told apart from the other targets of the grid; `title` is what is seen above the fields. An error is a sentence tied to both fields.
 */
const props = defineProps<{ name: string; title: string; modelValue: DurationInput; error?: string | undefined; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: DurationInput] }>();
const { t } = useI18n();
const id = useId();
const errorId = `${id}-error`;

const change = (part: 'hours' | 'minutes', event: Event): void => emit('update:modelValue', { ...props.modelValue, [part]: (event.target as HTMLInputElement).value });
</script>

<template>
  <div
    class="duration"
    role="group"
    :aria-label="name"
  >
    <span
      class="duration__title"
      aria-hidden="true"
    >{{ title }}</span>
    <div class="duration__fields">
      <label class="duration__field">
        <input
          class="duration__control"
          type="number"
          inputmode="numeric"
          min="0"
          step="1"
          :value="modelValue.hours"
          :disabled="disabled || undefined"
          :aria-label="t('config.sla.targets.hoursOf', { target: name })"
          :aria-invalid="error ? 'true' : undefined"
          :aria-describedby="error ? errorId : undefined"
          @input="change('hours', $event)"
        >
        <span aria-hidden="true">{{ t('config.sla.targets.hours') }}</span>
      </label>
      <label class="duration__field">
        <input
          class="duration__control"
          type="number"
          inputmode="numeric"
          min="0"
          max="59"
          step="1"
          :value="modelValue.minutes"
          :disabled="disabled || undefined"
          :aria-label="t('config.sla.targets.minutesOf', { target: name })"
          :aria-invalid="error ? 'true' : undefined"
          :aria-describedby="error ? errorId : undefined"
          @input="change('minutes', $event)"
        >
        <span aria-hidden="true">{{ t('config.sla.targets.minutes') }}</span>
      </label>
    </div>
    <p
      v-if="error"
      :id="errorId"
      class="duration__error"
    >
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.duration {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.duration__title {
  font-size: var(--text-sm);
  font-weight: 600;
}

.duration__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.duration__field {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.duration__control {
  width: 4.5rem;
  min-height: var(--tap);
  padding: var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  color: var(--color-ink);
}

.duration__control[aria-invalid='true'] {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.duration__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
