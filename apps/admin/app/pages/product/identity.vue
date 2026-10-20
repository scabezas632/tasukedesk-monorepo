<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import IdentityPanel from '../../components/config/IdentityPanel.vue';
import type { Product } from '@tasuke/sdk';
import type { ConfigAction } from '../../utils/config-actions';

const { t } = useI18n();
const api = useApi();
const { productId } = useWorkspace();

// The identity is read from the product itself, only once the agent is known to administer it (the screen reads nothing for anybody else).
type ProductView = Pick<Product, 'customerIdentity'>;
const { data: product, error: productError, refresh: refreshProduct } = useAsyncData(
  () => `product-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ProductView>(`/api/products/${productId.value}`)),
  { watch: [productId] },
);
const { productName, state: baseState, code: baseCode, retry, submit: send } = useConfigScreen({ alsoRefresh: refreshProduct });

const state = computed(() => (baseState.value !== 'ready' ? baseState.value : productError.value ? 'error' : product.value === null || product.value === undefined ? 'loading' : 'ready'));
const code = computed(() => baseCode.value ?? (productError.value ? problemCode(productError.value) : undefined));
const submit = (action: ConfigAction) => send(action);
useHead({ title: () => t('config.identity.title') });
</script>

<template>
  <ConfigPage
    group="people"
    :title="t('config.identity.title')"
    :description="t('config.identity.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry().then(() => refreshProduct())"
  >
    <IdentityPanel
      v-if="productId && product"
      :product-id="productId"
      :identity="product.customerIdentity"
      :submit="submit"
    />
  </ConfigPage>
</template>
