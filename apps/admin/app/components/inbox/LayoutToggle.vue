<script setup lang="ts">
import { LAYOUTS } from '../../utils/inbox-layout';
import type { Layout } from '../../utils/inbox-layout';

/**
 * ADR-0064 §1: «Tabla / Kanban», a named group of two toggle buttons; the one of the layout on screen is pressed. Asking for the layout already shown does nothing.
 * `kanbanDisabled`: the board cannot be shown now (a text search is a table, ADR-0082); the page says why. `label` names the group where it is not the inbox's (the escalation screens, ADR-0129 §1).
 */
const props = withDefaults(defineProps<{ layout: Layout; kanbanDisabled?: boolean; label?: string }>(), { kanbanDisabled: false, label: undefined });
const emit = defineEmits<{ 'update:layout': [layout: Layout] }>();
const { t } = useI18n();

const choose = (layout: Layout): void => {
  if (layout !== props.layout) emit('update:layout', layout);
};
</script>

<template>
  <div
    class="layout-toggle"
    role="group"
    :aria-label="label ?? t('inbox.layout.label')"
  >
    <button
      v-for="option in LAYOUTS"
      :key="option"
      type="button"
      class="layout-toggle__option"
      :data-layout="option"
      :aria-pressed="option === layout ? 'true' : 'false'"
      :disabled="option === 'kanban' && kanbanDisabled"
      @click="choose(option)"
    >
      {{ t(`inbox.layout.${option}`) }}
    </button>
  </div>
</template>

<style scoped>
.layout-toggle {
  display: inline-flex;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.layout-toggle__option {
  min-block-size: var(--tap);
  padding-inline: var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: var(--color-surface);
  border: none;
  cursor: pointer;
}

.layout-toggle__option + .layout-toggle__option {
  border-inline-start: 1px solid var(--color-line-strong);
}

.layout-toggle__option:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.layout-toggle__option[aria-pressed='true'] {
  color: var(--color-ink);
  background: var(--color-selected);
}

.layout-toggle__option:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}
</style>
