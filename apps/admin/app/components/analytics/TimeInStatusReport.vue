<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TimeInStatusMetrics } from '@tasuke/sdk';
import { formatDuration } from '../../utils/durations';
import { categoryRows } from '../../utils/time-in-status-report';
import UiState from '../ui/UiState.vue';

/**
 * The time the tickets of a product spent in each status in a period (ADR-0114), presentational: by `StatusCategory`, each with its tickets, the time and the average per ticket in wall-clock and in
 * business hours, and the same figures by status under a category the agent opens. The API answers ids only, so `statusName` names each status from the product's catalog; one the catalog no
 * longer holds says so instead of showing its id (golden rule 7).
 */
const props = defineProps<{ metrics: TimeInStatusMetrics; statusName: (id: string) => string | undefined }>();
const { t } = useI18n();

const rows = computed(() => categoryRows(props.metrics, (id) => (id === undefined ? undefined : props.statusName(id))));
const open = ref<ReadonlySet<string>>(new Set());
const toggle = (category: string): void => {
  const next = new Set(open.value);
  if (!next.delete(category)) next.add(category);
  open.value = next;
};
const categoryName = (category: string): string => t(`tickets.category.${category}`);
</script>

<template>
  <div
    v-if="rows.length === 0"
    data-part="time-in-status-empty"
  >
    <UiState
      kind="empty"
      :title="t('analytics.timeInStatus.empty.title')"
      :description="t('analytics.timeInStatus.empty.text')"
    />
  </div>
  <section
    v-else
    class="cfg-card tis"
    aria-labelledby="time-in-status-report-title"
  >
    <h2
      id="time-in-status-report-title"
      class="tis__title"
    >
      {{ t('analytics.timeInStatus.title') }}
    </h2>
    <div class="tis__scroll">
      <table class="tis__table">
        <thead>
          <tr>
            <th
              rowspan="2"
              scope="col"
            >
              {{ t('analytics.timeInStatus.table.category') }}
            </th>
            <th
              rowspan="2"
              scope="col"
            >
              {{ t('analytics.timeInStatus.table.tickets') }}
            </th>
            <th
              colspan="2"
              scope="colgroup"
            >
              {{ t('analytics.timeInStatus.wallClock') }}
            </th>
            <th
              colspan="2"
              scope="colgroup"
            >
              {{ t('analytics.timeInStatus.business') }}
            </th>
          </tr>
          <tr>
            <th scope="col">
              {{ t('analytics.timeInStatus.table.total') }}
            </th>
            <th scope="col">
              {{ t('analytics.timeInStatus.table.average') }}
            </th>
            <th scope="col">
              {{ t('analytics.timeInStatus.table.total') }}
            </th>
            <th scope="col">
              {{ t('analytics.timeInStatus.table.average') }}
            </th>
          </tr>
        </thead>
        <tbody
          v-for="row in rows"
          :key="row.category"
        >
          <tr
            data-part="time-in-status-category"
            :data-category="row.category"
          >
            <th scope="row">
              <button
                type="button"
                class="tis__toggle"
                :aria-expanded="open.has(row.category)"
                :aria-label="t(open.has(row.category) ? 'analytics.timeInStatus.collapse' : 'analytics.timeInStatus.expand', { category: categoryName(row.category) })"
                data-part="time-in-status-category-toggle"
                @click="toggle(row.category)"
              >
                <span
                  class="tis__chevron"
                  aria-hidden="true"
                >{{ open.has(row.category) ? '▾' : '▸' }}</span>
                <span data-part="time-in-status-category-name">{{ categoryName(row.category) }}</span>
              </button>
            </th>
            <td data-part="time-in-status-tickets">
              {{ row.ticketCount }}
            </td>
            <td data-part="time-in-status-wall-total">
              {{ formatDuration(row.totalSeconds) }}
            </td>
            <td data-part="time-in-status-wall-average">
              {{ formatDuration(row.averageSeconds) }}
            </td>
            <td data-part="time-in-status-business-total">
              {{ formatDuration(row.totalBusinessSeconds) }}
            </td>
            <td data-part="time-in-status-business-average">
              {{ formatDuration(row.averageBusinessSeconds) }}
            </td>
          </tr>
          <template v-if="open.has(row.category)">
            <tr
              v-for="status in row.statuses"
              :key="status.statusId"
              class="tis__status"
              data-part="time-in-status-status"
            >
              <th
                scope="row"
                :class="{ 'tis__name--muted': status.name === null }"
                data-part="time-in-status-status-name"
              >
                {{ status.name ?? t('analytics.timeInStatus.removedStatus') }}
              </th>
              <td>{{ status.ticketCount }}</td>
              <td data-part="time-in-status-wall-total">
                {{ formatDuration(status.totalSeconds) }}
              </td>
              <td data-part="time-in-status-wall-average">
                {{ formatDuration(status.averageSeconds) }}
              </td>
              <td data-part="time-in-status-business-total">
                {{ formatDuration(status.totalBusinessSeconds) }}
              </td>
              <td data-part="time-in-status-business-average">
                {{ formatDuration(status.averageBusinessSeconds) }}
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <p class="tis__note">
      {{ t('analytics.timeInStatus.note') }}
    </p>
  </section>
</template>

<style scoped>
.tis {
  display: grid;
  gap: var(--space-3);
}
.tis__title {
  margin: 0;
  font-size: var(--text-md);
}
.tis__scroll {
  overflow-x: auto;
}
.tis__table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.tis__table th,
.tis__table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}
.tis__table th:first-child {
  text-align: left;
  white-space: normal;
}
.tis__table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}
.tis__table tbody th {
  font-weight: 400;
}
.tis__toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-weight: 600;
  color: inherit;
  cursor: pointer;
}
.tis__chevron {
  width: 1em;
}
.tis__status th {
  padding-inline-start: var(--space-6);
}
.tis__status td,
.tis__status th {
  color: var(--color-ink-muted);
}
.tis__name--muted {
  font-style: italic;
}
.tis__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
