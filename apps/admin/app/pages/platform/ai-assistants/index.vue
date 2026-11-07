<script setup lang="ts">
import { computed } from 'vue';
import type { McpClients } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import AiAssistantCatalog from '../../../components/platform/AiAssistantCatalog.vue';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('aiAssistants.title') });

// ADR-0103 §6: the AI assistants the organization enables, for its administrator (TENANT_ADMIN, the platform mark) in single and hosted mode alike. Nothing
// is asked of the API for anyone else, and the API still decides the read.
const { me, agent, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const clients = useAsyncData('mcp-clients', () => (entitled.value ? api<McpClients>('/api/mcp-clients') : Promise.resolve(null)), { watch: [entitled] });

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
  </ConfigPage>
</template>
