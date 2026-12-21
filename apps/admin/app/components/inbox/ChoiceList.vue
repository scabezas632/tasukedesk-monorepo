<script setup lang="ts">
import { computed, useId } from 'vue';
import type { FilterChoice } from '../../composables/useFilterFields';
import UiSelectMark from '../ui/UiSelectMark.vue';

/**
 * The choices of one list under its name, native checkboxes, or radios when only one can be chosen (`single`), each a whole line to press with the mark of its value beside its word. What is
 * chosen is answered in the order of the choices; a chosen value without a choice (an address of before, an agent no longer listed) is kept at the end instead of dropped unseen.
 * With `max` chosen, the others wait, disabled.
 */
const props = withDefaults(defineProps<{ label: string; choices: readonly FilterChoice[]; chosen: readonly string[]; single?: boolean; max?: number | undefined; hideLabel?: boolean }>(), {
  single: false,
  max: undefined,
  hideLabel: false,
});
const emit = defineEmits<{ 'update:chosen': [values: string[]] }>();
const id = useId();
const full = computed(() => !props.single && props.max !== undefined && props.chosen.length >= props.max);

function set(value: string, on: boolean): void {
  if (props.single) return emit('update:chosen', [value]);
  const next = new Set(props.chosen);
  if (on) next.add(value);
  else next.delete(value);
  const known = props.choices.map((choice) => choice.value);
  emit('update:chosen', [...known.filter((one) => next.has(one)), ...[...next].filter((one) => !known.includes(one))]);
}
</script>

<template>
  <div
    :role="single ? 'radiogroup' : 'group'"
    class="choices"
    :aria-labelledby="`${id}-label`"
  >
    <p
      :id="`${id}-label`"
      class="choices__label"
      :class="{ 'sr-only': hideLabel }"
    >
      {{ label }}
    </p>
    <label
      v-for="choice in choices"
      :key="choice.value"
      class="choices__item"
      data-part="choice"
    >
      <input
        class="choices__input"
        :type="single ? 'radio' : 'checkbox'"
        :name="single ? id : undefined"
        :value="choice.value"
        :checked="chosen.includes(choice.value)"
        :disabled="(full && !chosen.includes(choice.value)) || undefined"
        @change="set(choice.value, ($event.target as HTMLInputElement).checked)"
      >
      <UiSelectMark
        :word="choice.label"
        :mark="choice.mark"
      />
    </label>
  </div>
</template>

<style scoped>
.choices {
  display: grid;
}

.choices__label {
  padding: 0.375rem var(--space-2) var(--space-1);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.choices__item {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  min-width: 0;
  min-height: var(--control-height);
  padding-inline: var(--space-2);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.choices__item:hover {
  background: var(--color-surface-sunken);
}

.choices__item:has(:disabled) {
  color: var(--color-ink-muted);
  cursor: not-allowed;
}

.choices__input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
}

/* A finger needs more than a mouse. */
@media (max-width: 47.99rem) {
  .choices__item {
    min-height: var(--tap);
  }
}
</style>
