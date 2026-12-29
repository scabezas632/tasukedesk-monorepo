<script setup lang="ts">
import UiInput from '../ui/UiInput.vue';

/** DESIGN.md, «An editor of Dojo»: the title, the lines under it (what it is about, who it is for: ADR-0178 §2) or the title of a section (ADR-0177 §2), written where it is read: a field with no box until the pointer or the focus is on it. A line break typed or pasted is a space. */
defineProps<{ kind: 'title' | 'description' | 'audience' | 'section'; label: string; modelValue: string; placeholder: string; maxlength: number; error?: string | undefined; required?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <UiInput
    :model-value="modelValue"
    class="sheet-field"
    :class="`sheet-field--${kind}`"
    :label="label"
    hide-label
    :error="error"
    :maxlength="maxlength"
    :rows="1"
    :control-attrs="{ placeholder }"
    multiline
    :required="required"
    @update:model-value="emit('update:modelValue', $event.replace(/[\r\n]+/g, ' '))"
  />
</template>

<style scoped>
/* Its words start and end where those of the text do: its padding and its line are outside the column. */
.sheet-field :deep(.field__control) {
  field-sizing: content;
  width: calc(100% + var(--space-3) * 2);
  min-height: var(--tap);
  margin-inline: calc(-1 * var(--space-3));
  padding: var(--space-1) calc(var(--space-3) - 1px);
  overflow: hidden;
  resize: none;
  background: transparent;
  border-color: transparent;
}

.sheet-field :deep(.field__control:hover),
.sheet-field :deep(.field__control:focus-visible) {
  background: var(--color-surface);
  border-color: var(--color-line-strong);
}

.sheet-field :deep(.field__control[aria-invalid='true']) {
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.sheet-field :deep(.field__control::placeholder) {
  color: var(--color-ink-muted);
}

.sheet-field--title :deep(.field__control) {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
}

/* Its one line is in the middle of what a finger touches, level with what is beside it. */
.sheet-field--section :deep(.field__control) {
  padding-block: calc((var(--tap) - 1lh) / 2 - 1px);
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.sheet-field--audience :deep(.field__control) {
  font-size: var(--text-md);
}

.sheet-field--description :deep(.field__control) {
  font-size: var(--text-md);
  color: var(--color-ink-muted);
}
</style>
