<script setup lang="ts">
import { ref } from 'vue';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import DashboardEditor from '../../../components/reports/dashboards/DashboardEditor.vue';
import { useDashboardSources } from '../../../composables/useDashboardSources';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';

/** A new report dashboard of the product in use (ADR-0192 §4). Nothing exists until it is saved; then the page is the dashboard's. */
const { t } = useI18n();
const router = useRouter();
const { productId, productName, state, code, forbidden, administers, sources, retry } = useDashboardSources();
useHead({ title: () => t('analytics.dashboards.editor.new') });

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => false);
</script>

<template>
  <ConfigPage
    section="reports"
    :title="t('analytics.dashboards.editor.new')"
    :product-name="productName"
    :state="state"
    :code="code"
    :forbidden="forbidden"
    :breadcrumb="{ to: '/product/dashboards', label: t('analytics.dashboards.title') }"
    @retry="retry"
  >
    <DashboardEditor
      v-if="productId"
      :key="productId"
      :product-id="productId"
      :administers="administers"
      :sources="sources"
      @dirty="dirty = $event"
      @saved="router.replace(`/product/dashboards/${$event}`)"
      @cancel="router.push('/product/dashboards')"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
