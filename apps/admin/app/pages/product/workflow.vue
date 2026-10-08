<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import WorkflowScreen from '../../components/workflow/WorkflowScreen.vue';
import { createWorkflowStore } from '../../utils/workflow-store';
import type { WorkflowStore } from '../../utils/workflow-store';

const { t } = useI18n();
const api = useApi();
const { productId, productName, directory, state, code, retry } = useConfigScreen();
const { lookup } = useDirectory();
useHead({ title: () => t('config.workflow.title') });

let storeFor: string | undefined;
/**
 * One store per product, created the first time the screen can be shown (the agent administers it). It is kept while the product stays, even if the screen flickers through a refresh, so a
 * draft is never lost to a reload of the names; another product gets a store of its own, and a draft never crosses to it.
 */
const store = shallowRef<WorkflowStore>();
watch(
  () => [productId.value, state.value] as const,
  ([id, current]) => {
    if (id === undefined) {
      storeFor = undefined;
      store.value = undefined;
      return;
    }
    if (storeFor === id || current !== 'ready') return;
    storeFor = id;
    store.value = createWorkflowStore({ api: api as never, productId: id });
    void store.value.load();
  },
  { immediate: true },
);
const statuses = computed(() => directory.value.statuses);
const teams = computed(() => directory.value.teams);
</script>

<template>
  <ConfigPage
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
