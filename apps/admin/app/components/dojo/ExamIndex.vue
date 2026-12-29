<script setup lang="ts">
import { useId } from 'vue';
import type { ArticleLanguage, ExamArticle, ExamQuestion as SavedQuestion } from '@tasuke/sdk';
import { isOftenMissed, isUnreviewed, MAX_EXAM_QUESTIONS, translationState, wordsIn } from '../../utils/exams';
import type { ExamFaults, QuestionForm } from '../../utils/exams';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §6: what an exam holds, and which of it is open (`open`: `rules` or the id of a question). `saved`: how the questions are now for the customers, which is what the counts are of.
 * A row says when it has something to correct before saving: what was found wrong with it, or an article to review that left the course. `translating`: the language its questions are being
 * translated to; a row then says how far its translation is, and nothing is added (ADR-0172 §6).
 */
const props = defineProps<{ translating?: ArticleLanguage | undefined; open: string; questions: readonly QuestionForm[]; saved: readonly SavedQuestion[]; articles: readonly ExamArticle[]; rulesSummary: string; faults: ExamFaults; error?: string | undefined }>();
const emit = defineEmits<{ choose: [item: string]; add: [] }>();
const { t, n } = useI18n();
const id = useId();
const textOf = (question: QuestionForm): string => (props.translating === undefined ? '' : wordsIn(question, props.translating).text.trim()) || question.text.trim();
/** What is left to do in the language being written. */
function left(question: QuestionForm): { readonly text: string; readonly warns: boolean } | undefined {
  if (props.translating === undefined) return undefined;
  const state = translationState(question, props.translating, props.saved.find((one) => one.id === question.id));
  return state === 'whole' ? undefined : { text: t(`dojo.languages.${state}`), warns: state === 'outdated' };
}
</script>

<template>
  <nav
    class="index"
    :aria-label="t('dojo.exam.index')"
    data-part="exam-index"
  >
    <button
      type="button"
      class="index__row"
      :aria-current="open === 'rules' ? 'true' : undefined"
      data-item="rules"
      data-part="exam-rules-row"
      @click="emit('choose', 'rules')"
    >
      <span
        class="index__mark"
        aria-hidden="true"
      ><UiIcon
        name="sliders"
        :size="14"
      /></span>
      <span class="index__body">
        <span class="index__text">{{ t('dojo.exam.rules') }}</span>
        <span class="index__muted">{{ rulesSummary }}</span>
        <span
          v-if="faults.passMark || faults.attemptsPerDay"
          class="index__warning"
        ><UiIcon
          name="triangle-alert"
          :size="14"
        />{{ t('dojo.exam.faulty') }}</span>
      </span>
    </button>
    <ol
      v-if="questions.length > 0"
      class="index__list"
      role="list"
    >
      <li
        v-for="(question, at) in questions"
        :key="question.id"
      >
        <button
          type="button"
          class="index__row"
          :aria-current="open === question.id ? 'true' : undefined"
          :data-item="question.id"
          data-part="exam-row"
          @click="emit('choose', question.id)"
        >
          <span class="index__mark">{{ n(at + 1) }}</span>
          <span class="index__body">
            <span
              class="index__text index__text--question"
              data-part="exam-row-text"
            >{{ textOf(question) || t('dojo.exam.question', { number: n(at + 1) }) }}</span>
            <span
              v-if="left(question)"
              :class="left(question)?.warns ? 'index__warning' : 'index__muted'"
              data-part="exam-row-translation"
            ><UiIcon
              v-if="left(question)?.warns"
              name="triangle-alert"
              :size="14"
            />{{ left(question)?.text }}</span>
            <template
              v-for="tally in saved.filter((one) => one.id === question.id && one.asked > 0)"
              :key="tally.id"
            >
              <span
                v-if="isOftenMissed(tally)"
                class="index__warning"
                data-part="exam-row-often"
              ><UiIcon
                name="triangle-alert"
                :size="14"
              /><span data-part="exam-row-missed">{{ t('dojo.exam.missedBy', { missed: n(tally.missed), count: n(tally.asked) }) }}</span></span>
              <span
                v-else
                class="index__muted"
                data-part="exam-row-missed"
              >{{ t('dojo.exam.missedBy', { missed: n(tally.missed), count: n(tally.asked) }) }}</span>
            </template>
            <span
              v-if="faults.byQuestion[question.id] || isUnreviewed(question, articles)"
              class="index__warning"
              data-part="exam-row-faulty"
            ><UiIcon
              name="triangle-alert"
              :size="14"
            />{{ t('dojo.exam.faulty') }}</span>
          </span>
        </button>
      </li>
    </ol>
    <div
      v-if="translating === undefined"
      class="index__foot"
    >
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
        v-if="questions.length >= MAX_EXAM_QUESTIONS"
        class="index__muted"
        data-part="exam-full"
      >
        {{ t('dojo.exam.reasons.questions.TOO_MANY', { max: n(MAX_EXAM_QUESTIONS) }) }}
      </p>
      <UiButton
        v-else
        variant="quiet"
        :aria-describedby="error ? `${id}-error` : undefined"
        data-part="exam-question-add"
        @click="emit('add')"
      >
        <UiIcon
          name="plus"
          :size="18"
        />{{ t('dojo.exam.add') }}
      </UiButton>
    </div>
  </nav>
</template>

<style scoped>
.index,
.index__list,
.index__body,
.index__foot {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  min-width: 0;
}

.index {
  align-content: start;
  padding: var(--space-2);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.index__list {
  margin: 0;
  padding: var(--space-1) 0 0;
  list-style: none;
  border-block-start: 1px solid var(--color-line);
}

.index__row {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-3);
  font: inherit;
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.index__row:hover {
  background: var(--color-surface-sunken);
}

.index__row[aria-current='true'] {
  background: var(--color-selected);
}

.index__row[aria-current='true'] .index__text {
  font-weight: 700;
  color: var(--color-action-text);
}

.index__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  font-size: var(--text-xs);
  font-weight: 700;
  background: var(--color-surface);
  border: 1.5px solid var(--color-line-strong);
  border-radius: 50%;
}

.index__text {
  font-weight: 500;
  overflow-wrap: anywhere;
}

/* Two lines of it: enough to know which one it is. */
.index__text--question {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  line-height: var(--leading-tight);
}

.index__muted,
.index__warning {
  margin: 0;
  font-size: var(--text-xs);
}

.index__muted {
  color: var(--color-ink-muted);
}

.index__warning {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 700;
}

.index__warning :deep(svg) {
  flex: none;
  color: var(--color-warning-line);
}

.index__foot {
  justify-items: center;
  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-line);
}
</style>
