<script setup lang="ts">
import { computed, ref } from 'vue';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import LearningPathEditor from '../../../components/dojo/LearningPathEditor.vue';
import { useDojoArticles } from '../../../composables/useDojoArticles';
import { useDojoTopics } from '../../../composables/useDojoTopics';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { articleAccessAllows } from '../../../utils/article-access';
import { learningPathActions } from '../../../utils/learning-paths';
import { problemCode } from '../../../utils/problem';

/** ADR-0170 §5: a new learning path of the product in use. Nothing exists until it is saved; then the page is the path's. */
const { t } = useI18n();
useHead({ title: () => t('dojo.paths.add') });

const router = useRouter();
const api = useApi();
const { me } = useWorkspace();
const { catalog, product, productId } = useDojo();
const publishes = computed(() => articleAccessAllows(product.value?.access, 'EDITOR'));
const articles = useDojoArticles(computed(() => (publishes.value ? productId.value : undefined)));
const topics = useDojoTopics(computed(() => (publishes.value ? productId.value : undefined)));
const actions = learningPathActions((url, options) => api(url, options as Parameters<typeof api>[1]));

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? articles.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null) return 'loading';
  if (product.value === undefined) return 'noProduct';
  if (!publishes.value) return 'forbidden';
  return articles.data.value === undefined || articles.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), articles.refresh()]);

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => false);
</script>

<template>
  <ConfigPage
    :title="t('dojo.paths.add')"
    :product-name="product?.name ?? ''"
    :breadcrumb="{ label: t('dojo.paths.title'), to: '/dojo/paths' }"
    :state="state"
    framed
    :forbidden="{ title: t('dojo.paths.forbidden.title'), text: t('dojo.paths.forbidden.text', { product: product?.name ?? '' }) }"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <LearningPathEditor
      v-if="product"
      :key="product.id"
      :product-id="product.id"
      :product-name="product.name"
      :academy-name="product.academyName"
      :articles="articles.data.value ?? []"
      :topics="topics.data.value ?? []"
      :actions="actions"
      @dirty="dirty = $event"
      @created="router.replace(`/dojo/paths/${$event}`)"
      @outdated="articles.reread()"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
