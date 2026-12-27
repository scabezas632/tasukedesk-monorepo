<script setup lang="ts">
import { TOOL_ICONS } from '../../../utils/monitoring';
import type { MonitoringTool } from '../../../utils/monitoring';
import UiIcon from '../../ui/UiIcon.vue';

/** The picture of a tool: a generic icon of the panel's own set, never a brand logo (ADR-0132 §1). Decorative: the name is written beside it. */
defineProps<{ tool: MonitoringTool }>();
</script>

<template>
  <span
    class="tool-mark"
    aria-hidden="true"
  >
    <UiIcon
      :name="TOOL_ICONS[tool]"
      :size="24"
    />
  </span>
</template>

<style scoped>
.tool-mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
