<script setup lang="ts">
import { computed } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ProductGroupHeaderActions from '../../../components/platform/ProductGroupHeaderActions.vue';
import ProductGroupScope from '../../../components/platform/ProductGroupScope.vue';
import ProductGroupTabs from '../../../components/platform/ProductGroupTabs.vue';
import UiState from '../../../components/ui/UiState.vue';
import { runConfigAction } from '../../../utils/config-actions';
import type { ConfigAction } from '../../../utils/config-actions';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';
import { PRODUCT_GROUPS_ADDRESS } from '../../../utils/product-groups';
import { pushToast } from '../../../utils/toasts';

/** A group id as the API names them; anything else is not an address of this page (nor of its tabs, the routes under it). */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
definePageMeta({ validate: (route) => typeof route.params.groupId === 'string' && ID.test(route.params.groupId) });

const { t } = useI18n();
const api = useApi();
const route = useRoute();
const groupId = computed(() => String(route.params.groupId));
const { me, agent } = useWorkspace();

/**
 * ADR-0116 §1, §5, §6: one product group of the organization, for its administrator. The page is its header (name, «Renombrar», «Eliminar grupo») and four tabs, one route each
 * (`[groupId]/index.vue`, `identity.vue`, `appearance.vue`, `portal.vue`): the group is read once here and given to the tab, which reads what only it needs, so a tab that fails fails alone. The
 * tabs render only inside `ProductGroupScope`, mounted once the group is loaded: loading, a failed read and a missing group are said here, never inside a tab.
 */
const entitled = computed(() => agent.value?.platformAdmin === true);
const group = useAsyncData(
  () => `product-group-${groupId.value}`,
  () => (entitled.value ? api<ProductGroup>(`/api/product-groups/${encodeURIComponent(groupId.value)}`) : Promise.resolve(null)),
  { watch: [entitled, groupId] },
);
const address = (path = ''): string => `/api/product-groups/${encodeURIComponent(groupId.value)}${path}`;
useHead({ title: () => group.data.value?.name ?? t('platform.productGroups.title') });

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
// A group that is not there (deleted, or of another organization) is said on the page, not as a failure to retry.
const missing = computed(() => failure(group.error.value) === 'PRODUCT_GROUP_NOT_FOUND');
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: missing.value ? undefined : failure(group.error.value),
    dataReady: missing.value || (group.data.value !== undefined && group.data.value !== null),
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), group.refresh()]);

// A deleted group is not read again: the page goes back to the list.
const submit = (action: ConfigAction, alsoRefresh?: () => Promise<unknown>) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => (action.kind === 'productGroup.delete' ? Promise.resolve() : Promise.all([group.refresh(), alsoRefresh?.()])),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });
const leave = (): Promise<unknown> => Promise.resolve(navigateTo(PRODUCT_GROUPS_ADDRESS));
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
    <ProductGroupScope
      v-else-if="group.data.value"
      :group="group.data.value"
      :address="address"
      :submit="submit"
    >
      <div class="group">
        <ProductGroupHeaderActions
          :group="group.data.value"
          :submit="(action) => submit(action)"
          @deleted="leave"
        />
        <ProductGroupTabs
          :group-id="group.data.value.id"
          :current-path="route.path"
          :identity-configured="group.data.value.customerIdentity !== null"
        />
        <NuxtPage />
      </div>
    </ProductGroupScope>
  </ConfigPage>
</template>

<style scoped>
.group {
  display: grid;
  gap: var(--space-4);
}
</style>
