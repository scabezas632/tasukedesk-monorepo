<script setup lang="ts">
import { computed, watch } from 'vue';
import type { CourseList as CoursesAnswer, CourseListItem } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import ArticleSearch from '../../../components/dojo/ArticleSearch.vue';
import CourseList from '../../../components/dojo/CourseList.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import { useDojoArticles } from '../../../composables/useDojoArticles';
import { articleAccessAllows } from '../../../utils/article-access';
import { problemCode } from '../../../utils/problem';

/** ADR-0170 §5, §9: the courses of the product in use, for whoever publishes in it. Nobody else is read them. */
const { t } = useI18n();
useHead({ title: () => t('dojo.courses.title') });

const api = useApi();
const router = useRouter();
const { me } = useWorkspace();
const { catalog, product, productId } = useDojo();
const publishes = computed(() => articleAccessAllows(product.value?.access, 'EDITOR'));
const courses = useAsyncData(
  () => `dojo-courses-${productId.value ?? ''}-${publishes.value}`,
  async (): Promise<CourseListItem[] | null> =>
    productId.value === undefined || !publishes.value ? null : (await api<CoursesAnswer>('/api/knowledge/courses', { query: { productId: productId.value } })).items,
  { watch: [productId, publishes] },
);
/** The titles of their steps. */
const articles = useDojoArticles(computed(() => (publishes.value ? productId.value : undefined)));

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? courses.error.value ?? articles.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!publishes.value) return 'forbidden';
  return courses.data.value === undefined || courses.data.value === null || articles.data.value === undefined || articles.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), courses.refresh(), articles.refresh()]);

/** Kept while the agent goes into a course and back. */
const query = useState<string>('dojo-course-query', () => '');
watch(productId, () => (query.value = ''));
/** A handful of courses are all in sight: the search comes with the seventh. */
const searches = computed(() => state.value === 'ready' && (courses.data.value?.length ?? 0) > 6);
</script>

<template>
  <ConfigPage
    class="dojo-courses"
    :title="t('dojo.courses.title')"
    :description="t('dojo.courses.description')"
    description-row
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    :forbidden="{ title: t('dojo.courses.forbidden.title'), text: t('dojo.courses.forbidden.text', { product: product?.name ?? '' }) }"
    @retry="retry"
  >
    <template
      v-if="searches"
      #search
    >
      <ArticleSearch
        v-model="query"
        :label="t('dojo.courses.search')"
        :placeholder="t('dojo.courses.search')"
        data-part="courses-search"
      />
    </template>
    <ConfigPageAction>
      <UiButton
        data-part="course-add"
        @click="router.push('/dojo/courses/new')"
      >
        {{ t('dojo.courses.add') }}
      </UiButton>
    </ConfigPageAction>
    <CourseList
      :query="searches ? query : ''"
      :courses="courses.data.value ?? []"
      :articles="articles.data.value ?? []"
      :product-name="product?.name ?? ''"
      @update:query="query = $event"
    />
  </ConfigPage>
</template>

<style scoped>
.dojo-courses :deep(.cfg__head) {
  align-items: center;
}
</style>
