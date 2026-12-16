<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { McpClients, ProductMcpActions, ProductMcpContent } from '@tasuke/sdk';
import ProductMcpActionsPanel from '../config/ProductMcpActionsPanel.vue';
import ProductMcpContentPanel from '../config/ProductMcpContentPanel.vue';
import UiNotice from '../ui/UiNotice.vue';
import { contentOf, MCP_CONTENT_KINDS } from '../../utils/mcp-content';
import type { McpContentFlags, McpContentKind } from '../../utils/mcp-content';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * «Todos los productos» in the catalog of «Asistentes de IA» (container): the MCP content and actions switches of every product of the organization at once, for its
 * administrator. The two keys of ADR-0104 §2 and ADR-0153 §5 stay per product: a change writes each product's own switch, one call per product that does not have the
 * chosen value yet (each audited by the API), and never another kind of that product. Nothing is inherited: products created later start off.
 * A switch is on while any product has it on, so turning a kind off reaches every product in one step; when the products differ, a line says in how many it is on.
 * While any product cannot be read no switch is shown: a change could not keep that product's other kinds.
 */
const props = defineProps<{ products: ReadonlyArray<{ id: string; name: string }>; clients: McpClients | null }>();
const { t, te } = useI18n();
const api = useApi();

interface Settings {
  content: McpContentFlags;
  reply: boolean;
}
/** Each product's switches as last read, all of them or none. */
const settings = ref<ReadonlyMap<string, Settings>>();
const unreadable = ref(false);
const busy = ref(false);
const contentError = ref<string>();
const actionsError = ref<string>();

async function readOne(id: string): Promise<[string, Settings]> {
  const [content, actions] = await Promise.all([api<ProductMcpContent>(`/api/products/${id}/mcp-content`), api<ProductMcpActions>(`/api/products/${id}/mcp-actions`)]);
  return [id, { content: contentOf(content), reply: actions.reply === true }];
}

async function read(): Promise<void> {
  const results = await Promise.allSettled(props.products.map((product) => readOne(product.id)));
  const read: [string, Settings][] = [];
  for (const result of results) {
    if (result.status === 'rejected') {
      unreadable.value = true;
      settings.value = undefined;
      return;
    }
    read.push(result.value);
  }
  unreadable.value = false;
  settings.value = new Map(read);
}
watch(
  () => props.products.map((product) => product.id).join(','),
  () => void read(),
  { immediate: true },
);

const all = computed(() => [...(settings.value?.values() ?? [])]);
const onIn = (kind: McpContentKind): number => all.value.filter((one) => one.content[kind]).length;
const replyOn = computed(() => all.value.filter((one) => one.reply).length);
const shownContent = computed<ProductMcpContent>(() => ({
  conversation: onIn('conversation') > 0,
  internalNotes: onIn('internalNotes') > 0,
  escalationDialogue: onIn('escalationDialogue') > 0,
  ticketData: onIn('ticketData') > 0,
  mayConfigure: true,
}));
const shownActions = computed<ProductMcpActions>(() => ({ reply: replyOn.value > 0, mayConfigure: true }));
const mixed = (on: number): string | undefined => (on > 0 && on < all.value.length ? t('aiAssistants.products.mixed', { on, total: all.value.length }) : undefined);
const contentNotes = computed(() => {
  const notes: Partial<Record<McpContentKind, string>> = {};
  for (const kind of MCP_CONTENT_KINDS) {
    const note = mixed(onIn(kind));
    if (note !== undefined) notes[kind] = note;
  }
  return notes;
});

/** Writes every product that needs it, then reads them all again; says in how many products the change holds when some refuse it. */
async function apply(writes: Array<() => Promise<unknown>>, error: Ref<string | undefined>): Promise<void> {
  busy.value = true;
  contentError.value = undefined;
  actionsError.value = undefined;
  const results = await Promise.allSettled(writes.map((write) => write()));
  const refusal = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  const total = props.products.length;
  if (refusal === undefined) {
    pushToast({ kind: 'success', message: t('aiAssistants.products.allSaved', { total }) });
  } else {
    const done = total - results.filter((result) => result.status === 'rejected').length;
    error.value = t('aiAssistants.products.allPartial', { done, total, reason: t(problemMessageKey(problemCode(refusal.reason), (key) => te(key))) });
    pushToast({ kind: 'error', message: error.value });
  }
  await read();
  busy.value = false;
}

async function changeContent(next: McpContentFlags): Promise<void> {
  const shown = contentOf(shownContent.value);
  const kind = MCP_CONTENT_KINDS.find((candidate) => next[candidate] !== shown[candidate]);
  if (kind === undefined || settings.value === undefined) return;
  const value = next[kind];
  const writes = [...settings.value]
    .filter(([, one]) => one.content[kind] !== value)
    .map(([id, one]) => () => api(`/api/products/${id}/mcp-content`, { method: 'PUT', body: { ...one.content, [kind]: value } }));
  await apply(writes, contentError);
}

async function changeReply(reply: boolean): Promise<void> {
  if (settings.value === undefined) return;
  const writes = [...settings.value].filter(([, one]) => one.reply !== reply).map(([id]) => () => api(`/api/products/${id}/mcp-actions`, { method: 'PUT', body: { reply } }));
  await apply(writes, actionsError);
}
</script>

<template>
  <div
    class="all-products"
    data-part="all-products-mcp"
  >
    <UiNotice
      v-if="unreadable"
      tone="error"
      compact
      data-part="all-products-mcp-unreadable"
    >
      {{ t('aiAssistants.products.allUnreadable') }}
    </UiNotice>
    <template v-else-if="settings">
      <ProductMcpContentPanel
        :product-name="t('aiAssistants.products.allName')"
        :content="shownContent"
        :clients="clients"
        :busy="busy"
        :error="contentError"
        :notes="contentNotes"
        @change="changeContent"
      />
      <ProductMcpActionsPanel
        :product-name="t('aiAssistants.products.allName')"
        :actions="shownActions"
        :busy="busy"
        :error="actionsError"
        :note="mixed(replyOn)"
        :hint="t('aiAssistants.products.allReplyHint')"
        @change="changeReply"
      />
    </template>
  </div>
</template>

<style scoped>
.all-products {
  display: contents;
}
</style>
