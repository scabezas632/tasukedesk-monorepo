<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationSla, TicketSlaDetail } from '@tasuke/sdk';

/**
 * The SLA policy whose targets the clocks of a detail kept (ADR-0060 §8.6, §8.8), as small secondary text next to the badge: «Política: Premium», or «Política eliminada» once
 * that policy was deleted (the clocks keep its targets, the name is gone). Presentational. Without an SLA, or an SLA that names no policy (a list row), it shows nothing.
 */
const props = defineProps<{ sla?: TicketSlaDetail | EscalationSla | null | undefined }>();
const { t } = useI18n();

const text = computed(() => {
  const sla = props.sla;
  if (sla == null) return undefined;
  if (sla.policyDeleted === true) return t('tickets.sla.policy.deleted');
  if (typeof sla.policyName === 'string' && sla.policyName !== '') return t('tickets.sla.policy.named', { name: sla.policyName });
  return undefined;
});
</script>

<template>
  <span
    v-if="text"
    class="sla-policy"
    data-part="sla-applied-policy"
    :data-deleted="sla?.policyDeleted === true ? 'true' : undefined"
  >{{ text }}</span>
</template>

<style scoped>
/* Secondary to the badge: the clock is what urges, the policy only says which targets it keeps. */
.sla-policy {
  font-size: var(--text-xs);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
  white-space: nowrap;
}

.sla-policy[data-deleted='true'] {
  font-style: italic;
}
</style>
