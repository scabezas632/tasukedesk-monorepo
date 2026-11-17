<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import TopicsPanel from '../../components/config/TopicsPanel.vue';
import type { TopicUsages } from '@tasuke/sdk';

const { t } = useI18n();
const api = useApi();
const { productId, productName, directory, state, code, retry, submit } = useConfigScreen();
const loadUsages = (topicId: string) => api<TopicUsages>(`/api/topics/${encodeURIComponent(topicId)}/usages`);
useHead({ title: () => t('config.topics.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.topics.title')"
    :description="t('config.topics.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <TopicsPanel
      v-if="productId"
      :product-id="productId"
      :topics="directory.topics"
      :submit="submit"
      :load-usages="loadUsages"
    />
  </ConfigPage>
</template>
