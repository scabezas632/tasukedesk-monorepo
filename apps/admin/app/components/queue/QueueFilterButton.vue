<script setup lang="ts">
import type { IconName } from '../ui/icons';
import UiIcon from '../ui/UiIcon.vue';

/**
 * A button of the line of filters of a queue (ADR-0159 §1, ADR-0161 §4): its words, an icon before them, and a number in bold when there is one (`count`, and `said`, the same for a screen reader). With
 * `pressed` it is a filter that turns on and off; without it, whatever it opens. `tone` colours the clock of «Vencidos» and of «En riesgo».
 */
withDefaults(defineProps<{ label: string; icon?: IconName | undefined; tone?: 'breached' | 'atRisk' | undefined; count?: string | undefined; said?: string | undefined; pressed?: boolean | undefined; countPart?: string }>(), {
  icon: undefined,
  tone: undefined,
  count: undefined,
  said: undefined,
  pressed: undefined,
  countPart: 'filter-count',
});
</script>

<template>
  <button
    type="button"
    class="filter-button"
    :aria-pressed="pressed === undefined ? undefined : pressed ? 'true' : 'false'"
  >
    <UiIcon
      v-if="icon !== undefined"
      class="filter-button__icon"
      :class="tone === undefined ? undefined : `filter-button__icon--${tone}`"
      :name="icon"
      :size="16"
    />
    {{ label }}
    <template v-if="count !== undefined">
      <strong
        :data-part="countPart"
        aria-hidden="true"
      >{{ count }}</strong>
      <span class="sr-only">{{ said }}</span>
    </template>
  </button>
</template>

<style scoped>
.filter-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  min-height: var(--control-height);
  padding: 0 0.625rem;
  font: inherit;
  font-weight: 500;
  color: var(--color-ink);
  white-space: nowrap;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.filter-button:hover {
  background: var(--color-surface-sunken);
}

.filter-button[aria-pressed='true'] {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.filter-button strong {
  font-variant-numeric: tabular-nums;
}

.filter-button__icon--breached {
  color: var(--color-error-line);
}

.filter-button__icon--atRisk {
  color: var(--color-warning-line);
}

/* A phone: the buttons share their line, each as tall as a tap. */
@container queue (max-width: 40rem) {
  .filter-button {
    flex: 1 1 auto;
    min-height: var(--tap);
    padding-inline: var(--space-2);
  }
}
</style>
