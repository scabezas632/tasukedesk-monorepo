<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationSla, TicketSla } from '@tasuke/sdk';
import { formatDateTime, formatNumericDateTime } from '../../utils/format';
import { slaTimeFormat } from '../../utils/sla-time-format';
import UiIcon from '../ui/UiIcon.vue';
import { LEVEL_SLA_TITLES, TICKET_SLA_TITLES, slaBadge, slaBadgeBrief, slaBadgeMoment, slaBadgeText, slaBadgeTitle } from '../../utils/sla-badge';
import type { Translate } from '../../utils/sla-badge';

/**
 * The SLA badge of a ticket (ADR-0058 §4) or of an escalation (§6), presentational: the most urgent clock in words («Vence en 2 h 15 min», «En riesgo · vence en …», «Vencido hace …»,
 * «En pausa», and «Cumplido» where `withMet` asks for it), the clock named for assistive technology, and the clock with its absolute moment in the viewer's zone as the title.
 * A ticket has its customer clocks (first response, resolution); an escalation its level clocks (to take it, to resolve it). `null` (no clocks, or the SLA off) shows nothing.
 * It keeps no timer of its own: the time moves with the `now` of the page, on the quiet cadence that already refreshes the list. The time is written in the agent's format
 * (ADR-0139: the time left, the due moment as `DD-MM-YYYY HH:mm`, the first under 24 h, or both), and the title gives the other one.
 * `brief` is the badge of a ticket of the inbox (ADR-0159 §3, §4), where the column or the foot of the card is only about the SLA: shorter words, and a clock that asks for nothing
 * (on time, paused) as plain text, so the ones that do stand out. `withClock` writes under it which clock it is, or the due moment for an agent who asked for both.
 */
const props = withDefaults(defineProps<{ sla?: TicketSla | EscalationSla | null | undefined; now: number; withMet?: boolean; brief?: boolean; withClock?: boolean }>(), { sla: undefined, withMet: false, brief: false, withClock: false });
// The badge takes the class and the attributes of whoever shows it; the name of the clock under it is a second root.
defineOptions({ inheritAttrs: false });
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
const urgent = computed(() => badge.value?.tone === 'atRisk' || badge.value?.tone === 'breached');
const display = computed(() => ({ format: slaTimeFormat(), formatMoment: (iso: string) => formatNumericDateTime(iso) }));
const text = computed(() => {
  if (badge.value === undefined) return '';
  return props.brief ? slaBadgeBrief(badge.value, translate, display.value) : slaBadgeText(badge.value, translate, display.value);
});
/** What a screen reader hears before the time: which clock, and the risk when the brief words leave it to the ground of the badge. */
const spoken = computed(() => {
  if (badge.value === undefined) return '';
  const clock = t(`tickets.sla.clock.${badge.value.clock}`);
  return props.brief && badge.value.tone === 'atRisk' ? t('tickets.sla.clockAtRisk', { clock }) : clock;
});
const under = computed(() => (badge.value === undefined ? '' : (slaBadgeMoment(badge.value, display.value) ?? t(`tickets.sla.clock.${badge.value.clock}`))));
const titles = computed(() => (props.sla != null && 'take' in props.sla ? LEVEL_SLA_TITLES : TICKET_SLA_TITLES));
const title = computed(() => (badge.value === undefined ? undefined : slaBadgeTitle(badge.value, translate, (iso) => formatDateTime(iso, locale.value), titles.value, display.value.format)));
</script>

<template>
  <span
    v-if="badge"
    v-bind="$attrs"
    class="sla"
    :class="[`sla--${badge.tone}`, { 'sla--brief': brief }]"
    data-part="sla-badge"
    :data-tone="badge.tone"
    :title="title"
  >
    <UiIcon
      v-if="urgent"
      name="clock"
      :size="14"
    />
    <span class="sr-only">{{ spoken }}:</span>
    <span data-part="sla-text">{{ text }}</span>
  </span>
  <span
    v-if="badge && withClock"
    class="sla-clock"
    data-part="sla-clock"
    aria-hidden="true"
  >{{ under }}</span>
</template>

<style scoped>
/* A small label in the ink of the planner: the words carry the meaning, the fill and the clock only repeat it. It sits beside the priority tape, so it never takes a tape color (DESIGN.md). */
.sla {
  display: inline-flex;
  gap: var(--space-1);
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
  color: var(--color-ink);
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

/* The edge is 1 px wider than the others: the line and the padding give that pixel back, so the badge keeps its height. */
.sla--breached {
  padding: 0 calc(var(--space-2) - 1px);
  font-weight: 800;
  line-height: calc(1.25rem - 2px);
  color: var(--color-ink);
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
  border-width: 2px;
}

.sla--paused {
  background: var(--color-surface-sunken);
  border-style: dashed;
}

.sla--met {
  border-style: dotted;
}

/* ADR-0159 §3: in a column of its own only the clocks that ask for something wear a ground; the others are quiet words, level with them. */
.sla--brief.sla--onTime,
.sla--brief.sla--paused,
.sla--brief.sla--met {
  padding-inline: 0;
  font-weight: 500;
  background: transparent;
  border-color: transparent;
  border-inline-width: 0;
}

.sla--brief [data-part='sla-text'] {
  overflow: hidden;
  text-overflow: ellipsis;
}

.sla--brief.sla--onTime {
  color: var(--color-ink);
}

.sla-clock {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--text-xs);
  line-height: 1.25rem;
  white-space: nowrap;
  color: var(--color-ink-muted);
}
</style>
