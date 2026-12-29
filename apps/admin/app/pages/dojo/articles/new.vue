<script setup lang="ts">
import { computed, ref } from 'vue';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import ArticleEditor from '../../../components/dojo/ArticleEditor.vue';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { articleAccessAllows } from '../../../utils/article-access';
import { articleActions } from '../../../utils/articles';
import { problemCode } from '../../../utils/problem';

/** ADR-0170 §1: a new article of the product in use. Nothing exists until its first draft is saved; then the page is the article's. The address may name the topic it starts with. */
const { t } = useI18n();
useHead({ title: () => t('dojo.articles.add') });

const router = useRouter();
const route = useRoute();
const api = useApi();
const { me } = useWorkspace();
const { catalog, product, productId, videos, captionGenerator } = useDojo();
const topics = useDojoTopics(productId);
const actions = articleActions((url, options) => api(url, options as Parameters<typeof api>[1]));

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? topics.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!articleAccessAllows(product.value.access, 'AUTHOR')) return 'forbidden';
  return topics.data.value === undefined || topics.data.value === null ? 'loading' : 'ready';
});
/** «Escribir» of a topic in the list asks for it in the address; only a topic of this product that can still be chosen is taken. */
const askedTopic = computed(() => topics.data.value?.find(({ id, archived }) => id === route.query.topic && !archived)?.id);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), topics.refresh()]);

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => false);
</script>

<template>
  <ConfigPage
    framed
    :title="t('dojo.articles.add')"
    :product-name="product?.name ?? ''"
    :breadcrumb="{ label: t('dojo.articles.title'), to: '/dojo' }"
    :state="state"
    :forbidden="{ title: t('config.forbiddenMember.title'), text: t('errors.ARTICLE_NOT_ALLOWED') }"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <ArticleEditor
      v-if="product"
      :key="product.id"
      :product-id="product.id"
      :product-name="product.name"
      :access="product.access"
      :topics="topics.data.value ?? []"
      :topic-id="askedTopic"
      :videos="videos"
      :caption-generator="captionGenerator"
      :actions="actions"
      @dirty="dirty = $event"
      @created="router.replace(`/dojo/articles/${$event}`)"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
