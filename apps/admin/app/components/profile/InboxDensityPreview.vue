<script setup lang="ts">
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import type { Priority } from '../../utils/triage';

/**
 * What a density of the inbox looks like (ADR-0102 §5.2), at its real scale and with the inbox's real pieces: the tape and the seal. Comfortable rows are 56 px with the
 * subject over the number and the customer (ADR-0159 §3); compact rows are 36 px with the number and the subject only. Decoration: the option card hides it from assistive technology.
 */
defineProps<{ density: 'comfortable' | 'compact' }>();
const { t } = useI18n();

/** A fixed «now» and message times, so the tape's wait reads the same on every render. */
const NOW = Date.parse('2026-11-07T10:00:00.000Z');
const ROWS: ReadonlyArray<{ readonly priority: Priority; readonly number: string; readonly sample: 1 | 2 | 3; readonly at: string }> = [
  { priority: 'URGENT', number: 'IBU-1042', sample: 1, at: '2026-11-07T09:48:00.000Z' },
  { priority: 'HIGH', number: 'IBU-1039', sample: 2, at: '2026-11-07T08:30:00.000Z' },
  { priority: 'NORMAL', number: 'IBU-1031', sample: 3, at: '2026-11-06T16:00:00.000Z' },
];
</script>

<template>
  <span
    class="density"
    :class="`density--${density}`"
  >
    <span
      v-for="row in ROWS"
      :key="row.number"
      class="density__row"
    >
      <PriorityTape
        class="density__tape"
        :priority="row.priority"
        :last-message-at="row.at"
        :now="NOW"
      />
      <span class="density__text">
        <span class="density__number">{{ row.number }}</span>
        <span class="density__subject">{{ t(`profile.preferences.sample.subject${row.sample}`) }}</span>
        <span
          v-if="density === 'comfortable'"
          class="density__client"
        >{{ t(`profile.preferences.sample.client${row.sample}`) }}</span>
      </span>
      <StatusSeal
        category="OPEN"
        name=""
        word="none"
      />
    </span>
  </span>
</template>

<style scoped>
.density {
  display: block;
  background: var(--color-surface);
}

.density__row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  height: var(--row-height-ticket);
  padding-inline-end: var(--space-3);
  overflow: hidden;
  border-bottom: 1px solid var(--color-line);
}

.density--compact .density__row {
  height: var(--control-height);
}

.density__row:last-child {
  border-bottom: 0;
}

.density__tape {
  flex: none;
  min-width: 5.625rem; /* one column of tapes, so the subjects start together */
}

.density__text {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* The subject over the line of the number and the customer, as in the inbox. */
.density--comfortable .density__text {
  flex-wrap: wrap;
  gap: 0 var(--space-2);
}

.density--comfortable .density__subject {
  flex: 1 0 100%;
  order: -1;
  font-weight: 700;
}

.density--comfortable .density__number {
  font-size: var(--text-xs);
}

.density__number {
  flex: none;
  font-family: var(--font-title);
  font-weight: 800;
  font-size: var(--text-sm);
}

.density__subject,
.density__client {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.density__subject {
  flex: 0 1 auto;
}

.density__client {
  flex: 1 1 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
