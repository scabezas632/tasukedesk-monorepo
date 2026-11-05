<script setup lang="ts">
import { isThemePreference, THEME_PREFERENCES } from '../../utils/theme-preference';
import type { ThemePreference } from '../../utils/theme-preference';

/**
 * The agent's theme: Sistema, Claro or Oscuro (ADR-0097 §3, §4). A native select, like the language beside it on the rail, so the current option reaches assistive technology by itself. Its label stays
 * visible: unlike a language written in its own name, «Sistema» alone does not say what it chooses.
 * `onCover`: at the foot of the sign-in frame (ADR-0101). Where the frame's cover is a column it takes the look of the rail, whose indigo the cover shares; where the cover is the strip of a
 * phone the selector sits at the foot of the page, on the paper, and keeps its plain look. The frame is the `auth-frame` container, so the look follows the frame's width, not the screen's.
 */
withDefaults(defineProps<{ modelValue: ThemePreference; onRail?: boolean; onCover?: boolean }>(), { onRail: false, onCover: false });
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
    :class="{ 'theme-select--rail': onRail, 'theme-select--cover': onCover }"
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

/* The look on indigo, written once: the rail and the cover of the sign-in frame both read these. */
.theme-select--rail,
.theme-select--cover {
  --theme-select-indigo-label: var(--color-rail-muted);
  --theme-select-indigo-ink: var(--color-rail-ink);
  --theme-select-indigo-ground: var(--color-rail-hover) var(--chevron-down-on-rail) no-repeat right 0.5rem center / 1rem;
  --theme-select-indigo-edge: 1px solid var(--color-rail-edge);
  --theme-select-indigo-radius: var(--radius-sm);
  --theme-select-indigo-option: var(--color-ink);
}

.theme-select--rail .theme-select__label {
  color: var(--theme-select-indigo-label);
}

.theme-select--rail .theme-select__control {
  color: var(--theme-select-indigo-ink);
  background: var(--theme-select-indigo-ground);
  border: var(--theme-select-indigo-edge);
  border-radius: var(--theme-select-indigo-radius);
}

.theme-select--rail option {
  color: var(--theme-select-indigo-option);
}

/* The cover of the sign-in frame as a column (AuthFrame, from 48rem of frame) takes the same look; below, the selector lies on the paper and keeps its plain one. */
@container auth-frame (min-width: 48rem) {
  .theme-select--cover .theme-select__label {
    color: var(--theme-select-indigo-label);
  }

  .theme-select--cover .theme-select__control {
    color: var(--theme-select-indigo-ink);
    background: var(--theme-select-indigo-ground);
    border: var(--theme-select-indigo-edge);
    border-radius: var(--theme-select-indigo-radius);
  }

  .theme-select--cover option {
    color: var(--theme-select-indigo-option);
  }
}
</style>
