<script setup lang="ts">
import type { ApiKey } from '@tasuke/sdk';
import ApiKeysPanel from '../../components/platform/ApiKeysPanel.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import { createApiKey } from '../../utils/api-keys';

const { t } = useI18n();
const api = useApi();
useHead({ title: () => t('platform.keys.title') });

const { list, filter, products, screen, submit, retry, loadMoreError, stale } = usePlatformScreen<ApiKey>('/api/api-keys');
// The secret of a new key goes from the answer of the API to the dialog that shows it, and nowhere else: this page never keeps it.
const createKey = (input: Parameters<typeof createApiKey>[1]) => createApiKey((url, options) => api(url, options as never), input);
</script>

<template>
  <ConfigPage
    :title="t('platform.keys.title')"
    :description="t('platform.keys.description')"
    product-name=""
    audience="platform"
    section="access"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <ApiKeysPanel
      v-model:filter="filter"
      :keys="list.state.items"
      :products="products"
      :submit="submit"
      :create-key="createKey"
      :has-more="list.state.nextCursor !== null"
      :loading-more="list.state.loadingMore"
      :load-more-error="loadMoreError"
      :stale="stale"
      @load-more="list.loadMore()"
      @reload="list.reload()"
      @created="list.reload()"
    />
  </ConfigPage>
</template>
