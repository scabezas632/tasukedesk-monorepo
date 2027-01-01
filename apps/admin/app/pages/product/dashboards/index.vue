<script setup lang="ts">
import { computed } from 'vue';
import type { ReportDashboardListItem } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import DashboardList from '../../../components/reports/dashboards/DashboardList.vue';
import { buildsDashboards } from '../../../utils/navigation';
import { MAX_DASHBOARDS } from '../../../utils/report-draft';

/** «Producto › Tableros» (ADR-0192): the report dashboards of a product that the agent's role reaches. Who builds them, a supervisor and above, is also told whom each one is for. */
const { t } = useI18n();
const { agent } = useWorkspace();
const { productId, productName, state, code, retry } = useConfigScreen({ entitled: 'member' });
const builds = computed(() => agent.value !== undefined && buildsDashboards(agent.value, productId.value));
const factsOf = ({ minimumRole }: ReportDashboardListItem): string[] => (builds.value ? [t(`analytics.dashboards.seenBy.${minimumRole}`)] : []);
const none = computed(() => ({ title: t('analytics.dashboards.none.title'), text: t(`analytics.dashboards.none.${builds.value ? 'builder' : 'reader'}`, { product: productName.value }) }));
const forbidden = computed(() => ({ title: t('analytics.dashboards.notMember.title'), text: t('analytics.dashboards.notMember.text', { product: productName.value }) }));
useHead({ title: () => t('analytics.dashboards.title') });
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.dashboards.title')"
    :description="t('analytics.dashboards.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    @retry="retry"
  >
    <DashboardList
      v-if="productId"
      :url="`/api/products/${productId}/report-dashboards`"
      home="/product/dashboards"
      :builds="builds"
      :limit="t('analytics.dashboards.editor.limit', { count: MAX_DASHBOARDS })"
      :none="none"
      :facts-of="factsOf"
    />
  </ConfigPage>
</template>
