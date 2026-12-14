<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';

/**
 * A text field with its label above it; an error is a sentence tied to the control, not a color. `multiline` makes it a text area. `controlAttrs` go on the control itself (the
 * ARIA of a list it drives, for instance); `hideLabel` keeps the label for screen readers only, where a row of fields is named by the one before it; and `control` gives the parent the element, to read or place its caret.
 */
const props = withDefaults(defineProps<{ label: string; modelValue: string; error?: string; hint?: string; multiline?: boolean; type?: string; required?: boolean; maxlength?: number; autocomplete?: string; rows?: number; hideLabel?: boolean; controlAttrs?: Readonly<Record<string, string | undefined>> }>(), {
  error: undefined,
  hint: undefined,
  multiline: false,
  type: 'text',
  required: false,
  maxlength: undefined,
  autocomplete: 'off',
  rows: 3,
  hideLabel: false,
  controlAttrs: () => ({}),
});
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const id = useId();
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const describedBy = (): string | undefined => [props.error ? errorId : '', props.hint ? hintId : ''].filter(Boolean).join(' ') || undefined;
const onInput = (event: Event): void => emit('update:modelValue', (event.target as HTMLInputElement | HTMLTextAreaElement).value);
const control = useTemplateRef<HTMLInputElement | HTMLTextAreaElement>('control');
defineExpose({ control });
</script>

<template>
  <div class="field">
    <div :class="hideLabel ? 'sr-only' : 'field__head'">
      <label
        class="field__label"
        :for="id"
      >{{ label }}</label>
      <slot name="help" />
    </div>
    <textarea
      v-if="multiline"
      :id="id"
      ref="control"
      class="field__control"
      :value="modelValue"
      :rows="rows"
      :maxlength="maxlength"
      :required="required || undefined"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy()"
      v-bind="controlAttrs"
      @input="onInput"
    />
    <input
      v-else
      :id="id"
      ref="control"
      class="field__control"
      :type="type"
      :value="modelValue"
      :maxlength="maxlength"
      :autocomplete="autocomplete"
      :required="required || undefined"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy()"
      v-bind="controlAttrs"
      @input="onInput"
    >
    <p
      v-if="hint"
      :id="hintId"
      class="field__hint"
    >{{ hint }}</p>
    <p
      v-if="error"
      :id="errorId"
      class="field__error"
      data-part="error"
    >{{ error }}</p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.field__head {
  position: relative; /* where a toggletip beside the label places its text */
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.5rem;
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

textarea.field__control {
  resize: vertical;
}

.field__control[aria-invalid='true'] {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.field__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.field__error {
  font-size: var(--text-sm);
  font-weight: 600;
}
</style>
