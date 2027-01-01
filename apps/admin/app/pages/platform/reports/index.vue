<script setup lang="ts">
import { computed } from 'vue';
import type { OrganizationReportDashboardListItem } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import DashboardList from '../../../components/reports/dashboards/DashboardList.vue';
import { ORGANIZATION_REPORTS, useOrganizationReports } from '../../../composables/useOrganizationReports';
import { buildsOrganizationReports } from '../../../utils/navigation';
import { MAX_DASHBOARDS } from '../../../utils/report-draft';

/** «Organización › Informes» (ADR-0192 §8): the report dashboards of several products that the agent's roles reach. Who supervises two products or more creates them, and is also told whom each one is for. */
const { t } = useI18n();
const { agent, url, state, code, forbidden, namesOf, retry } = useOrganizationReports();
const builds = computed(() => agent.value !== undefined && buildsOrganizationReports(agent.value));
const say = (key: string, params: Record<string, unknown> = {}): string => t(`analytics.organizationDashboards.${key}`, params);
const factsOf = ({ productIds, minimumRole }: OrganizationReportDashboardListItem): string[] => [namesOf(productIds), ...(builds.value ? [say(`seenBy.${minimumRole}`)] : [])];
const none = computed(() => ({ title: say('none.title'), text: say(`none.${builds.value ? 'builder' : 'reader'}`) }));
useHead({ title: () => say('title') });
</script>

<template>
  <ConfigPage
    audience="platform"
    :title="say('title')"
    :description="say('description')"
    product-name=""
    :state="state"
    :code="code"
    :forbidden="forbidden"
    @retry="retry"
  >
    <DashboardList
      :url="url"
      :home="ORGANIZATION_REPORTS"
      :builds="builds"
      :limit="say('limit', { count: MAX_DASHBOARDS })"
      :none="none"
      :facts-of="factsOf"
    />
  </ConfigPage>
</template>
