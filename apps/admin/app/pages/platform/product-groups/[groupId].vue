<script setup lang="ts">
import { computed } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import IdentityPanel from '../../../components/config/IdentityPanel.vue';
import ProductGroupMembersPanel from '../../../components/platform/ProductGroupMembersPanel.vue';
import UiState from '../../../components/ui/UiState.vue';
import { runConfigAction } from '../../../utils/config-actions';
import type { ConfigAction } from '../../../utils/config-actions';
import type { ProductChoice } from '../../../utils/platform-admin';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';
import { PRODUCT_GROUPS_ADDRESS } from '../../../utils/product-groups';
import { pushToast } from '../../../utils/toasts';

/** A group id as the API names them; anything else is not an address of this page. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
definePageMeta({ validate: (route) => typeof route.params.groupId === 'string' && ID.test(route.params.groupId) });

const { t } = useI18n();
const api = useApi();
const route = useRoute();
const groupId = computed(() => String(route.params.groupId));
const { me, agent } = useWorkspace();

// ADR-0116 §1: one product group of the organization, for its administrator: its customer identity and its products. T16 adds its aliases and its widget appearance here.
const entitled = computed(() => agent.value?.platformAdmin === true);
const group = useAsyncData(
  () => `product-group-${groupId.value}`,
  () => (entitled.value ? api<ProductGroup>(`/api/product-groups/${encodeURIComponent(groupId.value)}`) : Promise.resolve(null)),
  { watch: [entitled, groupId] },
);
const catalog = useAsyncData('platform-products', () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [entitled] });
useHead({ title: () => group.data.value?.name ?? t('platform.productGroups.title') });

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
// A group that is not there (deleted, or of another organization) is said on the page, not as a failure to retry.
const missing = computed(() => failure(group.error.value) === 'PRODUCT_GROUP_NOT_FOUND');
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: (missing.value ? undefined : failure(group.error.value)) ?? failure(catalog.error.value),
    dataReady: missing.value || (group.data.value !== undefined && group.data.value !== null && catalog.data.value !== undefined && catalog.data.value !== null),
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), group.refresh(), catalog.refresh()]);

const submit = (action: ConfigAction) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => group.refresh(),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });
</script>

<template>
  <ConfigPage
    :title="group.data.value?.name ?? t('platform.productGroups.title')"
    :description="t('platform.productGroups.description')"
    product-name=""
    audience="platform"
    section="products"
    :breadcrumb="{ label: t('platform.productGroups.back'), to: PRODUCT_GROUPS_ADDRESS }"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <UiState
      v-if="missing"
      kind="empty"
      :title="t('platform.productGroups.notFound.title')"
      :description="t('platform.productGroups.notFound.text')"
      data-part="group-not-found"
    />
    <div
      v-else-if="group.data.value"
      class="group"
    >
      <section
        class="group__part"
        :aria-label="t('platform.productGroups.identity.title')"
      >
        <h2 class="group__title">
          {{ t('platform.productGroups.identity.title') }}
        </h2>
        <p class="group__text">
          {{ t('platform.productGroups.identity.description') }}
        </p>
        <IdentityPanel
          :group-id="group.data.value.id"
          :identity="group.data.value.customerIdentity"
          :submit="submit"
        />
      </section>
      <ProductGroupMembersPanel
        :group="group.data.value"
        :products="catalog.data.value?.items ?? []"
        :submit="submit"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.group,
.group__part {
  display: grid;
  gap: var(--space-4);
}

.group__part {
  gap: var(--space-2);
}

.group__title {
  margin: 0;
  font-size: var(--text-lg);
}

.group__text {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
