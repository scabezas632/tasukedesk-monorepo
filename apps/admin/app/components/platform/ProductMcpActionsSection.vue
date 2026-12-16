<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ProductMcpActions } from '@tasuke/sdk';
import ProductMcpActionsPanel from '../config/ProductMcpActionsPanel.vue';
import { mcpActionsOf } from '../../utils/mcp-actions';
import type { McpAction } from '../../utils/mcp-actions';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * ADR-0153 §5, ADR-0156 §8 (container): the MCP actions switches of one product, read and changed through the BFF, the same way as its content switches. Whoever the API lets read
 * them sees them: the product's PRODUCT_ADMIN always (read-only while the organization does not delegate them) and the organization's administrator for every
 * product. A failed first read (a lower role is refused) hides the card; a refused change is said under the switch and read again, and a read again that fails
 * too keeps the switch as last read, so the refusal stays on screen.
 */
const props = defineProps<{ productId: string; productName: string }>();
const { t, te } = useI18n();
const api = useApi();

const actions = useAsyncData(
  () => `product-mcp-actions-${props.productId}`,
  () => api<ProductMcpActions>(`/api/products/${props.productId}/mcp-actions`),
  { watch: [() => props.productId] },
);
/** The switches as last read: a read again that fails never takes the card, and the error under it, off the screen. */
const shown = ref<ProductMcpActions>();
watch(
  () => actions.data.value,
  (read) => {
    if (read !== null && read !== undefined) shown.value = read;
  },
  { immediate: true },
);
// Another product: never its switches under the previous one's name.
watch(
  () => props.productId,
  () => {
    shown.value = undefined;
  },
);
const busy = ref(false);
const error = ref<string>();

async function change(action: McpAction, value: boolean): Promise<void> {
  busy.value = true;
  error.value = undefined;
  try {
    // The API takes the five switches whole, so the product is read again right before the PUT and only the key that changed is written: a switch someone else
    // turned off since this card was read stays off.
    const now = mcpActionsOf(await api<ProductMcpActions>(`/api/products/${props.productId}/mcp-actions`));
    await api(`/api/products/${props.productId}/mcp-actions`, { method: 'PUT', body: { ...now, [action]: value } });
    // The refresh below may fail: what was just saved is what the switch shows meanwhile.
    if (shown.value) shown.value = { ...shown.value, [action]: value };
    pushToast({ kind: 'success', message: t('aiAssistants.actions.productReply.toast.saved', { product: props.productName }) });
  } catch (failure) {
    error.value = t(problemMessageKey(problemCode(failure), (key) => te(key)));
  } finally {
    await actions.refresh();
    busy.value = false;
  }
}
</script>

<template>
  <ProductMcpActionsPanel
    v-if="shown"
    :product-name="productName"
    :actions="shown"
    :busy="busy"
    :error="error"
    @change="change"
  />
</template>
