<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import QuickReplies from '../../components/quick-replies/QuickReplies.vue';
import { useQuickReplies } from '../../composables/useQuickReplies';
import type { QuickReplyOwner } from '../../utils/quick-replies';

const { t } = useI18n();
// ADR-0080 §2, §9: the product's quick replies are its PRODUCT_ADMIN's to manage; every agent of the product is offered them in its composers.
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
const { agent } = useWorkspace();
const owner = computed<QuickReplyOwner | undefined>(() => (baseState.value === 'ready' ? { scope: 'PRODUCT' } : undefined));
const replies = useQuickReplies(productId, owner);

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : replies.status.value === 'error' ? 'error' : replies.status.value === 'ready' ? 'ready' : 'loading'));
const code = computed(() => baseCode.value ?? (replies.status.value === 'error' ? replies.code.value : undefined));
const retryAll = async (): Promise<void> => {
  await retry();
  await replies.refresh();
};
useHead({ title: () => t('config.quickReplies.product.title') });
</script>

<template>
  <ConfigPage
    section="replies"
    :title="t('config.quickReplies.product.title')"
    :description="t('config.quickReplies.product.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <QuickReplies
      v-if="productId"
      scope="PRODUCT"
      :replies="replies.items.value"
      :forced-internal="false"
      :topics="directory.topics"
      :product-name="productName"
      :agent-name="agent?.displayName ?? ''"
      :history="true"
      :agents="directory.agents"
      :actions="replies.actions"
    />
  </ConfigPage>
</template>
