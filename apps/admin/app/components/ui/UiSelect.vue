<script setup lang="ts">
import { computed, nextTick, useId } from 'vue';

/**
 * A native select under a label. With a `placeholder` the first option is the empty one ("All"). An option can be `disabled`: shown, not chosen. `describedBy` ties the select to the
 * id of a text that explains it (why an option is disabled, for instance). A `controlled` select always shows `modelValue`: a choice is asked for, and the select goes back to what
 * the model says until the model changes (a status that moves only when the API says so).
 */
const props = withDefaults(
  defineProps<{ label: string; modelValue: string; options: ReadonlyArray<{ value: string; label: string; disabled?: boolean }>; placeholder?: string; compact?: boolean; id?: string; hideLabel?: boolean; disabled?: boolean; describedBy?: string; controlled?: boolean }>(),
  { placeholder: undefined, compact: false, id: undefined, hideLabel: false, disabled: false, describedBy: undefined, controlled: false },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const generated = useId();
const id = computed(() => props.id ?? generated);

async function onChange(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  emit('update:modelValue', select.value);
  if (!props.controlled) return;
  await nextTick();
  if (select.value !== props.modelValue) select.value = props.modelValue;
}
</script>

<template>
  <div
    class="field"
    :class="{ 'field--compact': compact }"
  >
    <label
      class="field__label"
      :class="{ 'sr-only': hideLabel }"
      :for="id"
    >{{ label }}</label>
    <select
      :id="id"
      class="field__control"
      :value="modelValue"
      :disabled="disabled || undefined"
      :aria-describedby="describedBy"
      @change="onChange"
    >
      <option
        v-if="placeholder !== undefined"
        value=""
      >
        {{ placeholder }}
      </option>
      <option
        v-for="option in options"
        :key="option.value"
        :value="option.value"
        :disabled="option.disabled || undefined"
      >
        {{ option.label }}
      </option>
    </select>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.field__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

/* The select itself is styled once for the whole panel (assets/css/base.css); in a column it keeps the width of its content instead of stretching. */
.field__control {
  align-self: flex-start;
}
</style>
