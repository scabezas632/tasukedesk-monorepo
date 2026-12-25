<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { Exam } from '@tasuke/sdk';
import { examActions, isUnreviewed } from '../../utils/exams';
import type { ExamSubject } from '../../utils/exams';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * ADR-0170 §6: the exam of an article or of a learning path, beside it: whether the customers are asked for it, what it takes to pass, and the way to its page. `version`: that of the path, so
 * that it is read again when a saved one no longer has the article where a question is reviewed.
 */
const props = defineProps<{ kind: ExamSubject; id: string; version?: number }>();
const { t, te, n } = useI18n();
const api = useApi();
const PAGES = { article: 'articles', path: 'paths' } as const;

const exam = shallowRef<Exam>();
const failure = ref<unknown>();
let generation = 0;
async function load(): Promise<void> {
  const mine = ++generation;
  try {
    const read = await examActions((url, options) => api(url, options as Parameters<typeof api>[1]), props.kind, props.id).read();
    if (mine !== generation) return;
    exam.value = read;
    failure.value = undefined;
  } catch (error) {
    if (mine === generation) failure.value = error;
  }
}
watch(
  () => [props.kind, props.id] as const,
  () => {
    exam.value = undefined;
    failure.value = undefined;
  },
);
watch(() => [props.kind, props.id, props.version] as const, load, { immediate: true });
const count = computed(() => exam.value?.questions.length ?? 0);
const unreviewed = computed(() => (exam.value === undefined ? 0 : exam.value.questions.filter((question) => isUnreviewed(question, exam.value?.articles ?? [])).length));
</script>

<template>
  <section
    class="cfg-card exam-card"
    data-part="exam-card"
  >
    <h2>{{ t('dojo.exam.title') }}</h2>
    <UiNotice
      v-if="failure !== undefined"
      tone="error"
      compact
    >
      {{ t(problemMessageKey(problemCode(failure), (key) => te(key))) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="exam-retry"
          @click="load"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiNotice>
    <p
      v-else-if="exam === undefined"
      class="cfg-muted"
      role="status"
    >
      {{ t('common.loading') }}
    </p>
    <template v-else>
      <p>
        <UiStateTag
          :state="exam.enabled ? 'on' : 'off'"
          data-part="exam-status"
        />
      </p>
      <p>{{ count === 0 ? t('dojo.exam.card.none') : t('dojo.exam.card.summary', { count: n(count), passMark: n(exam.passMark) }, count) }}</p>
      <p v-if="exam.enabled && exam.certificate">
        {{ t('dojo.exam.card.certificate') }}
      </p>
      <UiNotice
        v-if="unreviewed > 0"
        tone="warning"
        compact
        silent
        data-part="exam-unreviewed"
      >
        {{ t('dojo.exam.card.unreviewed', { count: n(unreviewed) }, unreviewed) }}
      </UiNotice>
    </template>
    <NuxtLink
      class="exam-card__link"
      data-part="exam-open"
      :to="`/dojo/${PAGES[kind]}/${id}/exam`"
    >
      {{ exam !== undefined && count === 0 ? t('dojo.exam.card.create') : t('dojo.exam.card.open') }}
    </NuxtLink>
  </section>
</template>

<style scoped>
.exam-card {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.exam-card h2,
.exam-card p {
  margin: 0;
  overflow-wrap: anywhere;
}

.exam-card h2 {
  font-size: var(--text-md);
}

.exam-card__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
}
</style>
