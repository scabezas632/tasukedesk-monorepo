<script setup lang="ts">
import { computed } from 'vue';
import type { ProductGroup, ProductGroupWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import IdentityPanel from '../../../components/config/IdentityPanel.vue';
import ProductGroupAliasesPanel from '../../../components/platform/ProductGroupAliasesPanel.vue';
import ProductGroupMembersPanel from '../../../components/platform/ProductGroupMembersPanel.vue';
import GroupWidgetAppearance from '../../../components/platform/ProductGroupWidgetAppearance.vue';
import UiState from '../../../components/ui/UiState.vue';
import { runConfigAction } from '../../../utils/config-actions';
import type { ConfigAction } from '../../../utils/config-actions';
import type { ProductChoice } from '../../../utils/platform-admin';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';
import { PRODUCT_GROUPS_ADDRESS } from '../../../utils/product-groups';
import type { GroupProductTopics } from '../../../utils/product-groups';
import { pushToast } from '../../../utils/toasts';

/** A group id as the API names them; anything else is not an address of this page. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
definePageMeta({ validate: (route) => typeof route.params.groupId === 'string' && ID.test(route.params.groupId) });

const { t } = useI18n();
const api = useApi();
const route = useRoute();
const groupId = computed(() => String(route.params.groupId));
const { me, agent } = useWorkspace();

// ADR-0116 §1, §5, §6: one product group of the organization, for its administrator: its customer identity, its products, its aliases and its widget appearance.
const entitled = computed(() => agent.value?.platformAdmin === true);
const group = useAsyncData(
  () => `product-group-${groupId.value}`,
  () => (entitled.value ? api<ProductGroup>(`/api/product-groups/${encodeURIComponent(groupId.value)}`) : Promise.resolve(null)),
  { watch: [entitled, groupId] },
);
const address = (path = ''): string => `/api/product-groups/${encodeURIComponent(groupId.value)}${path}`;
// The level-1 topics of each product of the group, for its aliases; a product whose topics the agent cannot read comes with none.
const topics = useAsyncData(
  () => `product-group-topics-${groupId.value}`,
  () => (entitled.value ? api<{ items: GroupProductTopics[] }>(address('/topics')) : Promise.resolve(null)),
  { watch: [entitled, groupId] },
);
const appearance = useAsyncData(
  () => `product-group-appearance-${groupId.value}`,
  () => (entitled.value ? api<ProductGroupWidgetAppearance>(address('/widget-appearance')) : Promise.resolve(null)),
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
    dataError: missing.value ? undefined : (failure(group.error.value) ?? failure(catalog.error.value) ?? failure(topics.error.value)),
    dataReady: missing.value || [group, catalog, topics].every((read) => read.data.value !== undefined && read.data.value !== null),
  }),
);
// The appearance is one section of the page: its failure is said there, and the identity, the products and the aliases stay usable.
const appearanceError = computed(() => failure(appearance.error.value));
const retry = (): Promise<unknown> => Promise.all([me.refresh(), group.refresh(), catalog.refresh(), topics.refresh(), appearance.refresh()]);

const submit = (action: ConfigAction) =>
  runConfigAction(action, {
    api: (url, options) => api(url, options as never),
    refresh: () => Promise.all([group.refresh(), topics.refresh()]),
    notify: (key) => pushToast({ kind: 'success', message: t(key) }),
  });

const saveAppearance = (body: WidgetAppearanceOptions): Promise<ProductGroupWidgetAppearance> => api<ProductGroupWidgetAppearance>(address('/widget-appearance'), { method: 'PUT', body });
// ADR-0116 §5: the group's own logos, one per theme, as a product's.
function uploadLogo(theme: 'light' | 'dark', file: File): Promise<ProductGroupWidgetAppearance> {
  const form = new FormData();
  form.append('file', file, file.name);
  return api<ProductGroupWidgetAppearance>(address(`/widget-appearance/logos/${theme}`), { method: 'PUT', body: form });
}
const removeLogo = (theme: 'light' | 'dark'): Promise<ProductGroupWidgetAppearance> => api<ProductGroupWidgetAppearance>(address(`/widget-appearance/logos/${theme}`), { method: 'DELETE' });
/** The logo the group's widget shows (its own or the organization's), served uncached by the BFF; the ref in the query makes a new logo a new image for the browser. */
const logoUrl = (theme: 'light' | 'dark', ref: string): string => `${address(`/widget-appearance/logos/${theme}`)}?v=${encodeURIComponent(ref)}`;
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
      <ProductGroupAliasesPanel
        :group="group.data.value"
        :products="catalog.data.value?.items ?? []"
        :topics="topics.data.value?.items ?? []"
        :submit="submit"
      />
      <GroupWidgetAppearance
        :group-id="group.data.value.id"
        :group-name="group.data.value.name"
        :view="appearance.data.value"
        :error="appearanceError"
        :retry="appearance.refresh"
        :save="saveAppearance"
        :upload-logo="uploadLogo"
        :remove-logo="removeLogo"
        :logo-url="logoUrl"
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
