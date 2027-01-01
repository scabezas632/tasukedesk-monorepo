<script setup lang="ts">
import { computed, ref } from 'vue';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import DashboardEditor from '../../../components/reports/dashboards/DashboardEditor.vue';
import { ORGANIZATION_REPORTS, useOrganizationReportSources } from '../../../composables/useOrganizationReports';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { buildsOrganizationReports } from '../../../utils/navigation';

/** A new report dashboard of several products (ADR-0192 §8). Nothing exists until it is saved; then the page is the dashboard's. */
const { t } = useI18n();
const router = useRouter();
const { agent, url, products, sources, state: ownState, code, forbidden, retry } = useOrganizationReportSources();
const state = computed(() => (ownState.value === 'ready' && agent.value !== undefined && !buildsOrganizationReports(agent.value) ? 'forbidden' : ownState.value));
useHead({ title: () => t('analytics.dashboards.editor.new') });

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => false);
</script>

<template>
  <ConfigPage
    audience="platform"
    :title="t('analytics.dashboards.editor.new')"
    product-name=""
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: ORGANIZATION_REPORTS, label: t('analytics.organizationDashboards.title') }"
    @retry="retry"
  >
    <DashboardEditor
      :url="url"
      :products="products"
      :sources="sources"
      @dirty="dirty = $event"
      @saved="router.replace(`${ORGANIZATION_REPORTS}/${$event}`)"
      @cancel="router.push(ORGANIZATION_REPORTS)"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
