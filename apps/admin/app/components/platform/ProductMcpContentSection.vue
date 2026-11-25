<script setup lang="ts">
import { ref } from 'vue';
import type { McpClients, ProductMcpContent } from '@tasuke/sdk';
import ProductMcpContentPanel from '../config/ProductMcpContentPanel.vue';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import type { McpContentFlags } from '../../utils/mcp-content';

/**
 * ADR-0104 §7 (container): the MCP content switches of one product, read and changed through the BFF. Whoever the API lets read them sees them: the product's
 * PRODUCT_ADMIN always (read-only while the organization does not delegate them, docs/18 note 8) and the organization's administrator on «Asistentes de IA»
 * for every product. A failed read (a lower role is refused) hides the card; a refused change is said under the switches and read again.
 */
/** `clients` null: the organization's assistants are not known (loading or a failed read). */
const props = defineProps<{ productId: string; productName: string; clients: McpClients | null }>();
const { t, te } = useI18n();
const api = useApi();

const content = useAsyncData(
  () => `product-mcp-content-${props.productId}`,
  () => api<ProductMcpContent>(`/api/products/${props.productId}/mcp-content`),
  { watch: [() => props.productId] },
);
const busy = ref(false);
const error = ref<string>();

async function change(next: McpContentFlags): Promise<void> {
  busy.value = true;
  error.value = undefined;
  try {
    await api(`/api/products/${props.productId}/mcp-content`, { method: 'PUT', body: next });
    pushToast({ kind: 'success', message: t('aiAssistants.productContent.toast.saved', { product: props.productName }) });
  } catch (failure) {
    error.value = t(problemMessageKey(problemCode(failure), (key) => te(key)));
  } finally {
    await content.refresh();
    busy.value = false;
  }
}
</script>

<template>
  <ProductMcpContentPanel
    v-if="content.data.value"
    :product-name="productName"
    :content="content.data.value"
    :clients="clients"
    :busy="busy"
    :error="error"
    @change="change"
  />
</template>
