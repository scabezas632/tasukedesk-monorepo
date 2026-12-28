<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';

/**
 * A text field with its label above it; an error is a sentence tied to the control, not a color. `multiline` makes it a text area. `controlAttrs` go on the control itself (the
 * ARIA of a list it drives, for instance); `hideLabel` keeps the label for screen readers only, where a row of fields is named by the one before it; and `control` gives the parent the element, to read or place its caret.
 * `prefix` is what goes before what is typed and nobody types (an address up to its end): in a box joined to the field, over it on a phone, and it describes the field.
 */
const props = withDefaults(defineProps<{ label: string; modelValue: string; error?: string; hint?: string; multiline?: boolean; type?: string; required?: boolean; maxlength?: number; autocomplete?: string; rows?: number; hideLabel?: boolean; prefix?: string; controlAttrs?: Readonly<Record<string, string | undefined>> }>(), {
  error: undefined,
  hint: undefined,
  multiline: false,
  type: 'text',
  required: false,
  maxlength: undefined,
  autocomplete: 'off',
  rows: 3,
  hideLabel: false,
  prefix: undefined,
  controlAttrs: () => ({}),
});
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const id = useId();
const errorId = `${id}-error`;
const hintId = `${id}-hint`;
const prefixId = `${id}-prefix`;
const describedBy = (): string | undefined => [props.prefix ? prefixId : '', props.error ? errorId : '', props.hint ? hintId : ''].filter(Boolean).join(' ') || undefined;
const onInput = (event: Event): void => emit('update:modelValue', (event.target as HTMLInputElement | HTMLTextAreaElement).value);
const control = useTemplateRef<HTMLInputElement | HTMLTextAreaElement>('control');
defineExpose({ control });
</script>

<template>
  <div
    class="field"
    :class="{ 'field--prefixed': prefix }"
  >
    <div :class="hideLabel ? 'sr-only' : 'field__head'">
      <label
        class="field__label"
        :for="id"
      >{{ label }}</label>
      <slot name="help" />
    </div>
    <span
      v-if="prefix"
      :id="prefixId"
      class="field__prefix"
      data-part="prefix"
    >{{ prefix }}</span>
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

.field--prefixed {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 0;
}

.field--prefixed > :not(.field__prefix, .field__control) {
  grid-column: 1 / -1;
}

.field__prefix {
  display: flex;
  align-items: center;
  max-inline-size: 20rem;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-inline-end: 0;
  border-radius: var(--radius-md) 0 0 var(--radius-md);
}

.field--prefixed .field__control {
  min-inline-size: 0;
  border-start-start-radius: 0;
  border-end-start-radius: 0;
}

/* One over the other, still joined: an address does not fit beside what ends it. */
@media (max-width: 47.99rem) {
  .field--prefixed {
    grid-template-columns: minmax(0, 1fr);
  }

  .field__prefix {
    max-inline-size: none;
    margin-block-end: calc(-1 * var(--space-1));
    border-inline-end: 1px solid var(--color-line-strong);
    border-block-end: 0;
    border-radius: var(--radius-md) var(--radius-md) 0 0;
  }

  .field--prefixed .field__control {
    border-radius: 0 0 var(--radius-md) var(--radius-md);
  }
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
