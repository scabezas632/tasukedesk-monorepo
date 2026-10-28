<script setup lang="ts">
import type { BreakdownDimension, BreakdownLabel, BreakdownRow } from '../../utils/satisfaction-report';
import { UNKNOWN } from '../../utils/directory';

/**
 * The CSAT report of a period broken down by one dimension, presentational: one row per group as the API ordered them (most surveys first). A group without a key has the
 * words of its dimension («Sin asignar», «Sin tema»); an id nobody can name, a dash. A percentage nobody can compute is «no data», never a 0, as in the report.
 */
const props = defineProps<{ rows: readonly BreakdownRow[]; dimension: BreakdownDimension }>();
const { t } = useI18n();

const labelOf = (label: BreakdownLabel): string => {
  switch (label.kind) {
    case 'named':
      return label.name;
    case 'channel':
      return t(`config.satisfactionReport.breakdown.channel.${label.code}`);
    case 'absent':
      return t(`config.satisfactionReport.breakdown.absent.${props.dimension}`);
    case 'unknown':
      return UNKNOWN;
  }
};
</script>

<template>
  <p
    v-if="rows.length === 0"
    class="breakdown__hint"
  >
    {{ t('config.satisfactionReport.breakdown.empty') }}
  </p>
  <div
    v-else
    class="breakdown__scroll"
  >
    <table class="breakdown__table">
      <thead>
        <tr>
          <th scope="col">
            {{ t(`config.satisfactionReport.breakdown.dimensions.${dimension}`) }}
          </th>
          <th scope="col">
            {{ t('config.satisfactionReport.sent') }}
          </th>
          <th scope="col">
            {{ t('config.satisfactionReport.responded') }}
          </th>
          <th scope="col">
            {{ t('config.satisfactionReport.csat.label') }}
          </th>
          <th scope="col">
            {{ t('config.satisfactionReport.responseRate.label') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.key ?? ''"
          data-part="csat-report-breakdown-row"
        >
          <th
            scope="row"
            :class="{ 'breakdown__name--muted': row.label.kind === 'absent' || row.label.kind === 'unknown' }"
            data-part="csat-report-breakdown-name"
          >
            {{ labelOf(row.label) }}
          </th>
          <td>{{ row.sentCount }}</td>
          <td>{{ row.respondedCount }}</td>
          <td
            v-for="(value, column) in [row.csatPercent, row.responseRatePercent]"
            :key="column"
          >
            <template v-if="value === null">
              <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
              <span class="sr-only">{{ t('config.satisfactionReport.noData') }}</span>
            </template>
            <template v-else>
              {{ t('config.satisfactionReport.percent', { value }) }}
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.breakdown__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.breakdown__scroll {
  overflow-x: auto;
}
.breakdown__table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.breakdown__table th,
.breakdown__table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}
.breakdown__table th:first-child {
  text-align: left;
  white-space: normal;
}
.breakdown__table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}
.breakdown__table tbody th {
  font-weight: 400;
}
.breakdown__name--muted {
  color: var(--color-ink-muted);
}
</style>
