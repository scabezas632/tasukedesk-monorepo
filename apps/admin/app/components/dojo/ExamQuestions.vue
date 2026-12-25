<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from 'vue';
import type { ExamArticle, ExamQuestion as SavedQuestion } from '@tasuke/sdk';
import { MAX_EXAM_QUESTIONS, newQuestion } from '../../utils/exams';
import type { QuestionFaults, QuestionForm } from '../../utils/exams';
import { movedIds } from '../../utils/moved-ids';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import ExamQuestion from './ExamQuestion.vue';

/**
 * ADR-0170 §6: the questions of an exam in their order. `saved`: how they are now for the customers, which is what the counts are of. Every change is said for a screen reader and leaves the
 * focus where the next one is made.
 */
const props = defineProps<{ ofPath: boolean; articles: readonly ExamArticle[]; saved: readonly SavedQuestion[]; faults: Readonly<Record<string, QuestionFaults>>; error?: string | undefined }>();
const questions = defineModel<QuestionForm[]>({ required: true });
const { t, n } = useI18n();
const id = useId();
const root = useTemplateRef<HTMLElement>('root');

const said = ref('');
/** The button that was pressed may be gone or have nowhere to go: the focus takes the first of these that can be used, or else the button that adds a question. */
async function focusOn(...controls: ReadonlyArray<readonly [questionId: string | undefined, selector: string]>): Promise<void> {
  await nextTick();
  for (const [questionId, selector] of controls) {
    const control = root.value?.querySelector<HTMLButtonElement | HTMLTextAreaElement>(`[data-question="${questionId ?? ''}"] ${selector}`);
    if (control?.disabled === false) return control.focus();
  }
  root.value?.querySelector<HTMLElement>('[data-part="exam-question-add"]')?.focus();
}
const [UP, DOWN, REMOVE] = ['[data-part="exam-question-up"]', '[data-part="exam-question-down"]', '[data-part="exam-question-remove"]'];

const write = (written: QuestionForm): void => void (questions.value = questions.value.map((question) => (question.id === written.id ? written : question)));
function add(): void {
  const question = newQuestion(props.ofPath ? props.articles : []);
  questions.value = [...questions.value, question];
  said.value = '';
  void focusOn([question.id, '[data-part="exam-question-text"] textarea']);
}
function move(questionId: string, offset: -1 | 1): void {
  const order = movedIds(questions.value.map((question) => question.id), questionId, offset);
  if (order === undefined) return;
  questions.value = order.flatMap((one) => questions.value.find((question) => question.id === one) ?? []);
  said.value = t('dojo.exam.moved', { position: n(order.indexOf(questionId) + 1), count: n(order.length) });
  void focusOn(...(offset === -1 ? ([[questionId, UP], [questionId, DOWN]] as const) : ([[questionId, DOWN], [questionId, UP]] as const)));
}
function remove(at: number): void {
  const left = questions.value.filter((_, index) => index !== at);
  questions.value = left;
  said.value = t('dojo.exam.removed', { number: n(at + 1) });
  void focusOn([(left[at] ?? left[at - 1])?.id, REMOVE]);
}
const tallyOf = (questionId: string): SavedQuestion | undefined => props.saved.find((question) => question.id === questionId);
</script>

<template>
  <div
    ref="root"
    class="questions"
    role="group"
    tabindex="-1"
    :aria-labelledby="`${id}-label`"
    :aria-describedby="error ? `${id}-error` : undefined"
    :data-invalid="error ? 'true' : undefined"
    data-part="exam-questions"
  >
    <h2 :id="`${id}-label`">
      {{ t('dojo.exam.questions') }}
    </h2>
    <UiNotice
      v-if="error"
      :id="`${id}-error`"
      tone="error"
      compact
      data-part="exam-questions-error"
    >
      {{ error }}
    </UiNotice>
    <p
      class="sr-only"
      role="status"
      data-part="exam-moved"
    >
      {{ said }}
    </p>
    <p
      v-if="questions.length === 0"
      class="cfg-muted"
    >
      {{ t('dojo.exam.noQuestions') }}
    </p>
    <ol
      v-else
      class="questions__list"
      role="list"
    >
      <li
        v-for="(question, at) in questions"
        :key="question.id"
        class="questions__row"
        :data-question="question.id"
        data-part="exam-question"
      >
        <div
          role="group"
          class="questions__one"
          :aria-labelledby="`${id}-${question.id}`"
        >
          <div class="questions__head">
            <h3 :id="`${id}-${question.id}`">
              {{ t('dojo.exam.question', { number: n(at + 1) }) }}
            </h3>
            <div class="questions__actions">
              <UiButton
                variant="quiet"
                :disabled="at === 0"
                :aria-label="t('dojo.exam.moveUp', { number: n(at + 1) })"
                data-part="exam-question-up"
                @click="move(question.id, -1)"
              >
                ↑
              </UiButton>
              <UiButton
                variant="quiet"
                :disabled="at === questions.length - 1"
                :aria-label="t('dojo.exam.moveDown', { number: n(at + 1) })"
                data-part="exam-question-down"
                @click="move(question.id, 1)"
              >
                ↓
              </UiButton>
              <UiButton
                variant="quiet"
                :aria-label="t('dojo.exam.removeOf', { number: n(at + 1) })"
                data-part="exam-question-remove"
                @click="remove(at)"
              >
                {{ t('dojo.exam.remove') }}
              </UiButton>
            </div>
          </div>
          <ExamQuestion
            :model-value="question"
            :number="at + 1"
            :of-path="ofPath"
            :articles="articles"
            :faults="faults[question.id]"
            :tally="tallyOf(question.id)"
            @update:model-value="write"
          />
        </div>
      </li>
    </ol>
    <p
      v-if="questions.length >= MAX_EXAM_QUESTIONS"
      class="cfg-muted"
      data-part="exam-full"
    >
      {{ t('dojo.exam.reasons.questions.TOO_MANY', { max: n(MAX_EXAM_QUESTIONS) }) }}
    </p>
    <div v-else>
      <UiButton
        variant="secondary"
        data-part="exam-question-add"
        @click="add"
      >
        {{ t('dojo.exam.add') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.questions,
.questions__one {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.questions p,
.questions h2,
.questions h3 {
  margin: 0;
}

.questions h2 {
  font-size: var(--text-md);
}

.questions h3 {
  font-size: var(--text-base);
}

.questions__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.questions__row {
  padding-block: var(--space-4);
  border-block-start: 1px solid var(--color-line);
}

.questions__row:last-child {
  border-block-end: 1px solid var(--color-line);
}

.questions__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.questions__actions {
  display: flex;
  margin-inline-start: auto;
}
</style>
