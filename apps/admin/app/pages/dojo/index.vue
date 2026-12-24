<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import UiState from '../../components/ui/UiState.vue';
import { problemCode } from '../../utils/problem';

/** ADR-0170 §8: where Dojo starts, the articles of the product in use. */
const { t } = useI18n();
useHead({ title: () => t('dojo.articles.title') });

const { me } = useWorkspace();
const { catalog, product } = useDojo();
const failure = computed<unknown>(() => me.error.value ?? catalog.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  return product.value === undefined ? 'noProduct' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh()]);
</script>

<template>
  <ConfigPage
    :title="t('dojo.articles.title')"
    :description="t('dojo.articles.description')"
    :product-name="product?.name ?? ''"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <UiState
      kind="empty"
      :title="t('dojo.articles.empty.title')"
      :description="t('dojo.articles.empty.text', { product: product?.name ?? '' })"
    />
  </ConfigPage>
</template>
