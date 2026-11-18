<script setup lang="ts">
import { computed, ref } from 'vue';
import type { InternalRequestMetrics, ProductsSatisfactionSurveyBreakdown200, ProductsSatisfactionSurveyMetrics200, SatisfactionSurveySettings } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import InternalRequestMetricsCard from '../../components/config/InternalRequestMetricsCard.vue';
import SatisfactionBreakdownTable from '../../components/config/SatisfactionBreakdownTable.vue';
import SatisfactionReportPanel from '../../components/config/SatisfactionReportPanel.vue';
import ReportEntryFilters from '../../components/reports/ReportEntryFilters.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiState from '../../components/ui/UiState.vue';
import { problemCode } from '../../utils/problem';
import { useProductAliases } from '../../composables/useProductAliases';
import { entryFilterParams } from '../../utils/report-entry-filters';
import { createLookup } from '../../utils/directory';
import { seesSatisfactionReport } from '../../utils/navigation';
import { breakdownDimensions, breakdownRows, defaultReportRange, isPeriodTooLong, reportPeriod } from '../../utils/satisfaction-report';
import type { BreakdownDimension } from '../../utils/satisfaction-report';

/**
 * «Producto › Informe de satisfacción» (ADR-0086 §7): the CSAT of the surveys sent in a period of days, for the roles of the product that reach the minimum its survey settings choose
 * (ADR-0089 §3, PRODUCT_ADMIN by default). Every member of the product opens the screen and the API decides: its refusal shows the screen as reserved, never as a failure. The days are the agent's,
 * sent as the instants of local midnight: the first day's and the one after the last day (the API's `to` is exclusive). While a period is read the previous one's figures are hidden, never shown under
 * the new dates. The report counts reasons by id (ADR-0089 §2): their current names come from the product's survey settings, which every member reads (ADR-0038).
 * Under it, the same figures by one dimension (team, agent, topic, channel), named from the product's directory; by agent only for who reaches SUPERVISOR (the API's rule).
 * Last, the tickets of the product that waited on other products in the same period (ADR-0110 §6), which the API shows to the same roles as the report.
 */
const { t } = useI18n();
const api = useApi();
const { productId, productName, administers, directory, state: screenState, code, retry } = useConfigScreen({ entitled: 'member' });
const { agent } = useWorkspace();

const initial = defaultReportRange(new Date());
const start = ref(initial.start);
const end = ref(initial.end);
const period = computed(() => reportPeriod(start.value, end.value));
const ready = computed(() => screenState.value === 'ready' && productId.value !== undefined);
// ADR-0116 §15: the report keeps only the tickets of a group, or of an alias, among the aliases that point at the product ('' is every ticket).
const { aliases } = useProductAliases(computed(() => (ready.value ? productId.value : undefined))); // read only once the screen is the member's
const groupId = ref('');
const aliasId = ref('');
const entry = computed(() => entryFilterParams(groupId.value, aliasId.value));
const entryKey = computed(() => `${groupId.value}-${aliasId.value}`);

