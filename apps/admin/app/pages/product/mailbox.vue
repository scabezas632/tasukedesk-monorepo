<script setup lang="ts">
import { computed } from 'vue';
import type { MailboxList } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import MailboxesPanel from '../../components/config/MailboxesPanel.vue';
import { problemCode } from '../../utils/problem';

const { t } = useI18n();
const api = useApi();
const { productId, productList } = useWorkspace();

// The mailbox of the product in use (ADR-0048 §3: one per product), for its PRODUCT_ADMIN: registered here when it has none, connected by its own consent at Google.
const { data, error, refresh } = useAsyncData(
  () => `mailboxes-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<MailboxList>('/api/mailboxes')),
  { watch: [productId] },
);
const { productName, state: baseState, code: baseCode, retry, submit } = useConfigScreen({ alsoRefresh: refresh });
const own = computed(() => (data.value?.items ?? []).filter((mailbox) => mailbox.productId === productId.value));
const product = computed(() => productList.value.filter((candidate) => candidate.id === productId.value));
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : error.value ? 'error' : data.value === null || data.value === undefined ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (error.value ? problemCode(error.value) : undefined));
const connect = useMailboxConnect();
useHead({ title: () => t('mailboxes.productTitle') });
</script>

<template>
  <ConfigPage
    section="channels"
    :title="t('mailboxes.productTitle')"
    :description="t('mailboxes.productDescription')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry().then(() => refresh())"
  >
    <MailboxesPanel
      :mailboxes="own"
      :products="product"
      :allow-default="false"
      :can-register="own.length === 0"
      :submit="submit"
      :connect="connect"
    />
  </ConfigPage>
</template>
