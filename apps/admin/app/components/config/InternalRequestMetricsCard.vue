<script setup lang="ts">
import type { InternalRequestMetrics } from '@tasuke/sdk';
import { waitingParts } from '../../utils/internal-request-metrics';

/**
 * The internal request metrics of a period (ADR-0110 §6), presentational: the tickets of the product that depended on another product and the time they waited, in
 * total and by destination product as the API ordered them (longest wait first). A stretch waiting on two products counts in both, which the card says under the table.
 */
defineProps<{ metrics: InternalRequestMetrics }>();
const { t } = useI18n();

const waiting = (seconds: number): string => {
  const parts = waitingParts(seconds);
  return t(`config.internalRequestMetrics.duration.${parts.unit}`, { ...parts });
};
</script>

<template>
  <section
    class="cfg-card irm"
    aria-labelledby="internal-request-metrics"
    data-part="internal-request-metrics"
  >
    <h2 id="internal-request-metrics">
      {{ t('config.internalRequestMetrics.title') }}
    </h2>
    <p class="irm__hint">
      {{ t('config.internalRequestMetrics.description') }}
    </p>
    <p
      v-if="metrics.ticketCount === 0"
      class="irm__hint"
      data-part="internal-request-metrics-empty"
    >
      {{ t('config.internalRequestMetrics.empty') }}
    </p>
    <template v-else>
      <dl class="irm__totals">
        <div data-part="internal-request-metrics-tickets">
          <dt>{{ t('config.internalRequestMetrics.tickets') }}</dt>
          <dd class="irm__value">
            {{ metrics.ticketCount }}
          </dd>
        </div>
        <div data-part="internal-request-metrics-waiting">
          <dt>{{ t('config.internalRequestMetrics.waiting') }}</dt>
          <dd class="irm__value">
            {{ waiting(metrics.waitingSeconds) }}
          </dd>
          <dd class="irm__hint">
            {{ t('config.internalRequestMetrics.waitingHint') }}
          </dd>
        </div>
      </dl>
      <div class="irm__scroll">
        <table class="irm__table">
          <thead>
            <tr>
              <th scope="col">
                {{ t('config.internalRequestMetrics.product') }}
              </th>
              <th scope="col">
                {{ t('config.internalRequestMetrics.ticketCount') }}
              </th>
              <th scope="col">
                {{ t('config.internalRequestMetrics.waitingTime') }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in metrics.byProduct"
              :key="row.productId"
              data-part="internal-request-metrics-row"
            >
              <th
                scope="row"
                :class="{ 'irm__name--muted': row.name === null }"
              >
                {{ row.name ?? t('config.internalRequestMetrics.unknownProduct') }}
              </th>
              <td>{{ row.ticketCount }}</td>
              <td>{{ waiting(row.waitingSeconds) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p
        class="irm__hint"
        data-part="internal-request-metrics-overlap"
      >
        {{ t('config.internalRequestMetrics.overlap') }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.irm {
  display: grid;
  gap: var(--space-3);
}
.irm h2 {
  margin: 0;
  font-size: var(--text-md);
}
.irm__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.irm__totals {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  margin: 0;
}
.irm__totals dt {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.irm__totals dd {
  margin: 0;
}
.irm__value {
  font-size: var(--text-xl);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.irm__scroll {
  overflow-x: auto;
}
.irm__table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.irm__table th,
.irm__table td {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  text-align: right;
  white-space: nowrap;
}
.irm__table th:first-child {
  text-align: left;
  white-space: normal;
}
.irm__table thead th {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}
.irm__table tbody th {
  font-weight: 400;
}
.irm__name--muted {
  color: var(--color-ink-muted);
}
</style>
