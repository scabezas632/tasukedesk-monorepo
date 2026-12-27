<script setup lang="ts">
import { computed } from 'vue';
import UiCheckbox from './UiCheckbox.vue';
import UiMenu from './UiMenu.vue';

/**
 * Several values of one list, chosen with checkboxes: a button that says what it filters and what is chosen ("Prioridad", "Prioridad: Alta", "Prioridad (2)") and, under it, a
 * floating group of checkboxes named by `label`. It is a `UiMenu`, so it behaves as one: Enter, Space or ArrowDown on the button opens it and enters the first checkbox, the arrows,
 * Home and End move between the checkboxes, Space checks one, Escape closes it and gives the focus back to the button, a press outside closes it. `modelValue` is answered in the
 * order of the options; a chosen value without an option (an address of before, an agent no longer listed) is kept at the end instead of dropped unseen. With `max` chosen, the
 * other options wait, disabled. The group, not a listbox: a listbox cannot hold checkboxes, and native checkboxes say "checked" to every screen reader.
 */
const props = withDefaults(
  defineProps<{
    /** What the list filters, in full: the name of the group of checkboxes. */
    label: string;
    /** The short name the button shows (`label` when not given). */
    placeholder?: string;
    options: ReadonlyArray<{ value: string; label: string }>;
    modelValue: readonly string[];
    max?: number;
  }>(),
  { placeholder: undefined, max: undefined },
);
const emit = defineEmits<{ 'update:modelValue': [values: string[]] }>();
const { t } = useI18n();

const chosen = computed(() => new Set(props.modelValue));
const name = computed(() => props.placeholder ?? props.label);
const summary = computed(() => {
  const [first] = props.modelValue;
  if (first === undefined) return name.value;
  if (props.modelValue.length > 1) return t('common.selectedCount', { label: name.value, count: props.modelValue.length });
  return t('common.selectedOne', { label: name.value, value: props.options.find((option) => option.value === first)?.label ?? t('common.none') });
});
const full = computed(() => props.max !== undefined && props.modelValue.length >= props.max);

function set(value: string, on: boolean): void {
  const next = new Set(chosen.value);
  if (on) next.add(value);
  else next.delete(value);
  const known = props.options.map((option) => option.value);
  emit('update:modelValue', [...known.filter((option) => next.has(option)), ...[...next].filter((option) => !known.includes(option))]);
}
</script>

<template>
  <div
    class="multi"
    data-part="multi-select"
  >
    <UiMenu
      variant="secondary"
      haspopup="false"
      floating
      focus-on-open
      part="multi-select-trigger"
      trigger-class="multi__trigger"
      panel-class="multi__panel"
    >
      <template #trigger>
        <span class="multi__summary">{{ summary }}</span>
      </template>
      <div
        role="group"
        class="multi__options"
        :aria-label="label"
      >
        <UiCheckbox
          v-for="option in options"
          :key="option.value"
          :label="option.label"
          :value="option.value"
          :model-value="chosen.has(option.value)"
          :disabled="full && !chosen.has(option.value)"
          @update:model-value="set(option.value, $event)"
        />
      </div>
      <button
        v-if="modelValue.length > 0"
        type="button"
        class="multi__clear"
        data-part="multi-select-clear"
        @click="emit('update:modelValue', [])"
      >
        {{ t('common.clearSelection') }}
      </button>
    </UiMenu>
  </div>
</template>

<style scoped>
.multi {
  display: inline-flex;
  min-width: 0;
}

/* The button looks like the selects of the bar: the same height, edge, radius and chevron (DESIGN.md, Inputs / Fields). */
.multi :deep(.multi__trigger) {
  min-height: var(--control-height);
  max-width: 16rem;
  padding: 0 1.75rem 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink);
  background: var(--color-surface) var(--chevron-down) no-repeat right 0.5rem center / 1rem;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

/* The hover of a button takes the whole background, and the chevron with it. */
.multi :deep(.multi__trigger:hover:not(:disabled)) {
  background: var(--color-surface-sunken) var(--chevron-down) no-repeat right 0.5rem center / 1rem;
}

.multi :deep(.multi__trigger[aria-expanded='true']) {
  border-color: var(--color-ink);
}

/* What is chosen is cut at the end of the button: its words, on one line, would go on over whatever stands beside it. */
.multi :deep(.multi__trigger .btn__label) {
  max-width: 100%;
}

.multi__summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The panel is as wide as its options, not as the button, and scrolls when a product has many agents or topics. */
.multi :deep(.multi__panel) {
  inset-inline-end: auto;
  min-width: 14rem;
  max-width: min(22rem, 90vw);
  padding: var(--space-2);
}

.multi__options {
  display: grid;
  max-height: 18rem;
  overflow-y: auto;
}

.multi__clear {
  width: 100%;
  min-height: var(--tap);
  margin-top: var(--space-1);
  padding: 0 var(--space-2);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  text-align: start;
  color: var(--color-action-text);
  background: none;
  border: 0;
  border-top: 1px solid var(--color-line);
  cursor: pointer;
}
</style>
