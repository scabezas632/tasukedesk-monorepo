<script setup lang="ts">
import { computed } from 'vue';
import type { OrganizationReportDashboard } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import DashboardView from '../../../../components/reports/dashboards/DashboardView.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { ORGANIZATION_REPORTS, useOrganizationReports } from '../../../../composables/useOrganizationReports';
import { namesDashboard, useStoredDashboard } from '../../../../composables/useStoredDashboard';
import { createLookup, EMPTY_DIRECTORY } from '../../../../utils/directory';
import { buildsReportOf } from '../../../../utils/navigation';

definePageMeta({ validate: (route) => namesDashboard(route) });

/** One report dashboard of several products (ADR-0192 §8). Who supervises all of them edits and deletes it from here. The status of a ticket is told by its category, which means the same in every product. */
const { t } = useI18n();
const { agent, url: list, state: ownState, code: ownCode, forbidden, nameOf, namesOf, retry } = useOrganizationReports();
const { dashboard, url, gone, state, code, refresh } = useStoredDashboard<OrganizationReportDashboard>({ url: list, state: ownState, code: ownCode });
const builds = computed(() => agent.value !== undefined && dashboard.value !== undefined && buildsReportOf(agent.value, dashboard.value.productIds));
const NO_NAMES = createLookup(EMPTY_DIRECTORY);
const title = computed(() => dashboard.value?.name ?? t('analytics.organizationDashboards.title'));
useHead({ title });
</script>

<template>
  <ConfigPage
    audience="platform"
    :title="title"
    :description="dashboard ? namesOf(dashboard.productIds) : undefined"
    product-name=""
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: ORGANIZATION_REPORTS, label: t('analytics.organizationDashboards.title') }"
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
      :home="ORGANIZATION_REPORTS"
      :builds="builds"
      :zone-of="nameOf(dashboard.productIds[0])"
      :lookup="NO_NAMES"
    />
  </ConfigPage>
</template>
