<script setup lang="ts">
import type { ComponentState } from '../../utils/bulletins';
import { STATE_ICONS } from '../../utils/bulletins';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0173 §3: «Operativo», «En mantención», «Con problemas» or «Caído»: a mark and the word on the ground of its tone, never the colour alone. */
defineProps<{ state: ComponentState }>();
const { t } = useI18n();
</script>

<template>
  <span
    class="impact"
    :class="`impact--${state.toLowerCase()}`"
    data-part="impact"
  >
    <UiIcon
      :name="STATE_ICONS[state]"
      :size="14"
    />
    {{ t(`shirase.bulletins.state.${state}`) }}
  </span>
</template>

<style scoped>
.impact {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.75rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
  color: var(--color-ink);
  background: var(--impact-ground);
  border: 1px solid var(--impact-line);
  border-radius: var(--radius-sm);
}

.impact :deep(svg) {
  color: var(--impact-line);
}

.impact--operational {
  --impact-ground: var(--color-success-bg);
  --impact-line: var(--color-success-line);
  color: var(--color-success-ink);
}

/* Planned, so it takes no tone of a problem. */
.impact--maintenance {
  --impact-ground: var(--color-surface);
  --impact-line: var(--color-line-strong);
}

.impact--degraded {
  --impact-ground: var(--color-warning-bg);
  --impact-line: var(--color-warning-line);
}

.impact--down {
  --impact-ground: var(--color-error-bg);
  --impact-line: var(--color-error-line);
}
</style>
