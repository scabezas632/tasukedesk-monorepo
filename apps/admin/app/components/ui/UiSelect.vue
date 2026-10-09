<script setup lang="ts">
import { computed, useId } from 'vue';

/** A native select under a label. With a `placeholder` the first option is the empty one ("All"). */
const props = withDefaults(defineProps<{ label: string; modelValue: string; options: ReadonlyArray<{ value: string; label: string }>; placeholder?: string; compact?: boolean; id?: string; hideLabel?: boolean }>(), { placeholder: undefined, compact: false, id: undefined, hideLabel: false });
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const generated = useId();
const id = computed(() => props.id ?? generated);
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
      @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value)"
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
