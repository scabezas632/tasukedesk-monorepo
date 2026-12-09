<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TimeInStatusMetrics, TimeInStatusReportSettings } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import TimeInStatusReport from '../../components/analytics/TimeInStatusReport.vue';
import TimeInStatusReportSettingsControl from '../../components/analytics/TimeInStatusReportSettings.vue';
import ReportEntryFilters from '../../components/reports/ReportEntryFilters.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiDateRange from '../../components/ui/UiDateRange.vue';
import UiState from '../../components/ui/UiState.vue';
import type { DayRange } from '../../utils/calendar';
import { createLookup } from '../../utils/directory';
import { problemCode } from '../../utils/problem';
import { useProductAliases } from '../../composables/useProductAliases';
import { entryFilterParams } from '../../utils/report-entry-filters';
import { defaultReportRange, isPeriodTooLong, reportPeriod } from '../../utils/satisfaction-report';
import { isPeriodTooLarge } from '../../utils/time-in-status-report';

/**
 * «Producto › Tiempo en estado» (ADR-0114): the time the tickets of a product spent in each status in a period of days, by category with the detail by status, for the roles of the product that
 * reach the minimum role its PRODUCT_ADMIN chose (PRODUCT_ADMIN by default; a setting apart from the CSAT report's). Every member of the product opens the screen and the API decides: its refusal
 * shows the screen as reserved, never as a failure. The days are the agent's, sent as the instants of local midnight: the first day's and the one after the last day (the API's `to` is exclusive).
 * The days are picked on a calendar whose end is optional: with no end, the period runs through today, and no day after today is offered. While a period is read the previous one's
 * figures are hidden, never shown under the new dates. A period longer than 366 days, or one that holds more tickets than the API reads, is said on the period, asking for a shorter one. The API answers ids only: the statuses are named from the product's catalog. Only the PRODUCT_ADMIN sees (and reads) the setting.
 */
const { t } = useI18n();
const api = useApi();
const refreshSetting = (): Promise<unknown> => refreshSettings();
const { productId, productName, administers, directory, state: screenState, code, retry, submit } = useConfigScreen({ entitled: 'member', alsoRefresh: refreshSetting });

const initial = defaultReportRange(new Date());
/** The day a period left with no end runs through (the calendar's open end, «hasta hoy»), and the last day the calendar offers. */
const today = initial.end;
const start = ref(initial.start);
/** `undefined` while the agent leaves the end open: the period then runs through today. */
const end = ref<string | undefined>(initial.end);
const range = computed<DayRange>({
  get: () => ({ start: start.value, ...(end.value === undefined ? {} : { end: end.value }) }),
  set: (picked) => {
    start.value = picked.start ?? start.value;
    end.value = picked.end;
  },
});
const period = computed(() => reportPeriod(start.value, end.value ?? today));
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
  () => `time-in-status-${productId.value ?? 'none'}-${period.value?.from ?? ''}-${period.value?.to ?? ''}-${entryKey.value}`,
  () => {
    const range = period.value;
    if (!ready.value || range === undefined) return Promise.resolve(null);
    const query = new URLSearchParams({ from: range.from, to: range.to, ...entry.value }).toString();
    return api<TimeInStatusMetrics>(`/api/products/${productId.value}/time-in-status-metrics?${query}`);
  },
  { watch: [productId, period, ready, entry] },
);
// Only who administers the product reads the setting that chooses the role (ADR-0114): the others never see the control.
const {
  data: settings,
  error: settingsError,
  refresh: refreshSettings,
} = useAsyncData(
  () => `time-in-status-setting-${productId.value ?? 'none'}`,
  () => (ready.value && administers.value ? api<TimeInStatusReportSettings>(`/api/products/${productId.value}/time-in-status-report`) : Promise.resolve(null)),
  { watch: [productId, ready, administers] },
);

const lookup = computed(() => createLookup(directory.value));
const failed = computed(() => metricsError.value !== null && metricsError.value !== undefined);
const tooLong = computed(() => failed.value && isPeriodTooLong(metricsError.value));
const tooLarge = computed(() => failed.value && isPeriodTooLarge(metricsError.value));
const failure = computed(() => (tooLong.value || tooLarge.value ? undefined : (metricsError.value ?? undefined)));
const readAgain = (): Promise<unknown> => Promise.all([refresh(), refreshSettings()]);
// The product keeps the report for higher roles: the screen is reserved, with no retry, whatever was read before.
const refused = computed(() => failed.value && problemCode(metricsError.value) === 'PRODUCT_ADMINISTRATION_NOT_ALLOWED');
const state = computed(() => (refused.value ? 'forbidden' : screenState.value));
// A member below the product's minimum role is told the report is kept for other roles; who has no role in the product, that it needs one.
const forbidden = computed(() =>
  refused.value
    ? { title: t('analytics.timeInStatus.forbidden.title'), text: t('analytics.timeInStatus.forbidden.text', { product: productName.value }) }
    : { title: t('analytics.timeInStatus.notMember.title'), text: t('analytics.timeInStatus.notMember.text', { product: productName.value }) },
);
useHead({ title: () => t('analytics.timeInStatus.title') });
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.timeInStatus.title')"
    :description="t('analytics.timeInStatus.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    @retry="retry().then(readAgain)"
  >
    <div
      v-if="ready"
      class="tis-page"
    >
      <section
        v-if="administers && (settings || settingsError)"
        class="cfg-card"
        data-part="time-in-status-setting"
      >
        <UiState
          v-if="settingsError"
          kind="error"
          :code="problemCode(settingsError)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="refreshSettings()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <TimeInStatusReportSettingsControl
          v-else-if="settings && productId"
          :product-id="productId"
          :minimum-role="settings.minimumRole"
          :can-change="administers"
          :submit="submit"
        />
      </section>
      <UiDateRange
        v-model="range"
        :label="t('analytics.timeInStatus.range.label')"
        open-end="today"
        :clearable="false"
        :max="today"
        :today="today"
        :hint="t('analytics.timeInStatus.range.hint')"
        :error="period === undefined ? t('analytics.timeInStatus.range.invalid') : tooLong ? t('analytics.timeInStatus.range.tooLong') : tooLarge ? t('analytics.timeInStatus.range.tooLarge') : undefined"
        part="time-in-status-range"
      />
      <ReportEntryFilters
        v-model:group-id="groupId"
        v-model:alias-id="aliasId"
        :aliases="aliases"
        id-prefix="time-in-status-filter"
      />
      <template v-if="period && !tooLong && !tooLarge">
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
          v-else-if="!metrics || metricsStatus === 'pending'"
          kind="loading"
          :title="t('common.loading')"
        />
        <TimeInStatusReport
          v-else
          :metrics="metrics"
          :status-name="lookup.statusName"
        />
      </template>
    </div>
  </ConfigPage>
</template>

<style scoped>
.tis-page {
  display: grid;
  gap: var(--space-5);
}
</style>
