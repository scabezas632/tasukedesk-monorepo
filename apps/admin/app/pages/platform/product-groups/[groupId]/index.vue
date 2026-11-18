<script setup lang="ts">
import { computed } from 'vue';
import ProductGroupAliasesPanel from '../../../../components/platform/ProductGroupAliasesPanel.vue';
import ProductGroupMembersPanel from '../../../../components/platform/ProductGroupMembersPanel.vue';
import { useProductGroup } from '../../../../components/platform/product-group-context';
import UiButton from '../../../../components/ui/UiButton.vue';
import UiState from '../../../../components/ui/UiState.vue';
import type { ConfigAction } from '../../../../utils/config-actions';
import type { ProductChoice } from '../../../../utils/platform-admin';
import { problemCode } from '../../../../utils/problem';
import type { GroupProductTopics } from '../../../../utils/product-groups';

/**
 * «Alias y productos», the first tab of a group's page (ADR-0116 §4, §6): its products first, as an alias is a topic of one of them, then its aliases. It reads the products of the
 * organization and the level-1 topics of each member (a product whose topics the agent cannot read comes with none); a member added or removed reads the topics again.
 */
const { t } = useI18n();
const api = useApi();
const { group, address, submit: send } = useProductGroup();

const catalog = useAsyncData('platform-products', () => api<{ items: ProductChoice[] }>('/api/platform/products'));
const topics = useAsyncData(
  () => `product-group-topics-${group.value.id}`,
  () => api<{ items: GroupProductTopics[] }>(address('/topics')),
  { watch: [() => group.value.id] },
);
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const error = computed(() => failure(catalog.error.value) ?? failure(topics.error.value));
const ready = computed(() => [catalog, topics].every((read) => read.data.value !== undefined && read.data.value !== null));
const retry = (): Promise<unknown> => Promise.all([catalog.refresh(), topics.refresh()]);
const submit = (action: ConfigAction) => send(action, topics.refresh);
</script>

<template>
  <UiState
    v-if="error"
    kind="error"
    pose="fixing"
    :code="error"
  >
    <template #actions>
      <UiButton
        variant="secondary"
        @click="retry"
      >
        {{ t('common.retry') }}
      </UiButton>
    </template>
  </UiState>
  <UiState
    v-else-if="!ready"
    kind="loading"
    :title="t('config.loading')"
  />
  <div
    v-else
    class="tab"
  >
    <ProductGroupMembersPanel
      :group="group"
      :products="catalog.data.value?.items ?? []"
      :submit="submit"
    />
    <ProductGroupAliasesPanel
      :group="group"
      :products="catalog.data.value?.items ?? []"
      :topics="topics.data.value?.items ?? []"
      :submit="submit"
    />
  </div>
</template>

<style scoped>
.tab {
  display: grid;
  gap: var(--space-5);
}
</style>
