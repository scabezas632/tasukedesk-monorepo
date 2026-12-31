<script setup lang="ts">
import type { ReportRow, ReportSeries } from '../../../utils/report-chart';

/** What a chart says of the slice that is pointed at: every series of it, the one under the pointer in bold (ADR-0192). Each mark says the same in its name, so this layer is only for the eye. */
defineProps<{ row: ReportRow; series: readonly ReportSeries[]; active: number; total: string }>();
</script>

<template>
  <div
    class="report-tip"
    aria-hidden="true"
    data-part="report-tip"
  >
    <p class="report-tip__name">
      {{ row.name }}
    </p>
    <ul class="report-tip__series">
      <template
        v-for="(one, index) in series"
        :key="one.key"
      >
        <li
          v-if="row.marks[index]"
          :class="{ 'report-tip__one--active': series.length > 1 && index === active }"
          class="report-tip__one"
        >
          <span
            v-if="series.length > 1"
            class="report-tip__key"
            :style="{ background: one.color }"
          />
          <span
            v-if="series.length > 1"
            class="report-tip__label"
          >{{ one.name }}</span>
          <span class="report-tip__value">{{ row.marks[index]?.text }}</span>
        </li>
      </template>
      <li
        v-if="row.total"
        class="report-tip__one report-tip__one--total"
      >
        <span class="report-tip__label">{{ total }}</span>
        <span class="report-tip__value">{{ row.total }}</span>
      </li>
    </ul>
    <p
      v-if="row.marks[active]?.detail"
      class="report-tip__detail"
    >
      {{ row.marks[active]?.detail }}
    </p>
  </div>
</template>

<style scoped>
.report-tip {
  position: absolute;
  z-index: 2;
  max-inline-size: 18rem;
  padding: var(--space-2) var(--space-3);
  pointer-events: none;
  font-size: var(--text-xs);
  color: var(--color-ink);
  background: var(--color-surface-pop);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.report-tip p,
.report-tip ul {
  margin: 0;
  padding: 0;
}

.report-tip__name {
  color: var(--color-ink-muted);
}

.report-tip__one {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.report-tip__key {
  flex: none;
  inline-size: 0.625rem;
  block-size: 0.625rem;
  border-radius: 3px;
}

.report-tip__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report-tip__value {
  margin-inline-start: auto;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.report-tip__one:only-child .report-tip__value {
  margin-inline-start: 0;
  font-size: var(--text-base);
}

.report-tip__one--active .report-tip__label {
  font-weight: 700;
}

.report-tip__one--total {
  margin-block-start: var(--space-1);
  padding-block-start: var(--space-1);
  border-block-start: 1px solid var(--color-line);
}

.report-tip__detail {
  color: var(--color-ink-muted);
}
</style>
