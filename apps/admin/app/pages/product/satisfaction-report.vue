<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ProductsSatisfactionSurveyMetrics200, SatisfactionSurveySettings } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import SatisfactionReportPanel from '../../components/config/SatisfactionReportPanel.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiState from '../../components/ui/UiState.vue';
import { problemCode } from '../../utils/problem';
import { defaultReportRange, reportPeriod } from '../../utils/satisfaction-report';

/**
 * «Producto › Informe de satisfacción» (ADR-0086 §7): the CSAT of the surveys sent in a period of days, for the roles of the product that reach the minimum its survey settings choose
 * (ADR-0089 §3, PRODUCT_ADMIN by default). Every member of the product opens the screen and the API decides: its refusal shows the screen as reserved, never as a failure. The days are the agent's,
 * sent as the instants of local midnight: the first day's and the one after the last day (the API's `to` is exclusive). While a period is read the previous one's figures are hidden, never shown under
 * the new dates. The report counts reasons by id (ADR-0089 §2): their current names come from the product's survey settings, which every member reads (ADR-0038).
 */
const { t } = useI18n();
const api = useApi();
const { productId, productName, administers, state: screenState, code, retry } = useConfigScreen({ entitled: 'member' });

const initial = defaultReportRange(new Date());
const start = ref(initial.start);
const end = ref(initial.end);
const period = computed(() => reportPeriod(start.value, end.value));
const ready = computed(() => screenState.value === 'ready' && productId.value !== undefined);

const {
  data: metrics,
  error: metricsError,
  status: metricsStatus,
  refresh,
} = useAsyncData(
  () => `satisfaction-report-${productId.value ?? 'none'}-${period.value?.from ?? ''}-${period.value?.to ?? ''}`,
  () => {
    const range = period.value;
    if (!ready.value || range === undefined) return Promise.resolve(null);
    const query = new URLSearchParams({ from: range.from, to: range.to }).toString();
    return api<ProductsSatisfactionSurveyMetrics200>(`/api/products/${productId.value}/satisfaction-survey/metrics?${query}`);
  },
  { watch: [productId, period, ready] },
);
const {
  data: settings,
  error: settingsError,
  refresh: refreshSettings,
} = useAsyncData(
  () => `satisfaction-report-reasons-${productId.value ?? 'none'}`,
  () => (ready.value ? api<SatisfactionSurveySettings>(`/api/products/${productId.value}/satisfaction-survey`) : Promise.resolve(null)),
  { watch: [productId, ready] },
);
const failure = computed(() => metricsError.value ?? settingsError.value ?? undefined);
const readAgain = (): Promise<unknown> => Promise.all([refresh(), refreshSettings()]);
// The product keeps the report for higher roles (ADR-0089 §3): the screen is reserved, with no retry, whatever was read before.
const refused = computed(() => metricsError.value !== null && metricsError.value !== undefined && problemCode(metricsError.value) === 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
const state = computed(() => (refused.value ? 'forbidden' : screenState.value));
// A member below the product's minimum role is told the report is kept for other roles; who has no role in the product, that it needs one.
const forbidden = computed(() =>
  refused.value
    ? { title: t('config.satisfactionReport.forbidden.title'), text: t('config.satisfactionReport.forbidden.text', { product: productName.value }) }
    : { title: t('config.satisfactionReport.notMember.title'), text: t('config.satisfactionReport.notMember.text', { product: productName.value }) },
);
useHead({ title: () => t('config.satisfactionReport.title') });
</script>

<template>
  <ConfigPage
    group="tickets"
    :title="t('config.satisfactionReport.title')"
    :description="t('config.satisfactionReport.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    @retry="retry().then(readAgain)"
  >
    <div
      v-if="ready"
      class="csat-report"
    >
      <fieldset class="csat-report__range">
        <legend>{{ t('config.satisfactionReport.range.label') }}</legend>
        <div class="csat-report__dates">
          <UiInput
            v-model="start"
            type="date"
            :label="t('config.satisfactionReport.range.start')"
            data-part="csat-report-start"
          />
          <UiInput
            v-model="end"
            type="date"
            :label="t('config.satisfactionReport.range.end')"
            :error="period === undefined ? t('config.satisfactionReport.range.invalid') : undefined"
            :hint="t('config.satisfactionReport.range.hint')"
            data-part="csat-report-end"
          />
        </div>
      </fieldset>
      <template v-if="period">
        <UiState
          v-if="failure"
          kind="error"
          :code="problemCode(failure)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="readAgain()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="!metrics || !settings || metricsStatus === 'pending'"
          kind="loading"
          :title="t('common.loading')"
        />
        <SatisfactionReportPanel
          v-else
          :metrics="metrics"
          :reasons="settings.lowRatingReasons"
          :settings-to="administers ? '/product/satisfaction-survey' : undefined"
        />
      </template>
    </div>
  </ConfigPage>
</template>

<style scoped>
.csat-report {
  display: grid;
  gap: var(--space-5);
}
.csat-report__range {
  margin: 0;
  padding: 0;
  border: 0;
}
.csat-report__range legend {
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}
.csat-report__dates {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(12rem, 16rem));
}
</style>
