<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { McpClients, ProductMcpActions, ProductMcpContent } from '@tasuke/sdk';
import ProductMcpActionsPanel from '../config/ProductMcpActionsPanel.vue';
import ProductMcpContentPanel from '../config/ProductMcpContentPanel.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { mcpActionsOf, MCP_ACTIONS } from '../../utils/mcp-actions';
import type { McpAction, McpActionFlags } from '../../utils/mcp-actions';
import { contentOf, MCP_CONTENT_KINDS } from '../../utils/mcp-content';
import type { McpContentFlags, McpContentKind } from '../../utils/mcp-content';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { settleInTurns } from '../../utils/settle-in-turns';
import { pushToast } from '../../utils/toasts';

/**
 * «Todos los productos» in the catalog of «Asistentes de IA» (container): the MCP content and actions switches of every product of the organization at once, for its
 * administrator. The two keys of ADR-0104 §2 and ADR-0153 §5 stay per product: a change writes each product's own switch, one call per product that does not have the
 * chosen value yet (each audited by the API), and never another kind of that product. Nothing is inherited: products created later start off.
 * A switch is on while any product has it on, so turning a kind off reaches every product in one step; when the products differ, a line says in how many it is on.
 * The API takes a product's four content kinds whole, so each product is read again right before it is written: a kind someone changed since this view read it is kept.
 * While any product cannot be read no switch is shown, with «Reintentar». A few products are asked for at a time, and only the latest read is shown.
 */
const props = defineProps<{ products: ReadonlyArray<{ id: string; name: string }>; clients: McpClients | null }>();
const { t, te } = useI18n();
const api = useApi();

/** How many products are read or written at once: a long catalog never means one call per product at the same instant. */
const PRODUCTS_AT_ONCE = 4;

interface Settings {
  content: McpContentFlags;
  actions: McpActionFlags;
  mayConfigure: boolean;
}
/** Each product's switches as last read, all of them or none. */
const settings = ref<ReadonlyMap<string, Settings>>();
const unreadable = ref(false);
const busy = ref(false);
const contentError = ref<string>();
const actionsError = ref<string>();

const readContent = (id: string): Promise<ProductMcpContent> => api<ProductMcpContent>(`/api/products/${id}/mcp-content`);

async function readOne(id: string): Promise<[string, Settings]> {
  const [content, actions] = await Promise.all([readContent(id), api<ProductMcpActions>(`/api/products/${id}/mcp-actions`)]);
  return [id, { content: contentOf(content), actions: mcpActionsOf(actions), mayConfigure: content.mayConfigure && actions.mayConfigure }];
}

/** The latest read started: an earlier one that answers after it is dropped. */
let reading = 0;
async function read(): Promise<void> {
  reading += 1;
  const mine = reading;
  const results = await settleInTurns(props.products, PRODUCTS_AT_ONCE, (product) => readOne(product.id));
  if (mine !== reading) return;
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
const mayConfigure = computed(() => all.value.every((one) => one.mayConfigure));
const onIn = (kind: McpContentKind): number => all.value.filter((one) => one.content[kind]).length;
const actionOn = (action: McpAction): number => all.value.filter((one) => one.actions[action]).length;
const shownContent = computed<ProductMcpContent>(() => ({
  conversation: onIn('conversation') > 0,
  internalNotes: onIn('internalNotes') > 0,
  escalationDialogue: onIn('escalationDialogue') > 0,
  ticketData: onIn('ticketData') > 0,
  mayConfigure: mayConfigure.value,
}));
const shownActions = computed<ProductMcpActions>(() => ({
  reply: actionOn('reply') > 0,
  editTicket: actionOn('editTicket') > 0,
  internalNote: actionOn('internalNote') > 0,
  escalate: actionOn('escalate') > 0,
  linearIssue: actionOn('linearIssue') > 0,
  mayConfigure: mayConfigure.value,
}));
const mixed = (on: number): string | undefined => (on > 0 && on < all.value.length ? t('aiAssistants.products.mixed', { on, total: all.value.length }) : undefined);
const contentNotes = computed(() => {
  const notes: Partial<Record<McpContentKind, string>> = {};
  for (const kind of MCP_CONTENT_KINDS) {
    const note = mixed(onIn(kind));
    if (note !== undefined) notes[kind] = note;
  }
  return notes;
});

const actionNotes = computed(() => {
  const notes: Partial<Record<McpAction, string>> = {};
  for (const action of MCP_ACTIONS) {
    const note = mixed(actionOn(action));
    if (note !== undefined) notes[action] = note;
  }
  return notes;
});
/** «Cada producto» for every action, as the hint of replying says it. */
const allHints = computed<Partial<Record<McpAction, string>>>(() => ({
  reply: t('aiAssistants.products.allReplyHint'),
  editTicket: t('aiAssistants.actions.productReply.groups.editTicket.allHint'),
  internalNote: t('aiAssistants.actions.productReply.groups.internalNote.allHint'),
  escalate: t('aiAssistants.actions.productReply.groups.escalate.allHint'),
  linearIssue: t('aiAssistants.actions.productReply.groups.linearIssue.allHint'),
}));

/** Runs the change on every product, a few at a time, then reads them all again; says in how many products the change holds when some refuse it. */
async function apply(write: (id: string) => Promise<unknown>, error: Ref<string | undefined>): Promise<void> {
  busy.value = true;
  contentError.value = undefined;
  actionsError.value = undefined;
  const results = await settleInTurns(props.products, PRODUCTS_AT_ONCE, (product) => write(product.id));
  const refusals = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  const total = props.products.length;
  const first = refusals[0];
  if (first === undefined) {
    pushToast({ kind: 'success', message: t('aiAssistants.products.allSaved', { total }) });
  } else {
    error.value = t('aiAssistants.products.allPartial', { done: total - refusals.length, total, reason: t(problemMessageKey(problemCode(first.reason), (key) => te(key))) });
    pushToast({ kind: 'error', message: error.value });
  }
  await read();
  busy.value = false;
}

async function changeContent(next: McpContentFlags): Promise<void> {
  const shown = contentOf(shownContent.value);
  const kind = MCP_CONTENT_KINDS.find((candidate) => next[candidate] !== shown[candidate]);
  if (kind === undefined) return;
  const value = next[kind];
  await apply(async (id) => {
    // The product as it is now, not as this view read it: only `kind` changes.
    const now = contentOf(await readContent(id));
    if (now[kind] === value) return;
    await api(`/api/products/${id}/mcp-content`, { method: 'PUT', body: { ...now, [kind]: value } });
  }, contentError);
}

async function changeAction(action: McpAction, value: boolean): Promise<void> {
  // Never before every product has been read: without its value, each product would be written.
  if (settings.value === undefined) return;
  await apply(async (id) => {
    if (settings.value?.get(id)?.actions[action] === value) return;
    // The API takes the five switches of a product whole, so the product is read again right before it is written: an action someone changed since is kept.
    const now = mcpActionsOf(await api<ProductMcpActions>(`/api/products/${id}/mcp-actions`));
    if (now[action] === value) return;
    await api(`/api/products/${id}/mcp-actions`, { method: 'PUT', body: { ...now, [action]: value } });
  }, actionsError);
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
      data-part="all-products-mcp-unreadable"
    >
      {{ t('aiAssistants.products.allUnreadable') }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="all-products-mcp-retry"
          @click="read"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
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
        :notes="actionNotes"
        :hints="allHints"
        @change="changeAction"
      />
    </template>
  </div>
</template>

<style scoped>
.all-products {
  display: contents;
}
</style>
