<script setup lang="ts">
import { computed } from 'vue';
import { useWorkflowStoreFor } from '../../composables/useWorkflowStoreFor';
import ConfigPage from '../../components/config/ConfigPage.vue';
import WorkflowScreen from '../../components/workflow/WorkflowScreen.vue';
import { createWorkflowStore } from '../../utils/workflow-store';
import { createWorkflowCanvasLayout } from '../../composables/useWorkflowCanvasLayout';

const { t } = useI18n();
const api = useApi();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen();
const { lookup } = useDirectory();
useHead({ title: () => t('config.workflow.title') });

const store = useWorkflowStoreFor({ productId, state, create: (id) => createWorkflowStore({ api: api as never, productId: id }) });
// The canvas positions of the product in use (ADR-0093), read when the canvas opens; another product gets its own.
const layout = computed(() => (productId.value === undefined ? undefined : createWorkflowCanvasLayout({ api: api as never, productId: productId.value })));
const statuses = computed(() => directory.value.statuses);
const teams = computed(() => directory.value.teams);
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.workflow.title')"
    :description="t('config.workflow.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <WorkflowScreen
      v-if="store && layout"
      :store="store"
      :layout="layout"
      :product-id="productId ?? ''"
      :default-new-status-id="directory.defaultNewStatusId"
      :submit="submit"
      :statuses="statuses"
      :teams="teams"
      :lookup="lookup"
    />
  </ConfigPage>
</template>
