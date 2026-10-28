<script setup lang="ts">
import { computed } from 'vue';
import type { ProductsSatisfactionSurveyMetrics200 } from '@tasuke/sdk';
import { distributionByScale } from '../../utils/satisfaction-report';
import UiState from '../ui/UiState.vue';

/**
 * The CSAT report of a period (ADR-0086 §7), presentational: what the API answered for the surveys sent in it. A percentage the API could not compute (nobody to divide by) is «no data», never
 * a 0; a period where nothing was sent shows the empty state and a way to the survey's settings instead of a row of zeros.
 */
/** `settingsTo`: where the survey is configured, for who may change it (the administrator); without it the empty report offers no link. */
const props = defineProps<{ metrics: ProductsSatisfactionSurveyMetrics200; settingsTo?: string | undefined }>();
const { t, te } = useI18n();

const empty = computed(() => props.metrics.sentCount === 0);
const distribution = computed(() => distributionByScale(props.metrics.ratingDistribution));
const percent = (value: number): string => t('config.satisfactionReport.percent', { value });
const ratingLabel = (scale: string, rating: number): string => {
  const key = `config.satisfactionReport.rating.${scale}.${String(rating)}`;
  return te(key) ? t(key) : String(rating);
};
const tiles = computed(() => [
  { part: 'csat-report-csat', label: t('config.satisfactionReport.csat.label'), hint: t('config.satisfactionReport.csat.hint'), value: props.metrics.csatPercent, isPercent: true },
  { part: 'csat-report-response-rate', label: t('config.satisfactionReport.responseRate.label'), hint: t('config.satisfactionReport.responseRate.hint'), value: props.metrics.responseRatePercent, isPercent: true },
  { part: 'csat-report-sent', label: t('config.satisfactionReport.sent'), hint: undefined, value: props.metrics.sentCount, isPercent: false },
  { part: 'csat-report-responded', label: t('config.satisfactionReport.responded'), hint: undefined, value: props.metrics.respondedCount, isPercent: false },
]);
</script>

<template>
  <div
    v-if="empty"
    data-part="csat-report-empty"
  >
    <UiState
      kind="empty"
      :title="t('config.satisfactionReport.empty.title')"
      :description="t('config.satisfactionReport.empty.text')"
    >
      <template
        v-if="settingsTo"
        #actions
      >
        <NuxtLink
          :to="settingsTo"
          data-part="csat-report-settings"
        >
          {{ t('config.satisfactionReport.settings') }}
        </NuxtLink>
      </template>
    </UiState>
  </div>
  <div
    v-else
    class="report"
  >
    <dl class="report__tiles">
      <div
        v-for="tile in tiles"
        :key="tile.part"
        class="cfg-card report__tile"
        :data-part="tile.part"
      >
        <dt class="report__label">
          {{ tile.label }}
        </dt>
        <dd class="report__value">
          <template v-if="tile.value === null">
            <span aria-hidden="true">{{ t('config.satisfactionReport.noValue') }}</span>
            <span class="report__nodata">{{ t('config.satisfactionReport.noData') }}</span>
          </template>
          <template v-else>
            {{ tile.isPercent ? percent(tile.value) : tile.value }}
          </template>
        </dd>
        <dd
          v-if="tile.hint"
          class="report__hint"
        >
          {{ tile.hint }}
        </dd>
      </div>
    </dl>

    <section
      class="cfg-card report__section"
      aria-labelledby="csat-report-distribution"
    >
      <h2 id="csat-report-distribution">
        {{ t('config.satisfactionReport.distribution.title') }}
      </h2>
      <p
        v-if="distribution.length === 0"
        class="report__hint"
      >
        {{ t('config.satisfactionReport.distribution.empty') }}
      </p>
      <div
        v-for="group in distribution"
        :key="group.scale"
        class="report__scale"
      >
        <h3
          v-if="distribution.length > 1"
          class="report__label"
        >
          {{ t(`config.satisfactionSurvey.scale.${group.scale}`) }}
        </h3>
        <ul class="report__bars">
          <li
            v-for="row in group.ratings"
            :key="row.rating"
            class="report__bar-row"
            data-part="csat-report-rating"
          >
            <span
              class="report__bar-label"
              data-part="csat-report-rating-label"
            >{{ ratingLabel(group.scale, row.rating) }}</span>
            <span
              class="report__track"
              aria-hidden="true"
            >
              <span
                class="report__bar"
                data-part="csat-report-bar"
                :style="{ width: `${row.percent}%` }"
              />
            </span>
            <span class="report__bar-count">{{ t('config.satisfactionReport.distribution.count', { count: row.count, percent: row.percent }) }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section
      class="cfg-card report__section"
      aria-labelledby="csat-report-reasons"
    >
      <h2 id="csat-report-reasons">
        {{ t('config.satisfactionReport.reasons.title') }}
      </h2>
      <p
        v-if="metrics.lowRatingReasons.length === 0"
        class="report__hint"
      >
        {{ t('config.satisfactionReport.reasons.empty') }}
      </p>
      <ul
        v-else
        class="report__reasons"
      >
        <li
          v-for="reason in metrics.lowRatingReasons"
          :key="reason.reasonId"
          class="report__reason"
          data-part="csat-report-reason"
        >
          <span>{{ reason.text.trim() === '' ? t('config.satisfactionReport.reasons.unnamed') : reason.text }}</span>
          <span class="report__bar-count">{{ reason.count }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.report {
  display: grid;
  gap: var(--space-4);
}
.report__tiles {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
  margin: 0;
}
.report__tile dd {
  margin: 0;
}
.report__label {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
.report__value {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--text-xl);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.report__nodata,
.report__hint {
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}
.report__section h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--text-md);
}
.report__scale + .report__scale {
  margin-top: var(--space-4);
}
.report__bars,
.report__reasons {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.report__bar-row {
  display: grid;
  grid-template-columns: minmax(3rem, 8rem) 1fr auto;
  gap: var(--space-3);
  align-items: center;
}
.report__track {
  height: 0.75rem;
  border-radius: var(--radius-sm);
  background: var(--color-surface-sunken);
  overflow: hidden;
}
.report__bar {
  display: block;
  height: 100%;
  background: var(--color-action);
}
.report__bar-count {
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-muted);
}
.report__reason {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}
</style>
