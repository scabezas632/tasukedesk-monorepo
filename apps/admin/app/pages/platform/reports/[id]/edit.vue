<script setup lang="ts">
import { computed, ref } from 'vue';
import type { OrganizationReportDashboard } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../../components/config/UnsavedChangesDialog.vue';
import DashboardEditor from '../../../../components/reports/dashboards/DashboardEditor.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { ORGANIZATION_REPORTS, useOrganizationReportSources } from '../../../../composables/useOrganizationReports';
import { namesDashboard, useStoredDashboard } from '../../../../composables/useStoredDashboard';
import { useUnsavedChanges } from '../../../../composables/useUnsavedChanges';
import { buildsReportOf } from '../../../../utils/navigation';

definePageMeta({ validate: (route) => namesDashboard(route) });

/** The editor of one report dashboard of several products (ADR-0192 §8), for who supervises all of them: seeing it takes less. */
const { t } = useI18n();
const router = useRouter();
const { agent, url: list, products, sources, state: ownState, code: ownCode, forbidden, retry } = useOrganizationReportSources();
const { id, dashboard: stored, gone, state: storedState, code, refresh } = useStoredDashboard<OrganizationReportDashboard>({ url: list, state: ownState, code: ownCode }, { fresh: true });
const state = computed(() => (stored.value !== undefined && agent.value !== undefined && !buildsReportOf(agent.value, stored.value.productIds) ? 'forbidden' : storedState.value));
useHead({ title: () => stored.value?.name ?? t('analytics.dashboards.editor.editTitle') });

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.path !== from.path);
const back = computed(() => `${ORGANIZATION_REPORTS}/${id.value}`);
</script>

<template>
  <ConfigPage
    audience="platform"
    :title="t('analytics.dashboards.editor.editTitle')"
    product-name=""
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="gone || !stored ? { to: ORGANIZATION_REPORTS, label: t('analytics.organizationDashboards.title') } : { to: back, label: stored.name }"
    @retry="retry().then(() => refresh())"
  >
    <UiState
      v-if="gone"
      kind="empty"
      :title="t('analytics.dashboards.gone.title')"
      :description="t('analytics.dashboards.gone.text')"
    />
    <DashboardEditor
      v-else-if="stored"
      :key="stored.id"
      :url="list"
      :stored="stored"
      :products="products"
      :sources="sources"
      @dirty="dirty = $event"
      @saved="router.push(back)"
      @cancel="router.push(back)"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
