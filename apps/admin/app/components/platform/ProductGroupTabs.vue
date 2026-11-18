<script setup lang="ts">
import { computed } from 'vue';
import { pagePath } from '../../utils/navigation';
import { productGroupAddress } from '../../utils/product-groups';
import { PRODUCT_GROUP_TABS } from './product-group-context';

/**
 * The tabs of the page of a product group: links, one address each, so a tab can be linked to and «back» returns to the one before. The tab of the address is the current page
 * (`aria-current`). The identity tab says «Sin configurar» while the group does not verify customers, as the list of groups does.
 */
const props = defineProps<{ groupId: string; currentPath: string; identityConfigured: boolean }>();
const { t } = useI18n();

const base = computed(() => productGroupAddress(props.groupId));
const current = computed(() => pagePath(props.currentPath));
const links = computed(() => PRODUCT_GROUP_TABS.map((tab) => ({ ...tab, to: `${base.value}${tab.path}` })));
</script>

<template>
  <nav
    class="tabs"
    data-part="group-tabs"
    :aria-label="t('platform.productGroups.tabs.label')"
  >
    <NuxtLink
      v-for="tab in links"
      :key="tab.id"
      class="tabs__tab"
      :data-tab="tab.id"
      :to="tab.to"
      :aria-current="current === tab.to ? 'page' : undefined"
    >
      {{ t(tab.labelKey) }}
      <span
        v-if="tab.id === 'identity' && !identityConfigured"
        class="cfg-tag cfg-tag--archived"
        data-part="tab-badge"
      >{{ t('platform.productGroups.identityMissing') }}</span>
    </NuxtLink>
  </nav>
</template>

<style scoped>
/* The look of UiTabs, as links: the current page is underlined in the action colour. */
.tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: 1px solid var(--color-line);
}

.tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  color: var(--color-ink-muted);
  text-decoration: none;
  border-bottom: 3px solid transparent;
  white-space: nowrap;
}

.tabs__tab[aria-current='page'] {
  color: var(--color-action-text);
  border-bottom-color: var(--color-action-text);
}
</style>
