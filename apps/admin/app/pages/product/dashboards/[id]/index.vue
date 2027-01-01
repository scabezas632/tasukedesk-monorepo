<script setup lang="ts">
import { computed } from 'vue';
import type { ReportDashboard } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import DashboardView from '../../../../components/reports/dashboards/DashboardView.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { namesDashboard, useStoredDashboard } from '../../../../composables/useStoredDashboard';
import { createLookup } from '../../../../utils/directory';
import { buildsDashboards } from '../../../../utils/navigation';

definePageMeta({ validate: (route) => namesDashboard(route) });

/** One report dashboard of the product in use (ADR-0192). Who builds them, a supervisor and above, edits and deletes it from here. */
const HOME = '/product/dashboards';
const { t } = useI18n();
const { agent } = useWorkspace();
const { productId, productName, directory, state: screenState, code: screenCode, retry } = useConfigScreen({ entitled: 'member' });
const list = computed(() => (productId.value === undefined ? undefined : `/api/products/${productId.value}/report-dashboards`));
const { dashboard, url, gone, state, code, refresh } = useStoredDashboard<ReportDashboard>({ url: list, state: screenState, code: screenCode });

const builds = computed(() => agent.value !== undefined && buildsDashboards(agent.value, productId.value));
const lookup = computed(() => createLookup(directory.value));
const forbidden = computed(() => ({ title: t('analytics.dashboards.notMember.title'), text: t('analytics.dashboards.notMember.text', { product: productName.value }) }));
const title = computed(() => dashboard.value?.name ?? t('analytics.dashboards.title'));
useHead({ title });
</script>

<template>
  <ConfigPage
    section="reports"
    :title="title"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: HOME, label: t('analytics.dashboards.title') }"
    @retry="retry().then(() => refresh())"
  >
    <UiState
      v-if="gone"
      kind="empty"
      :title="t('analytics.dashboards.gone.title')"
      :description="t('analytics.dashboards.gone.text')"
    />
    <DashboardView
      v-else-if="dashboard"
      :dashboard="dashboard"
      :url="url"
      :home="HOME"
      :builds="builds"
      :zone-of="productName"
      :lookup="lookup"
    />
  </ConfigPage>
</template>
