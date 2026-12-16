<script setup lang="ts">
import { computed, ref } from 'vue';
import type { McpClients, ProductMcpContent } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import AiAssistantPanel from '../../../components/platform/AiAssistantPanel.vue';
import AiAssistantActions from '../../../components/platform/AiAssistantActions.vue';
import AiAssistantContentPermissions from '../../../components/platform/AiAssistantContentPermissions.vue';
import UiState from '../../../components/ui/UiState.vue';
import { AI_ASSISTANTS_ADDRESS, aiAssistantText, actionAfter, clientsAfter, permissionsAfter } from '../../../utils/ai-assistants';
import { canActFrom } from '../../../utils/mcp-actions';
import type { McpAction } from '../../../utils/mcp-actions';
import { contentOf, MCP_CONTENT_KINDS } from '../../../utils/mcp-content';
import type { McpContentKind } from '../../../utils/mcp-content';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';

/** A client id as the API names them: lower case letters, digits and dashes. Anything else is not an address of this page. */
const CLIENT = /^[a-z][a-z0-9-]{0,31}$/;
definePageMeta({ validate: (route) => typeof route.params.client === 'string' && CLIENT.test(route.params.client) });

const { t, te } = useI18n();
const api = useApi();
const route = useRoute();
const client = computed(() => String(route.params.client));
const name = computed(() => aiAssistantText(t, te, client.value, 'name'));
useHead({ title: () => name.value });

// ADR-0103 §6: one AI assistant of the organization, deep-linkable, for its administrator (TENANT_ADMIN, the platform mark) in single and hosted mode alike.
// The API decides the read, the change, and whether Slackbot can be enabled (409 SLACK_NOT_CONNECTED without the Slack app, SLACK_SIGNING_SECRET_MISSING
// without its signing secret).
// ADR-0103 §9: the organization's MCP address comes from the workspace, which owns the one fetch of what the BFF says of the panel.
const { me, agent, organizationPending, selfHosted, mcpUrl } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const clients = useAsyncData('mcp-clients', () => (entitled.value ? api<McpClients>('/api/mcp-clients') : Promise.resolve(null)), { watch: [entitled] });
const standing = computed(() => clients.data.value?.catalog.find((entry) => entry.client === client.value));
/**
 * ADR-0104 §8: the products of the organization that already have a kind of ticket content turned on, named in the enable notice of a client. Read from the
 * organization's catalog (its administrator may have no role in them), one switch read per product. A product whose read fails is left out and the list is
 * not `complete`; a catalog that cannot be read gives no list at all. Either way the notice says it could not know, and never blocks the enable.
 */
const productsWithContent = useAsyncData(
  () => `ai-assistant-products-with-content-${client.value}`,
  async (): Promise<{ names: string[]; complete: boolean }> => {
    if (!entitled.value) return { names: [], complete: true };
    const catalog = await api<{ items: { id: string; name: string }[] }>('/api/platform/products');
    const read = await Promise.all(catalog.items.map(async (product) => ({ product, content: await api<ProductMcpContent>(`/api/products/${product.id}/mcp-content`).catch(() => undefined) })));
    return {
      names: read.filter(({ content }) => content !== undefined && MCP_CONTENT_KINDS.some((kind) => contentOf(content)[kind])).map(({ product }) => product.name),
      complete: read.every(({ content }) => content !== undefined),
    };
  },
  { watch: [entitled] },
);
const productsWithContentUnknown = computed(() => (productsWithContent.error.value !== undefined && productsWithContent.error.value !== null) || productsWithContent.data.value?.complete === false);
/** ADR-0104 §7: the enabled client's content permissions, as saved. */
const entry = computed(() => clients.data.value?.clients.find((enabled) => enabled.client === client.value));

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

const saving = ref(false);
async function change(enabled: boolean): Promise<void> {
  const view = clients.data.value;
  if (view === null || view === undefined) return;
  saving.value = true;
  try {
    // The answer is the list and the catalog after the change, so it replaces the one on screen without another read.
    clients.data.value = await api<McpClients>('/api/mcp-clients', { method: 'PUT', body: { clients: clientsAfter(view, client.value, enabled) } });
    pushToast({ kind: 'success', message: t(enabled ? 'aiAssistants.toast.enabled' : 'aiAssistants.toast.disabled', { client: name.value }) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    // A refusal (409 SLACK_NOT_CONNECTED, SLACK_SIGNING_SECRET_MISSING) means the catalog on screen is behind the API: read it again (`refresh` never rejects).
    await clients.refresh();
  } finally {
    saving.value = false;
  }
}

/** ADR-0104 §7: one content permission of this client changes; the API takes the whole list, so the other clients keep theirs. */
async function changePermission(kind: McpContentKind, value: boolean): Promise<void> {
  const view = clients.data.value;
  if (view === null || view === undefined) return;
  saving.value = true;
  try {
    clients.data.value = await api<McpClients>('/api/mcp-clients', { method: 'PUT', body: { clients: permissionsAfter(view, client.value, kind, value) } });
    pushToast({ kind: 'success', message: t('aiAssistants.content.toast.saved', { client: name.value }) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await clients.refresh();
  } finally {
    saving.value = false;
  }
}

/** ADR-0153 §5, ADR-0156 §8: an action permission of this client changes; the API takes the whole list, so the other clients, the other actions and every content permission keep theirs. */
async function changeAction(action: McpAction, value: boolean): Promise<void> {
  const view = clients.data.value;
  if (view === null || view === undefined) return;
  saving.value = true;
  try {
    clients.data.value = await api<McpClients>('/api/mcp-clients', { method: 'PUT', body: { clients: actionAfter(view, client.value, action, value) } });
    pushToast({ kind: 'success', message: t('aiAssistants.actions.toast.saved', { client: name.value }) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    await clients.refresh();
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ConfigPage
    :title="name"
    :description="t('aiAssistants.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :breadcrumb="{ label: t('aiAssistants.back'), to: AI_ASSISTANTS_ADDRESS }"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <template v-if="standing">
      <AiAssistantPanel
        :standing="standing"
        :busy="saving"
        :self-hosted="selfHosted"
        :updated-at="clients.data.value?.updatedAt ?? null"
        :mcp-url="mcpUrl"
        :products-with-content="productsWithContent.data.value?.names ?? []"
        :products-with-content-unknown="productsWithContentUnknown"
        @enable="change(true)"
        @disable="change(false)"
      />
      <section
        v-if="standing.enabled && entry"
        class="cfg-card assistant-content"
      >
        <AiAssistantContentPermissions
          :client="client"
          :permissions="entry"
          :busy="saving"
          @change="changePermission"
        />
      </section>
      <section
        v-if="standing.enabled && entry && canActFrom(client)"
        class="cfg-card assistant-actions"
      >
        <AiAssistantActions
          :client="client"
          :permissions="entry"
          :busy="saving"
          @change="changeAction"
        />
      </section>
    </template>
    <UiState
      v-else-if="clients.data.value"
      kind="empty"
      :title="t('aiAssistants.notFound.title')"
      :description="t('aiAssistants.notFound.text')"
      data-part="assistant-not-found"
    />
  </ConfigPage>
</template>

<style scoped>
.assistant-content,
.assistant-actions {
  margin-block-start: var(--space-4);
}
</style>
