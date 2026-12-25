<script setup lang="ts">
import { computed } from 'vue';
import type { IdentityProvider } from '@tasuke/sdk';
import AgentsPanel from '../../components/platform/AgentsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import { usePeople } from '../../composables/usePeople';
import { invitationProvidersOf, issueAgentInvitation } from '../../utils/agent-invitations';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('platform.agents.title') });

const { agent, agents, search, application, productId, products, screen, loading, error, hasMore, loadingMore, loadMoreError, stale, submit, retry, loadMore, reload } = usePeople();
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
    <AgentsPanel
      v-model:search="search"
      v-model:application="application"
      v-model:product-id="productId"
      :agents="agents"
      :products="products"
      :providers="providers.data.value ?? []"
      :me-id="agent?.id"
      :submit="submit"
      :issue-invitation="issueInvitation"
      :invite-providers="inviteProviders"
      :invite-providers-status="inviteProvidersStatus"
      :invite-providers-error="organizationProviders.error.value === undefined || organizationProviders.error.value === null ? undefined : problemCode(organizationProviders.error.value)"
      :has-more="hasMore"
      :loading-more="loadingMore"
      :load-more-error="loadMoreError"
      :stale="stale"
      :loading="loading"
      :error="error"
      :providers-status="providers.status.value === 'error' ? 'error' : providers.data.value === undefined || providers.data.value === null ? 'loading' : 'ready'"
      :providers-error="providers.error.value === undefined || providers.error.value === null ? undefined : problemCode(providers.error.value)"
      @load-more="loadMore()"
      @reload="reload()"
      @retry="retry()"
      @invited="reload()"
      @retry-invite-providers="() => void organizationProviders.refresh()"
      @retry-providers="() => void providers.refresh()"
    />
  </ConfigPage>
</template>
