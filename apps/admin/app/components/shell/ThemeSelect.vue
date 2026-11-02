<script setup lang="ts">
import { isThemePreference, THEME_PREFERENCES } from '../../utils/theme-preference';
import type { ThemePreference } from '../../utils/theme-preference';

/**
 * The agent's theme: Sistema, Claro or Oscuro (ADR-0097 §3, §4). A native select, like the language beside it on the rail, so the current option reaches assistive technology by itself. Its label stays
 * visible: unlike a language written in its own name, «Sistema» alone does not say what it chooses.
 */
withDefaults(defineProps<{ modelValue: ThemePreference; onRail?: boolean }>(), { onRail: false });
const emit = defineEmits<{ 'update:modelValue': [preference: ThemePreference] }>();
const { t } = useI18n();

function changed(event: Event): void {
  const { value } = event.target as HTMLSelectElement;
  if (isThemePreference(value)) emit('update:modelValue', value);
}
</script>

<template>
  <label
    class="theme-select"
    :class="{ 'theme-select--rail': onRail }"
    data-part="theme"
  >
    <span class="theme-select__label">{{ t('shell.theme.label') }}</span>
    <select
      class="theme-select__control"
      :value="modelValue"
      @change="changed"
    >
      <option
        v-for="option in THEME_PREFERENCES"
        :key="option"
        :value="option"
      >
        {{ t(`shell.theme.options.${option}`) }}
      </option>
    </select>
  </label>
</template>

<style scoped>
.theme-select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
}

.theme-select__label {
  color: var(--color-ink-muted);
}

.theme-select--rail {
  padding-inline-start: var(--space-3);
}

.theme-select--rail .theme-select__label {
  color: var(--color-rail-muted);
}

.theme-select--rail .theme-select__control {
  color: var(--color-rail-ink);
  background: var(--color-rail-hover) var(--chevron-down-on-rail) no-repeat right 0.5rem center / 1rem;
  border: 1px solid var(--color-rail-edge);
  border-radius: var(--radius-sm);
}

.theme-select--rail option {
  color: var(--color-ink);
}
</style>
