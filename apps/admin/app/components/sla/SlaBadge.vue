<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationSla, TicketSla } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import { LEVEL_SLA_TITLES, TICKET_SLA_TITLES, slaBadge, slaBadgeText, slaBadgeTitle } from '../../utils/sla-badge';
import type { Translate } from '../../utils/sla-badge';

/**
 * The SLA badge of a ticket (ADR-0058 §4) or of an escalation (§6), presentational: the most urgent clock in words («Vence en 2 h 15 min», «En riesgo · vence en …», «Vencido hace …»,
 * «En pausa», and «Cumplido» where `withMet` asks for it), the clock named for assistive technology, and the clock with its absolute moment in the viewer's zone as the title.
 * A ticket has its customer clocks (first response, resolution); an escalation its level clocks (to take it, to resolve it). `null` (no clocks, or the SLA off) shows nothing.
 * It keeps no timer of its own: the time moves with the `now` of the page, on the quiet cadence that already refreshes the list.
 */
const props = withDefaults(defineProps<{ sla?: TicketSla | EscalationSla | null | undefined; now: number; withMet?: boolean }>(), { sla: undefined, withMet: false });
const { t, locale } = useI18n();
const translate: Translate = (key, params) => (params === undefined ? t(key) : t(key, params));

/** The clocks of each kind, the first target first. */
const CUSTOMER_CLOCKS = ['firstResponse', 'resolution'] as const;
const LEVEL_CLOCKS = ['take', 'resolve'] as const;
const badge = computed(() => {
  const sla = props.sla ?? undefined;
  if (sla !== undefined && 'take' in sla) return slaBadge(sla, props.now, { withMet: props.withMet, order: LEVEL_CLOCKS });
  return slaBadge(sla, props.now, { withMet: props.withMet, order: CUSTOMER_CLOCKS });
});
const text = computed(() => (badge.value === undefined ? '' : slaBadgeText(badge.value, translate)));
const titles = computed(() => (props.sla != null && 'take' in props.sla ? LEVEL_SLA_TITLES : TICKET_SLA_TITLES));
const title = computed(() => (badge.value === undefined ? undefined : slaBadgeTitle(badge.value, translate, (iso) => formatDateTime(iso, locale.value), titles.value)));
</script>

<template>
  <span
    v-if="badge"
    class="sla"
    :class="`sla--${badge.tone}`"
    data-part="sla-badge"
    :data-tone="badge.tone"
    :title="title"
  >
    <span class="sr-only">{{ t(`tickets.sla.clock.${badge.clock}`) }}:</span>
    <span data-part="sla-text">{{ text }}</span>
  </span>
</template>

<style scoped>
/* A small label in the ink of the planner: the words carry the meaning, the fill only repeats it (the tape colors, so the urgent red already means "now"). */
.sla {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.25rem;
  white-space: nowrap;
  color: var(--color-ink-muted);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.sla--atRisk {
  color: var(--triage-normal-ink);
  background: var(--triage-normal);
  border-color: var(--triage-normal-ink);
}

.sla--breached {
  font-weight: 800;
  color: var(--triage-urgent-ink);
  background: var(--triage-urgent);
  border-color: var(--triage-urgent);
}

.sla--paused {
  background: var(--hatch), var(--color-surface-sunken);
  border-style: dashed;
}

.sla--met {
  border-style: dotted;
}
</style>
