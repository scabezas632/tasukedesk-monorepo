<script setup lang="ts">
import type { TimeInStatusInterval } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import { formatDuration } from '../../utils/durations';

/**
 * The stretches of a ticket in order (ADR-0114 §1): a status interval says its status, the triage and discarded ones are marked as the system's and never summed. A stretch nothing measures (a CLOSED
 * status, a discard) says so instead of a duration; one that is still running says «En curso». Both units are shown: wall-clock and the product's business hours.
 */
defineProps<{ intervals: readonly TimeInStatusInterval[] }>();
const { t, locale } = useI18n();

const label = (interval: TimeInStatusInterval): string => (interval.kind === 'STATUS' ? (interval.statusName ?? (interval.statusCategory === null ? '' : t(`tickets.category.${interval.statusCategory}`))) : t(`tickets.timeInStatus.kind.${interval.kind}`));
const running = (interval: TimeInStatusInterval): boolean => interval.exitedAt === null && interval.seconds !== null;
</script>

<template>
  <ol class="intervals">
    <li
      v-for="(interval, index) in intervals"
      :key="`${index}-${interval.enteredAt}`"
      class="intervals__item"
      :class="{ 'intervals__item--system': interval.kind !== 'STATUS' }"
      :data-interval="index"
      :data-interval-kind="interval.kind"
    >
      <span class="intervals__status">
        {{ label(interval) }}
        <span
          v-if="interval.kind !== 'STATUS'"
          class="intervals__system"
          data-part="system"
        >{{ t('tickets.timeInStatus.system') }}</span>
      </span>
      <span class="intervals__range">
        {{ formatDateTime(interval.enteredAt, locale) }} –
        <template v-if="interval.exitedAt !== null">{{ formatDateTime(interval.exitedAt, locale) }}</template>
        <template v-else-if="running(interval)">{{ t('tickets.timeInStatus.running') }}</template>
      </span>
      <span
        v-if="interval.seconds === null"
        class="intervals__none"
        data-part="no-duration"
      >{{ t('tickets.timeInStatus.noDuration') }}</span>
      <span
        v-else
        class="intervals__durations"
      >
        <span :title="t('tickets.timeInStatus.wallClock')">{{ t('tickets.timeInStatus.wallClock') }}: {{ formatDuration(interval.seconds) }}</span>
        <span :title="t('tickets.timeInStatus.business')">{{ t('tickets.timeInStatus.business') }}: {{ formatDuration(interval.businessSeconds) }}</span>
      </span>
    </li>
  </ol>
</template>

<style scoped>
.intervals {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.intervals__item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-1) 0;
  border-bottom: 1px solid var(--color-line);
}

.intervals__item:last-child {
  border-bottom: 0;
}

.intervals__status {
  flex: 1 1 8rem;
  font-weight: 600;
}

.intervals__item--system .intervals__status {
  color: var(--color-ink-muted);
}

/* A system interval is a sentence, never colour alone (DESIGN.md). */
.intervals__system {
  margin-inline-start: var(--space-1);
  padding: 0 var(--space-1);
  background: var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
}

.intervals__range,
.intervals__none,
.intervals__durations {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.intervals__durations {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}
</style>
