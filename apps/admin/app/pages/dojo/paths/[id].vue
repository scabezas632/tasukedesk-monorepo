<script setup lang="ts">
import { computed, ref } from 'vue';
import type { LearningPath } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import LearningPathEditor from '../../../components/dojo/LearningPathEditor.vue';
import { useDojoCourses } from '../../../composables/useDojoCourses';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { learningPathActions } from '../../../utils/learning-paths';
import { memberOfProduct } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.id === 'string' && UUID.test(route.params.id) });

/** ADR-0177 §3: one path and who completed it. The API answers it only to whoever publishes in its product, which need not be the one in use. */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, products, productId: inUse } = useDojo();
const actions = learningPathActions((url, options) => api(url, options as Parameters<typeof api>[1]));

const pathId = computed(() => String(route.params.id));
const path = useAsyncData(() => `dojo-path-${pathId.value}`, () => actions.read(pathId.value), { watch: [pathId] });
/** The path on screen is the one the address names: a page reused from one to the next shows nothing of the first while the second loads. */
const shown = computed(() => (path.data.value?.id.toLowerCase() === pathId.value.toLowerCase() ? path.data.value : undefined));
const productId = computed(() => shown.value?.productId);
const product = computed(() => products.value.find((candidate) => candidate.id === productId.value));
const courses = useDojoCourses(productId);
const title = computed(() => shown.value?.title ?? t('dojo.paths.columns.path'));
useHead({ title: () => title.value });

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? path.error.value ?? courses.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null || shown.value === undefined) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return courses.data.value === undefined || courses.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), path.refresh(), courses.refresh()]);

const changed = (next: LearningPath): void => void (path.data.value = next);
const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.params.id !== from.params.id);
</script>

<template>
  <ConfigPage
    :title="title"
    :product-name="product?.name ?? ''"
    :breadcrumb="{ label: t('dojo.paths.title'), to: '/dojo/paths' }"
    :state="state"
    framed
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <LearningPathEditor
      v-if="shown && product"
      :key="shown.id"
      :path="shown"
      :product-id="product.id"
      :product-name="product.name"
      :academy-name="product.academyName"
      :courses="courses.data.value ?? []"
      :context="product.id === inUse ? '' : product.name"
      :adding="route.query.add !== undefined"
      :contacts="agent !== undefined && memberOfProduct(agent, product.id)"
      :actions="actions"
      @dirty="dirty = $event"
      @changed="changed"
      @outdated="courses.reread()"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
