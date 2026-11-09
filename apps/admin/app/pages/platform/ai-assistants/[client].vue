<script setup lang="ts">
import { computed, ref } from 'vue';
import type { McpClients } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import AiAssistantPanel from '../../../components/platform/AiAssistantPanel.vue';
import UiState from '../../../components/ui/UiState.vue';
import { AI_ASSISTANTS_ADDRESS, aiAssistantText, clientsAfter } from '../../../utils/ai-assistants';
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
const { me, agent, organizationPending, selfHosted } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const clients = useAsyncData('mcp-clients', () => (entitled.value ? api<McpClients>('/api/mcp-clients') : Promise.resolve(null)), { watch: [entitled] });
const standing = computed(() => clients.data.value?.catalog.find((entry) => entry.client === client.value));
// ADR-0103 §9: the organization's MCP address, as the BFF knows the panel's origin (never the browser's address). Shared with the workspace by its key.
const organization = useFetch<{ mcpUrl?: string }>('/api/organization', { key: 'panel-organization', $fetch: api });
const mcpUrl = computed(() => organization.data.value?.mcpUrl);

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
    <AiAssistantPanel
      v-if="standing"
      :standing="standing"
      :busy="saving"
      :self-hosted="selfHosted"
      :updated-at="clients.data.value?.updatedAt ?? null"
      :mcp-url="mcpUrl"
      @enable="change(true)"
      @disable="change(false)"
    />
    <UiState
      v-else-if="clients.data.value"
      kind="empty"
      :title="t('aiAssistants.notFound.title')"
      :description="t('aiAssistants.notFound.text')"
      data-part="assistant-not-found"
    />
  </ConfigPage>
</template>
