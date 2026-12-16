<script setup lang="ts">
import { computed, ref } from 'vue';
import type { McpActionLimit, McpActionsDelegation, McpClients, McpContentDelegation, McpReplyLimit } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import AiAssistantCatalog from '../../../components/platform/AiAssistantCatalog.vue';
import AllProductsMcpSection from '../../../components/platform/AllProductsMcpSection.vue';
import McpActionsDelegationPanel from '../../../components/platform/McpActionsDelegationPanel.vue';
import McpContentDelegationPanel from '../../../components/platform/McpContentDelegationPanel.vue';
import McpActionLimitPanel from '../../../components/platform/McpActionLimitPanel.vue';
import McpReplyLimitPanel from '../../../components/platform/McpReplyLimitPanel.vue';
import ProductMcpActionsSection from '../../../components/platform/ProductMcpActionsSection.vue';
import ProductMcpContentSection from '../../../components/platform/ProductMcpContentSection.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import UiSelect from '../../../components/ui/UiSelect.vue';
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
// ADR-0153 §5, §7: whether each product's administrator may turn replying on, and the replies per agent per hour (20 while the organization never set it).
const actionsDelegation = useAsyncData('mcp-actions-delegation', () => (entitled.value ? api<McpActionsDelegation>('/api/mcp-actions-delegation') : Promise.resolve(null)), { watch: [entitled] });
const replyLimit = useAsyncData('mcp-reply-limit', () => (entitled.value ? api<McpReplyLimit>('/api/mcp-reply-limit') : Promise.resolve(null)), { watch: [entitled] });
// ADR-0156 §10: the modifications per agent per hour (60 while the organization never set it), apart from the replies.
const actionLimit = useAsyncData('mcp-action-limit', () => (entitled.value ? api<McpActionLimit>('/api/mcp-action-limit') : Promise.resolve(null)), { watch: [entitled] });
// The organization's whole catalog: its administrator may have no role in any product, so the workspace's list (products with a role) is not it.
const products = useAsyncData('ai-assistants-products', () => (entitled.value ? api<{ items: { id: string; name: string }[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const productList = computed(() => [...(products.data.value?.items ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
/**
 * One product at a time (the catalog grows past a dozen): the one picked in «Producto», the first by name until one is picked or when the picked one is gone. With
 * more than one product, «Todos los productos» shows the switches of all of them at once (each change still writes each product's own switch).
 */
const ALL_PRODUCTS = 'all';
const pickedId = ref('');
const picked = computed(() => productList.value.find((product) => product.id === pickedId.value) ?? productList.value[0]);
const allPicked = computed(() => pickedId.value === ALL_PRODUCTS && productList.value.length > 1);
const productOptions = computed(() => [
  ...(productList.value.length > 1 ? [{ value: ALL_PRODUCTS, label: t('aiAssistants.products.all') }] : []),
  ...productList.value.map((product) => ({ value: product.id, label: product.name })),
]);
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

const delegatingActions = ref(false);
async function delegateActions(value: boolean): Promise<void> {
  delegatingActions.value = true;
  try {
    actionsDelegation.data.value = await api<McpActionsDelegation>('/api/mcp-actions-delegation', { method: 'PUT', body: { productAdminsMayConfigure: value } });
    pushToast({ kind: 'success', message: t(value ? 'aiAssistants.actions.delegation.toast.on' : 'aiAssistants.actions.delegation.toast.off') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await actionsDelegation.refresh();
  } finally {
    delegatingActions.value = false;
  }
}

const savingLimit = ref(false);
async function saveLimit(perHour: number): Promise<void> {
  savingLimit.value = true;
  try {
    replyLimit.data.value = await api<McpReplyLimit>('/api/mcp-reply-limit', { method: 'PUT', body: { perHour } });
    pushToast({ kind: 'success', message: t('aiAssistants.actions.limit.toast.saved', { perHour }) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await replyLimit.refresh();
  } finally {
    savingLimit.value = false;
  }
}

const savingActionLimit = ref(false);
async function saveActionLimit(perHour: number): Promise<void> {
  savingActionLimit.value = true;
  try {
    actionLimit.data.value = await api<McpActionLimit>('/api/mcp-action-limit', { method: 'PUT', body: { perHour } });
    pushToast({ kind: 'success', message: t('aiAssistants.actions.actionLimit.toast.saved', { perHour }) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await actionLimit.refresh();
  } finally {
    savingActionLimit.value = false;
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
    <McpActionsDelegationPanel
      v-if="actionsDelegation.data.value"
      :delegation="actionsDelegation.data.value"
      :busy="delegatingActions"
      @change="delegateActions"
    />
    <McpReplyLimitPanel
      v-if="replyLimit.data.value"
      :limit="replyLimit.data.value"
      :busy="savingLimit"
      @save="saveLimit"
    />
    <McpActionLimitPanel
      v-if="actionLimit.data.value"
      :limit="actionLimit.data.value"
      :busy="savingActionLimit"
      @save="saveActionLimit"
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
      <template v-if="picked">
        <div
          class="ai-products__pick"
          data-part="ai-products-pick"
        >
          <UiSelect
            :model-value="allPicked ? ALL_PRODUCTS : picked.id"
            :label="t('aiAssistants.products.pick')"
            :options="productOptions"
            @update:model-value="pickedId = $event"
          />
        </div>
        <template v-if="allPicked">
          <UiNotice
            tone="fact"
            silent
            compact
            data-part="ai-products-all-notice"
          >
            {{ t('aiAssistants.products.allNotice') }}
          </UiNotice>
          <AllProductsMcpSection
            :products="productList"
            :clients="clients.data.value"
          />
        </template>
        <template v-else>
          <ProductMcpContentSection
            :key="`content-${picked.id}`"
            :product-id="picked.id"
            :product-name="picked.name"
            :clients="clients.data.value"
          />
          <ProductMcpActionsSection
            :key="`actions-${picked.id}`"
            :product-id="picked.id"
            :product-name="picked.name"
          />
        </template>
      </template>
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

.ai-products__pick {
  max-inline-size: 24rem;
}
</style>
