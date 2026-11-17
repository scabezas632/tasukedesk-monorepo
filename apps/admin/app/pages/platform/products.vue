<script setup lang="ts">
import { computed } from 'vue';
import type { ProductUsages } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ProductsPanel from '../../components/platform/ProductsPanel.vue';
import { runConfigAction } from '../../utils/config-actions';
import type { ConfigAction } from '../../utils/config-actions';
import type { ProductChoice } from '../../utils/platform-admin';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode } from '../../utils/problem';
import { createProduct } from '../../utils/products';
import type { NewProduct } from '../../utils/products';
import { pushToast } from '../../utils/toasts';

const { t } = useI18n();
const api = useApi();
const { me, agent, products, selectProduct } = useWorkspace();
useHead({ title: () => t('platform.products.title') });

// ADR-0017: only the administrator of the organization creates products; the list is asked for only once the agent is known to be one (the API still decides).
const entitled = computed(() => agent.value?.platformAdmin === true);
const catalog = useAsyncData('platform-products', () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(catalog.error.value),
    dataReady: catalog.data.value !== undefined && catalog.data.value !== null,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh()]);

const loadUsages = (productId: string) => api<ProductUsages>(`/api/products/${encodeURIComponent(productId)}/usages`);

const create = (input: NewProduct) => createProduct((url, options) => api(url, options as never), input);

/**
 * Renaming a product (only its name, ADR-0018), deactivating, reactivating and deleting it (ADR-0114): the list and the products of the workspace (the selector, the screen titles) are
 * read again so the change shows everywhere.
 */
const submit = (action: ConfigAction) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => Promise.all([catalog.refresh(), products.refresh()]),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });

/**
 * ADR-0030 §4: its owner goes straight to the configuration of the new product, which becomes the product in use. Who the agent is (their new role) and the products they work in are read
 * again first, so the screen knows both. A creator who did not take the product cannot configure it: they stay on the list, where it now appears.
 */
async function onCreated(product: { readonly id: string; readonly ownerMembership: boolean }): Promise<void> {
  pushToast({ kind: 'success', message: t('platform.toast.productCreated') });
  if (!product.ownerMembership) {
    await catalog.refresh();
    return;
  }
  await Promise.all([me.refresh(), products.refresh(), catalog.refresh()]);
  selectProduct(product.id);
  await navigateTo('/product/teams');
}
</script>

<template>
  <ConfigPage
    :title="t('platform.products.title')"
    :description="t('platform.products.description')"
    product-name=""
    audience="platform"
    section="products"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <ProductsPanel
      :products="catalog.data.value?.items ?? []"
      :create-product="create"
      :submit="submit"
      :load-usages="loadUsages"
      @created="onCreated"
    />
  </ConfigPage>
</template>
