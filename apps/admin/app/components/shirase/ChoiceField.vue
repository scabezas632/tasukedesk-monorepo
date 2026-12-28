<script setup lang="ts">
import { useId } from 'vue';

/**
 * A question with a few answers, as a list of radios: each with its note, and what it opens (the slot of its value) only while it is the one chosen. The note of a `disabled` one says why
 * it cannot be; `hideLegend` keeps the question for screen readers only, where what is above it asks the same.
 */
defineProps<{ legend: string; options: readonly { readonly value: string; readonly label: string; readonly note?: string | undefined; readonly disabled?: boolean }[]; modelValue: string; error?: string | undefined; row?: boolean; hideLegend?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const id = useId();
</script>

<template>
  <fieldset
    class="choice"
    :class="{ 'choice--row': row }"
    :aria-describedby="error ? `${id}-error` : undefined"
    :data-invalid="error ? 'true' : undefined"
  >
    <legend :class="{ 'sr-only': hideLegend }">
      {{ legend }}
    </legend>
    <template
      v-for="option in options"
      :key="option.value"
    >
      <label class="choice__option">
        <input
          type="radio"
          :name="id"
          :value="option.value"
          :checked="modelValue === option.value"
          :disabled="option.disabled"
          @change="emit('update:modelValue', option.value)"
        >
        <span class="choice__words">
          <span class="choice__label">{{ option.label }}</span>
          <span
            v-if="option.note"
            class="choice__note"
          >{{ option.note }}</span>
        </span>
      </label>
      <div
        v-if="modelValue === option.value && $slots[option.value]"
        class="choice__more"
      >
        <slot :name="option.value" />
      </div>
    </template>
    <p
      v-if="error"
      :id="`${id}-error`"
      class="field__error"
      data-part="choice-error"
    >
      {{ error }}
    </p>
  </fieldset>
</template>

<style scoped>
.field__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

.choice {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.choice--row {
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  column-gap: var(--space-4);
}

.choice--row .field__error {
  grid-column: 1 / -1;
}

.choice legend {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.choice__option {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-height: var(--tap);
  padding-block: var(--space-2);
  cursor: pointer;
}

.choice__option input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0.1875rem 0 0;
  accent-color: var(--color-action);
}

.choice__words {
  display: grid;
  min-width: 0;
  overflow-wrap: anywhere;
}

.choice__option:has(:checked) .choice__label {
  font-weight: 700;
}

.choice__option:has(:disabled) {
  cursor: not-allowed;
}

.choice__option:has(:disabled) .choice__label {
  color: var(--color-ink-muted);
}

.choice__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.choice__more {
  min-width: 0;
  padding-inline-start: calc(1.125rem + var(--space-2));
}
</style>
