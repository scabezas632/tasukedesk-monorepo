<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ReportDashboard } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../../components/config/UnsavedChangesDialog.vue';
import DashboardEditor from '../../../../components/reports/dashboards/DashboardEditor.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { useDashboardSources } from '../../../../composables/useDashboardSources';
import { namesDashboard, useStoredDashboard } from '../../../../composables/useStoredDashboard';
import { useUnsavedChanges } from '../../../../composables/useUnsavedChanges';

definePageMeta({ validate: (route) => namesDashboard(route) });

/** The editor of one report dashboard of the product in use (ADR-0192 §4). */
const HOME = '/product/dashboards';
const { t } = useI18n();
const router = useRouter();
const { list, productName, state: ownState, code: ownCode, forbidden, administers, sources, retry } = useDashboardSources();
const { id, dashboard: stored, gone, state, code, refresh } = useStoredDashboard<ReportDashboard>({ url: list, state: ownState, code: ownCode }, { fresh: true });
useHead({ title: () => stored.value?.name ?? t('analytics.dashboards.editor.editTitle') });

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.path !== from.path);
const back = computed(() => `${HOME}/${id.value}`);
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.dashboards.editor.editTitle')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="gone || !stored ? { to: HOME, label: t('analytics.dashboards.title') } : { to: back, label: stored.name }"
    @retry="retry().then(() => refresh())"
  >
    <UiState
      v-if="gone"
      kind="empty"
      :title="t('analytics.dashboards.gone.title')"
      :description="t('analytics.dashboards.gone.text')"
    />
    <DashboardEditor
      v-else-if="stored && list"
      :key="stored.id"
      :url="list"
      :stored="stored"
      :administers="administers"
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
