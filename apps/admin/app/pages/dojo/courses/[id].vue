<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Course } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import CourseEditor from '../../../components/dojo/CourseEditor.vue';
import { useDojoArticles } from '../../../composables/useDojoArticles';
import { useDojoTopics } from '../../../composables/useDojoTopics';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { courseActions } from '../../../utils/courses';
import { memberOfProduct } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.id === 'string' && UUID.test(route.params.id) });

/** ADR-0170 §5, §9: one course and who completed it. The API answers it only to whoever publishes in its product, which need not be the one in use. */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, products, productId: inUse } = useDojo();
const actions = courseActions((url, options) => api(url, options as Parameters<typeof api>[1]));

const courseId = computed(() => String(route.params.id));
const course = useAsyncData(() => `dojo-course-${courseId.value}`, () => actions.read(courseId.value), { watch: [courseId] });
/** The course on screen is the one the address names: a page reused from one to the next shows nothing of the first while the second loads. */
const shown = computed(() => (course.data.value?.id.toLowerCase() === courseId.value.toLowerCase() ? course.data.value : undefined));
const productId = computed(() => shown.value?.productId);
const product = computed(() => products.value.find((candidate) => candidate.id === productId.value));
const articles = useDojoArticles(productId);
/** Said under each step; the course is edited without them. */
const topics = useDojoTopics(productId);
const title = computed(() => shown.value?.title ?? t('dojo.courses.columns.course'));
useHead({ title: () => title.value });

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? course.error.value ?? articles.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null || shown.value === undefined) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return articles.data.value === undefined || articles.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), course.refresh(), articles.refresh()]);

const changed = (next: Course): void => void (course.data.value = next);
const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.params.id !== from.params.id);
</script>

<template>
  <ConfigPage
    :title="title"
    :product-name="product?.name ?? ''"
    :breadcrumb="{ label: t('dojo.courses.title'), to: '/dojo/courses' }"
    :state="state"
    framed
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <CourseEditor
      v-if="shown && product"
      :key="shown.id"
      :course="shown"
      :product-id="product.id"
      :product-name="product.name"
      :academy-name="product.academyName"
      :articles="articles.data.value ?? []"
      :topics="topics.data.value ?? []"
      :context="product.id === inUse ? '' : product.name"
      :adding="route.query.add !== undefined"
      :contacts="agent !== undefined && memberOfProduct(agent, product.id)"
      :actions="actions"
      @dirty="dirty = $event"
      @changed="changed"
      @outdated="articles.reread()"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
