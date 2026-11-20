<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue';
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';

/**
 * DESIGN.md, «Color field»: a color as a hex text field (`#rrggbb`), which is the accessible source of truth, with a swatch beside it that opens the browser's own picker.
 * Leaving the field writes the value as `#rrggbb` in lower case (`8D95A8` and `#abc` are read too); a value that is still no color is said in a sentence with the 2 px edge,
 * as any field error, and is never written. `error` is the caller's (the API's refusal) and wins over that sentence. `state` is the contrast line under the field, its words
 * and a mark (a green check when it passes, an amber triangle when it is below the recommended contrast: a warning, never an invalid field, ADR-0119), never colour alone;
 * the `state` slot takes a line of the caller instead. `suggestion` offers a passing color as «Usar #rrggbb», which writes it and gives the focus back to the field.
 * Inheritance («Personalizar», the organization's value) belongs to the page.
 */
export interface ColorFieldState {
  readonly kind: 'pass' | 'warn';
  readonly text: string;
}

const props = withDefaults(defineProps<{ label: string; modelValue: string; hint?: string; error?: string; state?: ColorFieldState; suggestion?: string }>(), {
  hint: undefined,
  error: undefined,
  state: undefined,
  suggestion: undefined,
});
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const slots = defineSlots<{ state?: () => unknown }>();
const { t } = useI18n();

/** The value as `#rrggbb` in lower case, or `undefined` when it is no hex color. */
function normalized(value: string): string | undefined {
  const bare = value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(bare)) return `#${bare}`;
  if (/^[0-9a-f]{3}$/.test(bare)) return `#${[...bare].map((digit) => digit + digit).join('')}`;
  return undefined;
}

const id = useId();
const hintId = `${id}-hint`;
const stateId = `${id}-state`;
const errorId = `${id}-error`;

const left = ref(false);
const invalid = computed(() => left.value && normalized(props.modelValue) === undefined);
const shownError = computed(() => props.error ?? (invalid.value ? t('common.colorField.invalid') : undefined));
const hasState = computed(() => props.state !== undefined || slots.state !== undefined);
const describedBy = computed(() => [props.hint ? hintId : '', hasState.value ? stateId : '', shownError.value ? errorId : ''].filter(Boolean).join(' ') || undefined);

/** The swatch keeps the last color while the text is not one: the native picker always holds a valid value. */
const swatch = ref(normalized(props.modelValue) ?? '#000000');
watch(
  () => props.modelValue,
  (value) => {
    const color = normalized(value);
    if (color !== undefined) swatch.value = color;
  },
);

const field = useTemplateRef<HTMLInputElement>('field');
const onInput = (event: Event): void => emit('update:modelValue', (event.target as HTMLInputElement).value);
const onBlur = (): void => {
  left.value = true;
  const color = normalized(props.modelValue);
  if (color !== undefined && color !== props.modelValue) emit('update:modelValue', color);
};
const onPick = (event: Event): void => emit('update:modelValue', (event.target as HTMLInputElement).value.toLowerCase());
const applySuggestion = (): void => {
  if (props.suggestion === undefined) return;
  emit('update:modelValue', props.suggestion);
  field.value?.focus();
};
</script>

<template>
  <div class="color-field">
    <label
      class="color-field__label"
      :for="id"
    >{{ label }}</label>
    <div class="color-field__row">
      <input
        class="color-field__swatch"
        data-part="color-swatch"
        type="color"
        :value="swatch"
        :aria-label="t('common.colorField.picker', { label })"
        @input="onPick"
      >
      <input
        :id="id"
        ref="field"
        class="color-field__control"
        data-part="color-text"
        type="text"
        inputmode="text"
        spellcheck="false"
        autocomplete="off"
        maxlength="9"
        :value="modelValue"
        :aria-invalid="shownError ? 'true' : undefined"
        :aria-describedby="describedBy"
        @input="onInput"
        @blur="onBlur"
      >
      <UiButton
        v-if="suggestion !== undefined"
        variant="secondary"
        data-part="suggest"
        @click="applySuggestion"
      >{{ t('common.colorField.suggest', { value: suggestion }) }}</UiButton>
    </div>
    <p
      v-if="hint"
      :id="hintId"
      class="color-field__hint"
      data-part="hint"
    >{{ hint }}</p>
    <p
      v-if="hasState"
      :id="stateId"
      class="color-field__state"
      :class="state ? `color-field__state--${state.kind}` : undefined"
      data-part="state"
      :data-state="state?.kind"
    >
      <slot name="state">
        <template v-if="state">
          <span
            class="color-field__mark"
            data-part="state-mark"
            :data-mark="state.kind === 'pass' ? 'check' : 'triangle-alert'"
            aria-hidden="true"
          ><UiIcon
            :name="state.kind === 'pass' ? 'check' : 'triangle-alert'"
            :size="16"
          /></span>
          <span data-part="state-word">{{ state.text }}</span>
        </template>
      </slot>
    </p>
    <p
      v-if="shownError"
      :id="errorId"
      class="color-field__error"
      data-part="error"
    >{{ shownError }}</p>
  </div>
</template>

<style scoped>
.color-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.color-field__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.color-field__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

/* The swatch: the native picker drawn as a square of its color, on the control edge, a full target. */
.color-field__swatch {
  flex: none;
  inline-size: var(--tap);
  block-size: var(--tap);
  padding: var(--space-1);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.color-field__swatch::-webkit-color-swatch-wrapper {
  padding: 0;
}

/* One rule per engine: a selector list with a pseudo-element another engine does not know is dropped whole. */
.color-field__swatch::-webkit-color-swatch {
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.color-field__swatch::-moz-color-swatch {
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.color-field__control {
  flex: 1 1 8rem;
  min-width: 0;
  max-inline-size: 12rem;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font-family: var(--font-mono);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.color-field__control[aria-invalid='true'] {
  border-width: 2px;
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.color-field__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.color-field__state {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.color-field__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
}

.color-field__state--pass .color-field__mark {
  color: var(--color-success-line);
}

.color-field__state--warn {
  font-weight: 600;
}

.color-field__state--warn .color-field__mark {
  color: var(--color-warning-line);
}

.color-field__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

@media (width < 48rem) {
  .color-field__control {
    max-inline-size: none;
  }
}
</style>
