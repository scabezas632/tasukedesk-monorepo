<script setup lang="ts">
import { computed, watch } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../components/config/ConfigPageAction.vue';
import ArticleList from '../../components/dojo/ArticleList.vue';
import ArticleSearch from '../../components/dojo/ArticleSearch.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiIcon from '../../components/ui/UiIcon.vue';
import { useDojoArticles } from '../../composables/useDojoArticles';
import { useDojoTopicTickets } from '../../composables/useDojoTopicTickets';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { articleAccessAllows } from '../../utils/article-access';
import { EVERY_ARTICLE } from '../../utils/article-list';
import type { ArticleSelection } from '../../utils/article-list';
import { problemCode } from '../../utils/problem';

/** ADR-0170 §8, §9: where Dojo starts, the articles of the product in use. */
const { t } = useI18n();
useHead({ title: () => t('dojo.articles.title') });

const router = useRouter();
const { me, agent } = useWorkspace();
const { catalog, product, productId } = useDojo();
const topics = useDojoTopics(productId);
const articles = useDojoArticles(productId);

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? articles.error.value ?? topics.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return articles.data.value === undefined || articles.data.value === null || topics.data.value === undefined || topics.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), articles.refresh(), topics.refresh()]);

const writes = computed(() => articleAccessAllows(product.value?.access, 'AUTHOR'));
const counts = useDojoTopicTickets(productId);
const phone = useMediaQuery('(max-width: 47.99rem)');
/** Kept while the agent goes into an article and back; a topic is of one product, and so is what a view holds. */
const selection = useState<ArticleSelection>('dojo-article-filters', () => EVERY_ARTICLE);
watch(productId, () => (selection.value = { ...EVERY_ARTICLE, query: selection.value.query }));
const searches = computed(() => !phone.value && state.value === 'ready' && (articles.data.value?.length ?? 0) > 0);
</script>

<template>
  <ConfigPage
    class="dojo-articles"
    :title="t('dojo.articles.title')"
    :description="t('dojo.articles.description')"
    description-row
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <template
      v-if="searches"
      #search
    >
      <ArticleSearch
        :model-value="selection.query"
        @update:model-value="selection = { ...selection, query: $event }"
      />
    </template>
    <ConfigPageAction v-if="writes">
      <UiButton
        data-part="article-add"
        :aria-label="phone ? t('dojo.articles.add') : undefined"
        @click="router.push('/dojo/articles/new')"
      >
        <UiIcon
          v-if="phone"
          name="plus"
          :size="18"
        />
        {{ t(phone ? 'dojo.articles.addShort' : 'dojo.articles.add') }}
      </UiButton>
    </ConfigPageAction>
    <ArticleList
      v-model:selection="selection"
      :articles="articles.data.value ?? []"
      :topics="topics.data.value ?? []"
      :product-name="product?.name ?? ''"
      :writes="writes"
      :edits="articleAccessAllows(product?.access, 'EDITOR')"
      :phone="phone"
      :counts="counts"
      :agent-id="agent?.id"
    />
  </ConfigPage>
</template>

<style scoped>
.dojo-articles :deep(.cfg__head) {
  align-items: center;
}

/* A phone keeps the title and the short button in one row: the frame would otherwise give the title the whole of it. */
@media (max-width: 47.99rem) {
  .dojo-articles :deep(.cfg__title) {
    flex-basis: 0;
  }
}
</style>
