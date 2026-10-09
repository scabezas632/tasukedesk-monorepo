<script setup lang="ts">
import { computed } from 'vue';
import { formatDate } from '../../utils/format';
import { restoreDeadline } from '../../utils/triage';

/** The stamp of a discarded ticket: nothing disappears, it is cancelled. It names the reason and the day the restore window closes (30 days, ADR-0024). */
const props = defineProps<{ reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT'; discardedAt: string; now: number; timeZone?: string }>();
const { t, locale } = useI18n();

const window = computed(() => restoreDeadline(props.discardedAt, props.now));
const date = computed(() => (window.value.deadline === undefined ? undefined : formatDate(window.value.deadline, locale.value, props.timeZone)));
</script>

<template>
  <div class="stamp">
    <span
      class="stamp__mark"
      data-part="stamp"
    >{{ t('tickets.discard.stamp') }}</span>
    <span data-part="reason">{{ t(`tickets.discard.reason.${props.reason}`) }}</span>
    <time
      v-if="window.deadline !== undefined"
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

.stamp__mark {
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
</style>
