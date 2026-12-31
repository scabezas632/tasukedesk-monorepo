<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ReportDashboard } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../../components/config/UnsavedChangesDialog.vue';
import DashboardEditor from '../../../../components/reports/dashboards/DashboardEditor.vue';
import UiState from '../../../../components/ui/UiState.vue';
import { useDashboardSources } from '../../../../composables/useDashboardSources';
import { useUnsavedChanges } from '../../../../composables/useUnsavedChanges';
import { problemCode } from '../../../../utils/problem';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.id === 'string' && UUID.test(route.params.id) });

/** The editor of one report dashboard (ADR-0192 §4). It is read again each time the page opens, so that it is never written over an old copy. */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const { productId, productName, state: ownState, code: ownCode, forbidden, administers, sources, retry } = useDashboardSources();
const id = computed(() => String(route.params.id));
const url = computed(() => `/api/products/${productId.value}/report-dashboards/${id.value}`);
const ready = computed(() => ownState.value === 'ready' && productId.value !== undefined);

const { data: stored, error, refresh } = useAsyncData(
  () => `report-dashboard-edited-${productId.value ?? 'none'}-${id.value}`,
  () => (ready.value ? api<ReportDashboard>(url.value) : Promise.resolve(null)),
  { watch: [url, ready], getCachedData: () => undefined },
);
const gone = computed(() => ['REPORT_DASHBOARD_NOT_FOUND', 'NOT_FOUND'].includes(problemCode(error.value)));
const state = computed(() => (ownState.value !== 'ready' ? ownState.value : error.value && !gone.value ? 'error' : stored.value || gone.value ? 'ready' : 'loading'));
const code = computed(() => ownCode.value ?? (error.value ? problemCode(error.value) : undefined));
useHead({ title: () => stored.value?.name ?? t('analytics.dashboards.editor.editTitle') });

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.path !== from.path);
const back = computed(() => `/product/dashboards/${id.value}`);
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.dashboards.editor.editTitle')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: gone || !stored ? '/product/dashboards' : back, label: gone || !stored ? t('analytics.dashboards.title') : stored.name }"
    @retry="retry().then(() => refresh())"
  >
    <UiState
      v-if="gone"
      kind="empty"
      :title="t('analytics.dashboards.gone.title')"
      :description="t('analytics.dashboards.gone.text')"
    />
    <DashboardEditor
      v-else-if="stored && productId"
      :key="stored.id"
      :product-id="productId"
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
