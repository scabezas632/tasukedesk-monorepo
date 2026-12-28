<script setup lang="ts" generic="Value extends string | boolean">
/** One of a few ways of seeing the same thing, in a row of joined buttons (presentational). It changes what is shown, never what is saved. */
defineProps<{ label: string; options: ReadonlyArray<{ readonly value: Value; readonly label: string }>; modelValue: Value }>();
const emit = defineEmits<{ 'update:modelValue': [value: Value] }>();
</script>

<template>
  <div
    class="segment"
    role="group"
    :aria-label="label"
  >
    <button
      v-for="option in options"
      :key="String(option.value)"
      type="button"
      :aria-pressed="modelValue === option.value ? 'true' : 'false'"
      @click="emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.segment {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.segment button {
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.segment button[aria-pressed='true'] {
  font-weight: 700;
  color: var(--color-action-text);
  background: var(--color-selected);
}
</style>
