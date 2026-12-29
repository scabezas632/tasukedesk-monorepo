<script setup lang="ts">
import { computed } from 'vue';
import type { DojoExam } from '../../composables/useDojoExam';
import { answersNeeded } from '../../utils/exams';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CourseStep from './CourseStep.vue';

/** ADR-0170 §6: the exam of a saved course as its step after the articles: whether it is asked for, what passes it, and the way to its page. */
const props = defineProps<{ courseId: string; loaded: DojoExam }>();
const { t, te, n } = useI18n();
const exam = computed(() => props.loaded.exam.value);
const failure = computed(() => props.loaded.failure.value);
const count = computed(() => props.loaded.count.value);
const unreviewed = computed(() => props.loaded.unreviewed.value);
const summary = computed(() => {
  if (exam.value === undefined || count.value === 0) return t('dojo.exam.card.none');
  const needed = answersNeeded(exam.value.passMark, count.value);
  return t('dojo.exam.step.summary', { questions: t('dojo.courses.questions', { count: n(count.value) }, count.value), right: t('dojo.exam.step.right', { count: n(needed) }, needed) });
});
</script>

<template>
  <CourseStep>
    <template #mark>
      <UiIcon
        name="edit"
        :size="16"
      />
    </template>
    <div
      class="course-step__card"
      data-part="exam-card"
    >
      <div class="exam__what">
        <h2>{{ t('dojo.exam.title') }}</h2>
        <p
          v-if="exam === undefined && failure === undefined"
          role="status"
        >
          {{ t('common.loading') }}
        </p>
        <p v-else-if="exam !== undefined">
          {{ summary }}
        </p>
      </div>
      <UiStateTag
        v-if="exam && !exam.enabled && count > 0"
        state="off"
        data-part="exam-status"
      />
      <NuxtLink
        class="exam__link"
        data-part="exam-open"
        :to="`/dojo/courses/${courseId}/exam`"
        :aria-label="t(exam !== undefined && count === 0 ? 'dojo.exam.step.addLabel' : 'dojo.exam.card.open')"
      >
        {{ t(exam !== undefined && count === 0 ? 'dojo.exam.step.add' : 'dojo.exam.step.edit') }}
      </NuxtLink>
      <UiNotice
        v-if="failure !== undefined"
        class="exam__notice"
        tone="error"
        compact
      >
        {{ t(problemMessageKey(problemCode(failure), (key) => te(key))) }}
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="exam-retry"
            @click="loaded.load"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiNotice>
      <UiNotice
        v-if="unreviewed > 0"
        class="exam__notice"
        tone="warning"
        compact
        silent
        data-part="exam-unreviewed"
      >
        {{ t('dojo.exam.card.unreviewed', { count: n(unreviewed) }, unreviewed) }}
      </UiNotice>
    </div>
  </CourseStep>
</template>

<style scoped>
.exam__what {
  flex: 1 1 10rem;
  min-width: 0;
}

.exam__what h2,
.exam__what p {
  margin: 0;
}

.exam__what h2 {
  font-family: var(--font-ui);
  font-size: var(--text-base);
}

.exam__what p {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.exam__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  padding-inline: var(--space-3);
  margin-inline-start: auto;
  font-weight: 700;
  text-decoration: none;
}

.exam__notice {
  flex: 1 1 100%;
}
</style>