const {
  data: metrics,
  error: metricsError,
  status: metricsStatus,
  refresh,
} = useAsyncData(
  () => `satisfaction-report-${productId.value ?? 'none'}-${period.value?.from ?? ''}-${period.value?.to ?? ''}-${entryKey.value}`,
  () => {
    const range = period.value;
    if (!ready.value || range === undefined) return Promise.resolve(null);
    const query = new URLSearchParams({ from: range.from, to: range.to, ...entry.value }).toString();
    return api<ProductsSatisfactionSurveyMetrics200>(`/api/products/${productId.value}/satisfaction-survey/metrics?${query}`);
  },
  { watch: [productId, period, ready, entry] },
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
const dimensions = computed(() => breakdownDimensions(agent.value !== undefined && seesSatisfactionReport(agent.value, productId.value, 'SUPERVISOR')));
const chosenDimension = ref<BreakdownDimension>('ownerTeam');
// A choice the agent may no longer make (the role changed) falls back to the first one offered, in the selector too.
const dimension = computed<BreakdownDimension>({
  get: () => (dimensions.value.includes(chosenDimension.value) ? chosenDimension.value : 'ownerTeam'),
  set: (value) => {
    chosenDimension.value = value;
  },
});
const dimensionOptions = computed(() => dimensions.value.map((value) => ({ value, label: t(`config.satisfactionReport.breakdown.dimensions.${value}`) })));
// A period longer than the API reads is said on the end date, like a backwards one, not as a failed read with a retry that would fail again.
const tooLong = computed(() => metricsError.value !== null && metricsError.value !== undefined && isPeriodTooLong(metricsError.value));
const failure = computed(() => metricsError.value ?? settingsError.value ?? undefined);
// The breakdown is read only while its card can show: a period with surveys sent and no failed read of the report.
const breakdownShown = computed(() => ready.value && period.value !== undefined && failure.value === undefined && (metrics.value?.sentCount ?? 0) > 0);
const {
  data: breakdown,
  error: breakdownError,
  status: breakdownStatus,
  refresh: refreshBreakdown,
} = useAsyncData(
  () => `satisfaction-report-breakdown-${productId.value ?? 'none'}-${period.value?.from ?? ''}-${period.value?.to ?? ''}-${dimension.value}-${entryKey.value}`,
  () => {
    const range = period.value;
    if (!breakdownShown.value || range === undefined) return Promise.resolve(null);
    const query = new URLSearchParams({ from: range.from, to: range.to, dimension: dimension.value, ...entry.value }).toString();
    return api<ProductsSatisfactionSurveyBreakdown200>(`/api/products/${productId.value}/satisfaction-survey/metrics/breakdown?${query}`);
  },
  { watch: [productId, period, breakdownShown, dimension, entry] },
);
// The internal request metrics are read once the report shows (the same roles read both), for the same period.
const internalShown = computed(() => ready.value && period.value !== undefined && failure.value === undefined && metrics.value !== null && metrics.value !== undefined);
const {
  data: internal,
  error: internalError,
  status: internalStatus,
  refresh: refreshInternal,
} = useAsyncData(
  () => `internal-request-metrics-${productId.value ?? 'none'}-${period.value?.from ?? ''}-${period.value?.to ?? ''}`,
  () => {
    const range = period.value;
    if (!internalShown.value || range === undefined) return Promise.resolve(null);
    const query = new URLSearchParams({ from: range.from, to: range.to }).toString();
    return api<InternalRequestMetrics>(`/api/products/${productId.value}/internal-request-metrics?${query}`);
  },
  { watch: [productId, period, internalShown] },
);
const lookup = computed(() => createLookup(directory.value));
// The rows of the dimension asked for only: while another one is read, none of the previous one's.
const rows = computed(() => (breakdown.value && breakdown.value.dimension === dimension.value ? breakdownRows(breakdown.value.groups, dimension.value, lookup.value) : undefined));
const readAgain = (): Promise<unknown> => Promise.all([refresh(), refreshSettings(), refreshBreakdown(), refreshInternal()]);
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
    section="satisfaction"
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
            :error="period === undefined ? t('config.satisfactionReport.range.invalid') : tooLong ? t('config.satisfactionReport.range.tooLong') : undefined"
            :hint="t('config.satisfactionReport.range.hint')"
            data-part="csat-report-end"
          />
        </div>
      </fieldset>
      <ReportEntryFilters
        v-model:group-id="groupId"
        v-model:alias-id="aliasId"
        :aliases="aliases"
        id-prefix="csat-report-filter"
      />
      <template v-if="period && !tooLong">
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
        <template v-else>
          <SatisfactionReportPanel
            :metrics="metrics"
            :reasons="settings.lowRatingReasons"
            :settings-to="administers ? '/product/satisfaction-survey' : undefined"
          />
          <section
            v-if="metrics.sentCount > 0"
            class="cfg-card csat-report__breakdown"
            aria-labelledby="csat-report-breakdown"
            data-part="csat-report-breakdown"
          >
            <div class="csat-report__breakdown-head">
              <h2 id="csat-report-breakdown">
                {{ t('config.satisfactionReport.breakdown.title') }}
              </h2>
              <UiSelect
                v-model="dimension"
                compact
                :label="t('config.satisfactionReport.breakdown.dimension')"
                :options="dimensionOptions"
                data-part="csat-report-breakdown-dimension"
              />
            </div>
            <UiState
              v-if="breakdownError"
              kind="error"
              :code="problemCode(breakdownError)"
            >
              <template #actions>
                <UiButton
                  variant="secondary"
                  @click="refreshBreakdown()"
                >
                  {{ t('common.retry') }}
                </UiButton>
              </template>
            </UiState>
            <UiState
              v-else-if="!rows || breakdownStatus === 'pending'"
              kind="loading"
              :title="t('common.loading')"
            />
            <SatisfactionBreakdownTable
              v-else
              :rows="rows"
              :dimension="dimension"
            />
          </section>
          <UiState
            v-if="internalError"
            kind="error"
            :code="problemCode(internalError)"
            data-part="internal-request-metrics-error"
          >
            <template #actions>
              <UiButton
                variant="secondary"
                @click="refreshInternal()"
              >
                {{ t('common.retry') }}
              </UiButton>
            </template>
          </UiState>
          <UiState
            v-else-if="!internal || internalStatus === 'pending'"
            kind="loading"
            :title="t('common.loading')"
          />
          <InternalRequestMetricsCard
            v-else
            :metrics="internal"
          />
        </template>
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
.csat-report__breakdown {
  display: grid;
  gap: var(--space-3);
}
.csat-report__breakdown-head {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: var(--space-3);
}
.csat-report__breakdown-head h2 {
  margin: 0;
  font-size: var(--text-md);
}
.csat-report__dates {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(12rem, 16rem));
}
</style>
