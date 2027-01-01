<script setup lang="ts">
import { useId } from 'vue';

/** `describedby`: the id of a text next to it that its reader should hear with the label. */
defineProps<{ label: string; modelValue: boolean; value?: string; disabled?: boolean; describedby?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const id = useId();
</script>

<template>
  <div class="check">
    <input
      :id="id"
      type="checkbox"
      :checked="modelValue"
      :value="value"
      :disabled="disabled || undefined"
      :aria-describedby="describedby"
      @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)"
    >
    <label :for="id">{{ label }}</label>
  </div>
</template>

<style scoped>
.check {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
}

input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
}
</style>
