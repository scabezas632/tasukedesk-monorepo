<script setup lang="ts">
import type { Agent } from '@tasuke/sdk';
import AgentsPanel from '../../components/platform/AgentsPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('platform.agents.title') });

const { agent, list, filter, products, screen, submit, retry, loadMoreError, stale } = usePlatformScreen<Agent>('/api/agents');
// The sign-in providers the panel offers are the ones an identity can be linked for.
const providers = useAsyncData('platform-providers', () => api<Array<{ name: string; label: string }>>('/api/auth/providers'));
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
      v-model:filter="filter"
      :agents="list.state.items"
      :products="products"
      :providers="providers.data.value ?? []"
      :me-id="agent?.id"
      :submit="submit"
      :has-more="list.state.nextCursor !== null"
      :loading-more="list.state.loadingMore"
      :load-more-error="loadMoreError"
      :stale="stale"
      :providers-status="providers.status.value === 'error' ? 'error' : providers.data.value === undefined || providers.data.value === null ? 'loading' : 'ready'"
      :providers-error="providers.error.value === undefined || providers.error.value === null ? undefined : problemCode(providers.error.value)"
      @load-more="list.loadMore()"
      @reload="list.reload()"
      @retry-providers="() => void providers.refresh()"
    />
  </ConfigPage>
</template>
