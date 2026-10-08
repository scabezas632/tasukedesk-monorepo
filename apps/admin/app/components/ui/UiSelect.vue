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

.field__control {
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.field--compact .field__control {
  min-height: 2.125rem;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
}
</style>
