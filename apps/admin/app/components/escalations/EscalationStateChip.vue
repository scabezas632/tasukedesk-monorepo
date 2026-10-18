<script setup lang="ts">
import type { EscalationState } from '@tasuke/sdk';

/** The state of an escalation as words in a box (ADR-0055), the same in the card, the team's queue and «Mis derivaciones». */
defineProps<{ state: EscalationState }>();
const { t } = useI18n();
</script>

<template>
  <span
    class="state-chip"
    data-part="escalation-state"
    :data-state="state"
  >{{ t(`escalations.state.${state}`) }}</span>
</template>

<style scoped>
/* A closed one is drawn dashed and one waiting for the help desk is washed, so the state never depends on color alone. */
.state-chip {
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.state-chip[data-state='RESOLVED'],
.state-chip[data-state='RETURNED'] {
  border-style: dashed;
  color: var(--color-ink-muted);
}

.state-chip[data-state='AWAITING_INFORMATION'] {
  background: var(--blocked-bg);
}
</style>
