<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Exam } from '@tasuke/sdk';
import ConfigPage from '../../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../../components/config/UnsavedChangesDialog.vue';
import ExamEditor from '../../../../components/dojo/ExamEditor.vue';
import { useUnsavedChanges } from '../../../../composables/useUnsavedChanges';
import { examActions } from '../../../../utils/exams';
import type { ExamSubject } from '../../../../utils/exams';
import { memberOfProduct } from '../../../../utils/navigation';
import { problemCode } from '../../../../utils/problem';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: ({ params: { subject, id } }) => (subject === 'articles' || subject === 'courses') && typeof id === 'string' && UUID.test(id) });

/** ADR-0170 §6, §9: the exam of an article or of a course, at the address of what it is of. The API answers it only to whoever publishes in its product, which need not be the one in use. */
const { t } = useI18n();
const route = useRoute<'dojo-subject-id-exam'>();
const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, products, productId: inUse } = useDojo();

const subject = computed<ExamSubject>(() => (route.params.subject === 'courses' ? 'course' : 'article'));
const id = computed(() => String(route.params.id));
const actions = computed(() => examActions((url, options) => api(url, options as Parameters<typeof api>[1]), subject.value, id.value));
const exam = useAsyncData(() => `dojo-exam-${subject.value}-${id.value}`, () => actions.value.read(), { watch: [subject, id] });
/** The exam on screen is the one the address names: a page reused from one to the next shows nothing of the first while the second loads. */
const shown = computed(() => {
  const read = exam.data.value;
  return read?.id.toLowerCase() === id.value.toLowerCase() && (read.kind === 'COURSE') === (subject.value === 'course') ? read : undefined;
});
const product = computed(() => products.value.find((candidate) => candidate.id === shown.value?.productId));
const title = computed(() => shown.value?.title ?? '');
useHead({ title: () => (title.value === '' ? t('dojo.exam.title') : t('dojo.exam.of', { title: title.value })) });
const back = computed(() => ({
  label: title.value !== '' ? title.value : t(subject.value === 'course' ? 'dojo.courses.columns.course' : 'dojo.articles.columns.article'),
  to: `/dojo/${subject.value === 'course' ? 'courses' : 'articles'}/${id.value}`,
}));

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? exam.error.value ?? undefined);
const state = computed(() => {
  if (failure.value !== undefined) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null || shown.value === undefined) return 'loading';
  return product.value === undefined ? 'noProduct' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), exam.refresh()]);

const changed = (next: Exam): void => void (exam.data.value = next);
const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.path !== from.path);
</script>

<template>
  <ConfigPage
    :title="t('dojo.exam.title')"
    :description="t('dojo.exam.description')"
    :product-name="product?.name ?? ''"
    :breadcrumb="back"
    :state="state"
    framed
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <ExamEditor
      v-if="shown && product"
      :key="`${subject}-${shown.id}`"
      :exam="shown"
      :academy-name="product.academyName"
      :context="product.id === inUse ? '' : product.name"
      :contacts="agent !== undefined && memberOfProduct(agent, product.id)"
      :actions="actions"
      @dirty="dirty = $event"
      @changed="changed"
    />
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>
