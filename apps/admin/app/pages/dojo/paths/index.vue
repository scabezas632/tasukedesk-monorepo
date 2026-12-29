<script setup lang="ts">
import { computed, watch } from 'vue';
import type { LearningPathList as PathsAnswer, LearningPathListItem } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import ArticleSearch from '../../../components/dojo/ArticleSearch.vue';
import LearningPathList from '../../../components/dojo/LearningPathList.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import { useDojoCourses } from '../../../composables/useDojoCourses';
import { articleAccessAllows } from '../../../utils/article-access';
import { problemCode } from '../../../utils/problem';

/** ADR-0177 §3: the paths of courses of the product in use, for whoever publishes in it. Nobody else is read them. */
const { t } = useI18n();
useHead({ title: () => t('dojo.paths.title') });

const api = useApi();
const router = useRouter();
const { me } = useWorkspace();
const { catalog, product, productId } = useDojo();
const publishes = computed(() => articleAccessAllows(product.value?.access, 'EDITOR'));
const paths = useAsyncData(
  () => `dojo-paths-${productId.value ?? ''}-${publishes.value}`,
  async (): Promise<LearningPathListItem[] | null> =>
    productId.value === undefined || !publishes.value ? null : (await api<PathsAnswer>('/api/knowledge/learning-paths', { query: { productId: productId.value } })).items,
  { watch: [productId, publishes] },
);
/** The titles and states of their steps, and whether there is one to put in a path at all. */
const courses = useDojoCourses(computed(() => (publishes.value ? productId.value : undefined)));

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? paths.error.value ?? courses.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!publishes.value) return 'forbidden';
  return paths.data.value === undefined || paths.data.value === null || courses.data.value === undefined || courses.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), paths.refresh(), courses.refresh()]);

/** Kept while the agent goes into a path and back. */
const query = useState<string>('dojo-path-query', () => '');
watch(productId, () => (query.value = ''));
/** A handful of paths are all in sight: the search comes with the seventh. */
const searches = computed(() => state.value === 'ready' && (paths.data.value?.length ?? 0) > 6);
</script>

<template>
  <ConfigPage
    class="dojo-paths"
    :title="t('dojo.paths.title')"
    :description="t('dojo.paths.description')"
    description-row
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    :forbidden="{ title: t('dojo.paths.forbidden.title'), text: t('dojo.paths.forbidden.text', { product: product?.name ?? '' }) }"
    @retry="retry"
  >
    <template
      v-if="searches"
      #search
    >
      <ArticleSearch
        v-model="query"
        :label="t('dojo.paths.search')"
        :placeholder="t('dojo.paths.search')"
        data-part="paths-search"
      />
    </template>
    <!-- While there is none, the empty state offers the first one. -->
    <ConfigPageAction v-if="(paths.data.value?.length ?? 0) > 0">
      <UiButton
        data-part="path-add"
        @click="router.push('/dojo/paths/new')"
      >
        {{ t('dojo.paths.add') }}
      </UiButton>
    </ConfigPageAction>
    <LearningPathList
      :query="searches ? query : ''"
      :paths="paths.data.value ?? []"
      :courses="courses.data.value ?? []"
      :product-name="product?.name ?? ''"
      @update:query="query = $event"
      @add="router.push('/dojo/paths/new')"
    />
  </ConfigPage>
</template>

<style scoped>
.dojo-paths :deep(.cfg__head) {
  align-items: center;
}
</style>
