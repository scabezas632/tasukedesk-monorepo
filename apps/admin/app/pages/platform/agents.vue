<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Agent, IdentityProvider } from '@tasuke/sdk';
import AgentsPanel from '../../components/platform/AgentsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import { invitationProvidersOf, issueAgentInvitation } from '../../utils/agent-invitations';
import type { ApplicationId } from '../../utils/applications';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('platform.agents.title') });

// ADR-0170 §9: a person has one role in Desk and another in Dojo; the screen shows and gives those of the application chosen.
const application = ref<ApplicationId>('desk');
const applicationTabs = computed(() => (['desk', 'dojo'] as const).map((id) => ({ id, label: t(`shell.applications.${id}`) })));
const chooseApplication = (id: string): void => void (application.value = id === 'dojo' ? 'dojo' : 'desk');
const { agent, list, filter, products, screen, submit, retry, loadMoreError, stale } = usePlatformScreen<Agent>('/api/agents', application);
// The sign-in providers the panel offers are the ones an identity can be linked for.
const providers = useAsyncData('platform-providers', () => api<Array<{ name: string; label: string }>>('/api/auth/providers'));
// ADR-0069 §2: an invitation is bound to a usable code-flow provider of the organization, the ones the API accepts, read from the organization's own list.
const organizationProviders = useAsyncData('platform-identity-providers', () => api<{ items: IdentityProvider[] }>('/api/identity-providers'));
const inviteProviders = computed(() => invitationProvidersOf(organizationProviders.data.value?.items ?? []));
const inviteProvidersStatus = computed(() => (organizationProviders.status.value === 'error' ? 'error' : organizationProviders.data.value === undefined || organizationProviders.data.value === null ? 'loading' : 'ready'));
// ADR-0069 §10: the link of a new invitation goes from the answer of the API to the dialog that shows it, and nowhere else: this page never keeps it.
const issueInvitation = (agentId: string, provider: string) => issueAgentInvitation((url, options) => api(url, options as never), agentId, provider);
</script>

<template>
  <ConfigPage
    :title="t('platform.agents.title')"
    :description="t('platform.agents.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <template #controls>
      <UiTabs
        data-part="application"
        :model-value="application"
        :label="t('platform.agents.application')"
        :tabs="applicationTabs"
        @update:model-value="chooseApplication"
      />
    </template>
    <AgentsPanel
      v-model:filter="filter"
      :application="application"
      :agents="list.state.items"
      :products="products"
      :providers="providers.data.value ?? []"
      :me-id="agent?.id"
      :submit="submit"
      :issue-invitation="issueInvitation"
      :invite-providers="inviteProviders"
      :invite-providers-status="inviteProvidersStatus"
      :invite-providers-error="organizationProviders.error.value === undefined || organizationProviders.error.value === null ? undefined : problemCode(organizationProviders.error.value)"
      :has-more="list.state.nextCursor !== null"
      :loading-more="list.state.loadingMore"
      :load-more-error="loadMoreError"
      :stale="stale"
      :providers-status="providers.status.value === 'error' ? 'error' : providers.data.value === undefined || providers.data.value === null ? 'loading' : 'ready'"
      :providers-error="providers.error.value === undefined || providers.error.value === null ? undefined : problemCode(providers.error.value)"
      @load-more="list.loadMore()"
      @reload="list.reload()"
      @invited="list.reload()"
      @retry-invite-providers="() => void organizationProviders.refresh()"
      @retry-providers="() => void providers.refresh()"
    />
  </ConfigPage>
</template>
