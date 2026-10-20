<script setup lang="ts">
import { computed } from 'vue';
import { useWorkflowStoreFor } from '../../composables/useWorkflowStoreFor';
import ConfigPage from '../../components/config/ConfigPage.vue';
import WorkflowScreen from '../../components/workflow/WorkflowScreen.vue';
import { createWorkflowStore } from '../../utils/workflow-store';

const { t } = useI18n();
const api = useApi();
const { productId, productName, directory, state, code, retry } = useConfigScreen();
const { lookup } = useDirectory();
useHead({ title: () => t('config.workflow.title') });

const store = useWorkflowStoreFor({ productId, state, create: (id) => createWorkflowStore({ api: api as never, productId: id }) });
const statuses = computed(() => directory.value.statuses);
const teams = computed(() => directory.value.teams);
</script>

<template>
  <ConfigPage
    group="tickets"
    :title="t('config.workflow.title')"
    :description="t('config.workflow.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <WorkflowScreen
      v-if="store"
      :store="store"
      :statuses="statuses"
      :teams="teams"
      :lookup="lookup"
    />
  </ConfigPage>
</template>
