<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../config/ConfigPage.vue';
import QuickReplies from './QuickReplies.vue';
import { useQuickReplies } from '../../composables/useQuickReplies';
import { useTicketFieldCatalog } from '../../composables/useTicketFieldCatalog';
import type { QuickReplyOwner } from '../../utils/quick-replies';

/** The page's title, given by the page that holds the scopes; the description is this scope's. */
defineProps<{ title: string }>();
const { t } = useI18n();
// ADR-0080 §2, §9: the product's quick replies are its PRODUCT_ADMIN's to manage; every agent of the product is offered them in its composers.
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
// ADR-0118 §13: the product's custom fields, for the help of `{{ticket.fields.<key>}}` in the editor; none while (or if) the catalog cannot be read.
const fieldCatalog = useTicketFieldCatalog(productId);
const { agent } = useWorkspace();
const owner = computed<QuickReplyOwner | undefined>(() => (baseState.value === 'ready' ? { scope: 'PRODUCT' } : undefined));
const replies = useQuickReplies(productId, owner);

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : replies.status.value === 'error' ? 'error' : replies.status.value === 'ready' ? 'ready' : 'loading'));
const code = computed(() => baseCode.value ?? (replies.status.value === 'error' ? replies.code.value : undefined));
const retryAll = async (): Promise<void> => {
  await retry();
  await replies.refresh();
};
</script>

<template>
  <ConfigPage
    section="replies"
    :title="title"
    :description="t('config.quickReplies.product.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retryAll"
  >
    <template #controls>
      <slot name="controls" />
    </template>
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
      :custom-fields="fieldCatalog?.fields"
    />
  </ConfigPage>
</template>
