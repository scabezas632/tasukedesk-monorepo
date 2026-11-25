<script setup lang="ts">
import { computed, ref } from 'vue';
import type { McpClients, McpContentDelegation } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import AiAssistantCatalog from '../../../components/platform/AiAssistantCatalog.vue';
import McpContentDelegationPanel from '../../../components/platform/McpContentDelegationPanel.vue';
import ProductMcpContentSection from '../../../components/platform/ProductMcpContentSection.vue';
import { pushToast } from '../../../utils/toasts';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../../utils/problem';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('aiAssistants.title') });

// ADR-0103 §6: the AI assistants the organization enables, for its administrator (TENANT_ADMIN, the platform mark) in single and hosted mode alike. Nothing
// is asked of the API for anyone else, and the API still decides the read.
const { me, agent, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const clients = useAsyncData('mcp-clients', () => (entitled.value ? api<McpClients>('/api/mcp-clients') : Promise.resolve(null)), { watch: [entitled] });
// ADR-0104 §7: whether each product's administrator may turn its MCP content on, and the switches of every product (the TENANT_ADMIN exception to ADR-0026).
const delegation = useAsyncData('mcp-content-delegation', () => (entitled.value ? api<McpContentDelegation>('/api/mcp-content-delegation') : Promise.resolve(null)), { watch: [entitled] });
// The organization's whole catalog: its administrator may have no role in any product, so the workspace's list (products with a role) is not it.
const products = useAsyncData('ai-assistants-products', () => (entitled.value ? api<{ items: { id: string; name: string }[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const productList = computed(() => products.data.value?.items ?? []);
const delegating = ref(false);
async function delegate(value: boolean): Promise<void> {
  delegating.value = true;
  try {
    delegation.data.value = await api<McpContentDelegation>('/api/mcp-content-delegation', { method: 'PUT', body: { productAdminsMayConfigure: value } });
    pushToast({ kind: 'success', message: t(value ? 'aiAssistants.delegation.toast.on' : 'aiAssistants.delegation.toast.off') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await delegation.refresh();
  } finally {
    delegating.value = false;
  }
}

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(clients.error.value),
    dataReady: clients.data.value !== null && clients.data.value !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? clients.refresh() : undefined]);
</script>

<template>
  <ConfigPage
    :title="t('aiAssistants.title')"
    :description="t('aiAssistants.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <AiAssistantCatalog
      v-if="clients.data.value"
      :catalog="clients.data.value.catalog"
    />
    <McpContentDelegationPanel
      v-if="delegation.data.value"
      :delegation="delegation.data.value"
      :busy="delegating"
      @change="delegate"
    />
    <section
      v-if="clients.data.value && products.data.value"
      class="ai-products"
      aria-labelledby="ai-products-title"
      data-part="ai-products"
    >
      <h2 id="ai-products-title">
        {{ t('aiAssistants.products.title') }}
      </h2>
      <p class="ai-products__line">
        {{ t('aiAssistants.products.description') }}
      </p>
      <p
        v-if="productList.length === 0"
        class="ai-products__line"
      >
        {{ t('aiAssistants.products.empty') }}
      </p>
      <ProductMcpContentSection
        v-for="product in productList"
        :key="product.id"
        :product-id="product.id"
        :product-name="product.name"
        :clients="clients.data.value"
      />
    </section>
  </ConfigPage>
</template>

<style scoped>
.ai-products {
  display: grid;
  gap: var(--space-3);
  margin-block-start: var(--space-5);
}

.ai-products h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.ai-products__line {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
