<script setup lang="ts">
import { computed } from 'vue';
import type { InternalRequestSettings, McpClients } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import InternalRequestsSettingPanel from '../../components/config/InternalRequestsSettingPanel.vue';
import ProductNamePanel from '../../components/config/ProductNamePanel.vue';
import ProductMcpActionsSection from '../../components/platform/ProductMcpActionsSection.vue';
import ProductMcpContentSection from '../../components/platform/ProductMcpContentSection.vue';
import TeamsPanel from '../../components/config/TeamsPanel.vue';

const { t } = useI18n();
const api = useApi();
// The products of the workspace are read again after a change too: a renamed product shows its new name in the selector and every screen title.
const { products, productList, productId: workspaceProductId } = useWorkspace();
// ADR-0110 §1: whether the product receives internal requests, read with the screen and again after it changes. A failed read hides only that card.
const { data: internalRequests, refresh: refreshInternalRequests } = useAsyncData(
  () => `internal-requests-${workspaceProductId.value ?? 'none'}`,
  () => (workspaceProductId.value === undefined ? Promise.resolve(null) : api<InternalRequestSettings>(`/api/products/${workspaceProductId.value}/internal-requests`)),
  { watch: [workspaceProductId] },
);
// ADR-0104 §7, §8: the organization's AI assistants, so turning on a kind of MCP content names who would receive it. Pending or failed they are not known
// (null): the card waits for the read to settle, then a failed one is said instead of claiming that nobody receives a kind.
const { data: mcpClients, status: mcpClientsStatus } = useAsyncData('product-mcp-clients', () => api<McpClients>('/api/mcp-clients').catch(() => null));
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen({ alsoRefresh: () => Promise.all([products.refresh(), refreshInternalRequests()]) });
const prefix = computed(() => productList.value.find((product) => product.id === productId.value)?.prefix);
useHead({ title: () => t('config.teams.title') });
</script>

<template>
  <ConfigPage
    :title="t('config.teams.title')"
    :description="t('config.teams.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <ProductNamePanel
      v-if="productId"
      :product-id="productId"
      :product-name="productName"
      :prefix="prefix"
      :submit="submit"
    />
    <InternalRequestsSettingPanel
      v-if="productId && internalRequests"
      :key="productId"
      :product-id="productId"
      :product-name="productName"
      :receives="internalRequests.receivesInternalRequests"
      :submit="submit"
    />
    <ProductMcpContentSection
      v-if="productId && mcpClientsStatus !== 'pending'"
      :key="`mcp-${productId}`"
      :product-id="productId"
      :product-name="productName"
      :clients="mcpClients ?? null"
    />
    <ProductMcpActionsSection
      v-if="productId"
      :key="`mcp-actions-${productId}`"
      :product-id="productId"
      :product-name="productName"
    />
    <TeamsPanel
      v-if="productId"
      :product-id="productId"
      :teams="directory.teams"
      :agents="directory.agents"
      :submit="submit"
    />
  </ConfigPage>
</template>
