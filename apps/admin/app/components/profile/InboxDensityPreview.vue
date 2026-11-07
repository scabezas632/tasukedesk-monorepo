<script setup lang="ts">
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import type { Priority } from '../../utils/triage';

/**
 * What a density of the inbox looks like (ADR-0102 §5.2), at its real scale and with the inbox's real pieces: the tape and the seal. Comfortable rows are 44 px with the
 * subject and the muted start of the message; compact rows are 36 px with the number and the subject only. Decoration: the option card hides it from assistive technology.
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
          class="density__excerpt"
        >{{ t(`profile.preferences.sample.excerpt${row.sample}`) }}</span>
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
  height: var(--row-height);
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

.density__number {
  flex: none;
  font-family: var(--font-title);
  font-weight: 800;
  font-size: var(--text-sm);
}

.density__subject,
.density__excerpt {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.density__subject {
  flex: 0 1 auto;
}

.density__excerpt {
  flex: 1 1 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
