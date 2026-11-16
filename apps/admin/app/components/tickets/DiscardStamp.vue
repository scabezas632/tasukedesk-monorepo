<script setup lang="ts">
import type { TicketDiscardReason } from '@tasuke/sdk';
import { computed } from 'vue';
import { formatDate } from '../../utils/format';
import { restoreDeadline } from '../../utils/triage';

/**
 * The stamp of a discarded ticket: nothing disappears, it is cancelled. It names the reason and the day the restore window closes (30 days, ADR-0024). `compact` is the word alone, small, for a row of the
 * inbox (the deadline goes under the assignee there; the detail keeps the whole stamp). A ticket moved to another product (`MOVED`, ADR-0095 §3) is never restored,
 * so its stamp names no window.
 */
const props = withDefaults(defineProps<{ reason: TicketDiscardReason; discardedAt: string; now: number; timeZone?: string; compact?: boolean }>(), { timeZone: undefined, compact: false });
const { t, locale } = useI18n();

const window = computed(() => restoreDeadline(props.discardedAt, props.now));
const date = computed(() => (window.value.deadline === undefined ? undefined : formatDate(window.value.deadline, locale.value, props.timeZone)));
</script>

<template>
  <div
    class="stamp"
    :class="{ 'stamp--compact': compact }"
  >
    <span
      class="stamp__mark"
      data-part="stamp"
    >{{ t('tickets.discard.stamp') }}</span>
    <span
      v-if="!compact"
      data-part="reason"
    >{{ t(`tickets.discard.reason.${props.reason}`) }}</span>
    <time
      v-if="!compact && props.reason !== 'MOVED' && window.deadline !== undefined"
      data-part="deadline"
      :datetime="window.deadline"
    >{{ t(window.expired ? 'tickets.discard.expired' : 'tickets.discard.restoreBy', { date }) }}</time>
  </div>
</template>

<style scoped>
.stamp {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--blocked-bg);
  border: 2px double var(--color-ink);
  border-radius: var(--radius-sm);
  transform: rotate(-1.5deg);
}

.stamp--compact {
  padding: 0 var(--space-2);
  border: 1px solid var(--color-ink);
  font-size: var(--text-xs);
}

.stamp--compact .stamp__mark {
  font-size: var(--text-xs);
  letter-spacing: 0.04em;
}

.stamp__mark {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
</style>
