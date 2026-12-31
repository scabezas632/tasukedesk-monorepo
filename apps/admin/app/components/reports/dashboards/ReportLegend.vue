<script setup lang="ts">
import type { ReportSeries } from '../../../utils/report-chart';

/** Which colour is which series (ADR-0192). Only from two series on: one alone is already in the words of its card. */
defineProps<{ series: readonly ReportSeries[]; label: string }>();
</script>

<template>
  <ul
    v-if="series.length > 1"
    class="report-legend"
    :aria-label="label"
    data-part="report-legend"
  >
    <li
      v-for="one in series"
      :key="one.key"
      class="report-legend__one"
    >
      <span
        class="report-legend__key"
        aria-hidden="true"
        :style="{ background: one.color }"
      />
      <span
        class="report-legend__name"
        :title="one.name"
      >{{ one.name }}</span>
    </li>
  </ul>
</template>

<style scoped>
.report-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.report-legend__one {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-inline-size: 0;
}

.report-legend__key {
  flex: none;
  inline-size: 0.625rem;
  block-size: 0.625rem;
  border-radius: 3px;
}

.report-legend__name {
  max-inline-size: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
