<script setup lang="ts">
import { computed, watch } from 'vue';
import type { ArticleListItem } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../components/config/ConfigPageAction.vue';
import ArticleList from '../../components/dojo/ArticleList.vue';
import UiButton from '../../components/ui/UiButton.vue';
import { articleAccessAllows } from '../../utils/article-access';
import { EVERY_ARTICLE } from '../../utils/articles';
import type { ArticleFilters } from '../../utils/articles';
import { problemCode } from '../../utils/problem';

/** ADR-0170 §8, §9: where Dojo starts, the articles of the product in use. */
const { t } = useI18n();
useHead({ title: () => t('dojo.articles.title') });

const api = useApi();
const router = useRouter();
const { me, agent } = useWorkspace();
const { catalog, product, productId } = useDojo();
const topics = useDojoTopics(productId);
const articles = useAsyncData(
  () => `dojo-articles-${productId.value ?? ''}`,
  async (): Promise<ArticleListItem[] | null> => (productId.value === undefined ? null : (await api<{ items: ArticleListItem[] }>('/api/knowledge/articles', { query: { productId: productId.value } })).items),
  { watch: [productId] },
);

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? articles.error.value ?? topics.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return articles.data.value === undefined || articles.data.value === null || topics.data.value === undefined || topics.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), articles.refresh(), topics.refresh()]);

const writes = computed(() => articleAccessAllows(product.value?.access, 'AUTHOR'));
/** Kept while the agent goes into an article and back; a topic is of one product, and so are the people in charge. */
const filters = useState<ArticleFilters>('dojo-article-filters', () => EVERY_ARTICLE);
watch(productId, () => (filters.value = { ...filters.value, topicId: '', ownerId: '' }));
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
    <ConfigPageAction v-if="writes">
      <UiButton
        data-part="article-add"
        @click="router.push('/dojo/articles/new')"
      >
        {{ t('dojo.articles.add') }}
      </UiButton>
    </ConfigPageAction>
    <ArticleList
      v-model:filters="filters"
      :articles="articles.data.value ?? []"
      :topics="topics.data.value ?? []"
      :product-name="product?.name ?? ''"
      :writes="writes"
      :edits="articleAccessAllows(product?.access, 'EDITOR')"
      :agent-id="agent?.id"
    />
  </ConfigPage>
</template>
