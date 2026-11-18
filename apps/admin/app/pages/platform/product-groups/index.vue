<script setup lang="ts">
import { computed } from 'vue';
import type { ProductGroupList } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ProductGroupsPanel from '../../../components/platform/ProductGroupsPanel.vue';
import { runConfigAction } from '../../../utils/config-actions';
import type { ConfigAction } from '../../../utils/config-actions';
import type { ProductChoice } from '../../../utils/platform-admin';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';
import { createProductGroup, productGroupAddress } from '../../../utils/product-groups';
import { pushToast } from '../../../utils/toasts';

const { t } = useI18n();
const api = useApi();
const { me, agent } = useWorkspace();
useHead({ title: () => t('platform.productGroups.title') });

// ADR-0116 §1: the product groups are the organization administrator's; the lists are asked for only once the agent is known to be one (the API still decides).
const entitled = computed(() => agent.value?.platformAdmin === true);
const groups = useAsyncData('platform-product-groups', () => (entitled.value ? api<ProductGroupList>('/api/product-groups') : Promise.resolve(null)), { watch: [entitled] });
const catalog = useAsyncData('platform-products', () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(groups.error.value) ?? failure(catalog.error.value),
    dataReady: groups.data.value !== undefined && groups.data.value !== null && catalog.data.value !== undefined && catalog.data.value !== null,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), groups.refresh(), catalog.refresh()]);

const create = (name: string) => createProductGroup((url, options) => api(url, options as never), name);

const submit = (action: ConfigAction) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => groups.refresh(),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });

/** A new group is configured on its own page: its customer identity and its products. */
async function onCreated(groupId: string): Promise<void> {
  pushToast({ kind: 'success', message: t('platform.toast.productGroupCreated') });
  await navigateTo(productGroupAddress(groupId));
}
</script>

<template>
  <ConfigPage
    :title="t('platform.productGroups.title')"
    :description="t('platform.productGroups.description')"
    product-name=""
    audience="platform"
    section="products"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <ProductGroupsPanel
      :groups="groups.data.value?.items ?? []"
      :products="catalog.data.value?.items ?? []"
      :create-group="create"
      :submit="submit"
      @created="onCreated"
    />
  </ConfigPage>
</template>
