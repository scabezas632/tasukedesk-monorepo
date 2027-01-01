<script setup lang="ts">
import type { ReportTableModel, ReportTableRow } from '../../../utils/report-results';

/** Every group of a result with every figure of its measure (ADR-0192 §1): the table of a card, and what any chart is as a table. The first figure of a row opens its tickets. */
defineProps<{ table: ReportTableModel; label: string; total: string }>();
const emit = defineEmits<{ open: [row: ReportTableRow] }>();
</script>

<template>
  <!-- The table scrolls inside its card, so it takes the focus: the arrows move it. -->
  <div
    class="report-table"
    role="region"
    tabindex="0"
    :aria-label="label"
  >
    <table>
      <thead>
        <tr>
          <th
            v-for="(header, index) in table.headers"
            :key="index"
            scope="col"
            :class="{ 'report-table__number': index >= table.headers.length - table.figureKeys.length }"
          >
            {{ header }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in table.rows"
          :key="row.id"
          data-part="report-row"
        >
          <component
            :is="index === 0 ? 'th' : 'td'"
            v-for="(name, index) in row.names"
            :key="index"
            :scope="index === 0 ? 'row' : undefined"
            class="report-table__name"
          >
            {{ name }}
          </component>
          <td
            v-for="(cell, index) in row.figures"
            :key="index"
            class="report-table__number"
          >
            <button
              v-if="index === 0 && row.count > 0"
              type="button"
              class="report-table__open"
              data-part="report-mark"
              :aria-label="`${row.names.join(', ')}: ${cell.text}`"
              @click="emit('open', row)"
            >
              {{ cell.text }}
            </button>
            <template v-else>
              {{ cell.text }}
            </template>
          </td>
        </tr>
      </tbody>
      <tfoot v-if="table.total.length > 0">
        <tr>
          <th
            scope="row"
            :colspan="Math.max(table.headers.length - table.figureKeys.length, 1)"
          >
            {{ total }}
          </th>
          <td
            v-for="(cell, index) in table.total"
            :key="index"
            class="report-table__number"
          >
            {{ cell.text }}
          </td>
        </tr>
      </tfoot>
    </table>
  </div>
</template>

<style scoped>
.report-table {
  flex: 0 1 auto;
  min-block-size: 0;
  max-block-size: var(--report-table-room, 22rem);
  overflow: auto;
  border-radius: var(--radius-sm);
}

.report-table table {
  inline-size: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.report-table th,
.report-table td {
  padding: var(--space-1) var(--space-2);
  text-align: start;
  font-weight: 400;
  border-block-end: 1px solid var(--color-line);
}

.report-table thead th {
  position: sticky;
  inset-block-start: 0;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
  background: var(--color-surface);
}

.report-table .report-table__number {
  text-align: end;
  white-space: nowrap;
}

/* Without a least width the figures leave the names so little room that their words break: the table scrolls sideways instead. */
.report-table__name {
  min-inline-size: 7rem;
  overflow-wrap: anywhere;
}

.report-table__open {
  padding: 0;
  font: inherit;
  font-weight: 600;
  color: var(--color-action-text);
  background: none;
  border: 0;
  cursor: pointer;
}

.report-table__open:hover {
  text-decoration: underline;
}

.report-table tfoot th,
.report-table tfoot td {
  position: sticky;
  inset-block-end: 0;
  font-weight: 700;
  background: var(--color-surface);
  border-block-end: 0;
  border-block-start: 1px solid var(--color-line-strong);
}
</style>
