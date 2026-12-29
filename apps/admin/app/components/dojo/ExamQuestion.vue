<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef } from 'vue';
import type { ExamArticle } from '@tasuke/sdk';
import { isOftenMissed, isUnreviewed, MAX_OPTION_TEXT, MAX_QUESTION_OPTIONS, MAX_QUESTION_TEXT, MIN_QUESTION_OPTIONS, newOption, QUESTION_KINDS, questionOfKind, withRight } from '../../utils/exams';
import type { QuestionFaults, QuestionForm, QuestionKind } from '../../utils/exams';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0170 §6: the question that is open: what it asks, how it is answered, what is right and where it is reviewed. `tally`: how many people were asked it as it is saved and how many of them
 * missed it, never who. Moving and removing it are asked of whoever holds the exam. `articleId`: the article an exam is of, when it is of one.
 */
const props = defineProps<{ number: number; count: number; forCourse: boolean; articleId: string; articles: readonly ExamArticle[]; faults?: QuestionFaults | undefined; tally?: { readonly asked: number; readonly missed: number } | undefined }>();
const emit = defineEmits<{ move: [offset: -1 | 1]; remove: [] }>();
const question = defineModel<QuestionForm>({ required: true });
const { t, te, n } = useI18n();
const id = useId();
const root = useTemplateRef<HTMLElement>('root');

const change = (part: Partial<QuestionForm>): void => void (question.value = { ...question.value, ...part });
function said(part: keyof QuestionFaults, reason: string | undefined): string | undefined {
  if (reason === undefined) return undefined;
  return t([`dojo.exam.reasons.${part}.${reason}`, `dojo.article.reasons.${reason}`].find((key) => te(key)) ?? 'errors.INVALID_EXAM');
}

const kinds = computed(() => QUESTION_KINDS.map((kind) => ({ value: kind, label: t(`dojo.exam.kinds.${kind}`) })));
const ANSWERS = [true, false] as const;

/** Its article left the course: whoever misses it has nowhere to review it, so it is said before it is saved. */
const gone = computed(() => isUnreviewed(question.value, props.articles));
const often = computed(() => (props.tally !== undefined && isOftenMissed(props.tally) ? props.tally : undefined));
/** The article that explains it: the one of the exam, or the one chosen among those of its course. */
const reviewed = computed(() => (!props.forCourse ? props.articleId : gone.value ? null : question.value.reviewArticleId));
const reviews = computed(() => props.articles.map((article) => ({ value: article.id, label: article.published ? article.title : t('dojo.exam.reviewUnseen', { title: article.title }) })));

/** The focus stays among the options: on the text of one, or on the button that takes it away. */
async function focusOn(at: number, part: 'text' | 'remove'): Promise<void> {
  await nextTick();
  const row = root.value?.querySelectorAll('[data-part="exam-option"]')[at];
  const control = row?.querySelector<HTMLElement>(part === 'text' ? '[data-part="exam-option-text"] input' : '[data-part="exam-option-remove"]');
  (control ?? root.value?.querySelector<HTMLElement>('[data-part="exam-option-add"]'))?.focus();
}
function addOption(): void {
  const options = [...question.value.options, newOption()];
  change({ options });
  void focusOn(options.length - 1, 'text');
}
function removeOption(at: number): void {
  const options = question.value.options.filter((_, index) => index !== at);
  change({ options });
  void focusOn(Math.min(at, options.length - 1), 'remove');
}
const writeOption = (at: number, text: string): void => change({ options: question.value.options.map((option, index) => (index === at ? { ...option, text } : option)) });
/** Enter goes on to the next option, a new one after the last: it never saves the exam. */
function nextOption(at: number): void {
  if (at < question.value.options.length - 1) void focusOn(at + 1, 'text');
  else if (question.value.options.length < MAX_QUESTION_OPTIONS) addOption();
}
</script>

<template>
  <section
    ref="root"
    class="question"
    :aria-labelledby="`${id}-heading`"
    data-part="exam-question"
  >
    <div class="question__head">
      <h1
        :id="`${id}-heading`"
        tabindex="-1"
        data-part="exam-heading"
      >
        {{ t('dojo.exam.position', { number: n(number), count: n(count) }) }}
      </h1>
      <div class="question__actions">
        <UiButton
          variant="icon"
          :disabled="number === 1"
          :aria-label="t('dojo.exam.moveUp', { number: n(number) })"
          data-part="exam-question-up"
          @click="emit('move', -1)"
        >
          <UiIcon name="arrow-up" />
        </UiButton>
        <UiButton
          variant="icon"
          :disabled="number === count"
          :aria-label="t('dojo.exam.moveDown', { number: n(number) })"
          data-part="exam-question-down"
          @click="emit('move', 1)"
        >
          <UiIcon name="arrow-down" />
        </UiButton>
        <UiButton
          variant="icon"
          :aria-label="t('dojo.exam.removeOf', { number: n(number) })"
          data-part="exam-question-remove"
          @click="emit('remove')"
        >
          <UiIcon name="trash" />
        </UiButton>
      </div>
    </div>
    <UiNotice
      v-if="often"
      tone="warning"
      :title="t('dojo.exam.often.title', { missed: n(often.missed), count: n(often.asked) })"
      silent
      data-part="exam-question-missed"
    >
      {{ t('dojo.exam.often.hint') }}
    </UiNotice>
    <!-- One line for the API: a line break typed or pasted is a space. -->
    <UiInput
      :model-value="question.text"
      :label="t('dojo.exam.text')"
      :error="said('text', faults?.text)"
      :maxlength="MAX_QUESTION_TEXT"
      :rows="1"
      multiline
      class="question__text"
      data-part="exam-question-text"
      @update:model-value="change({ text: $event.replace(/[\r\n]+/g, ' ') })"
    />
    <UiSelect
      class="question__select"
      :model-value="question.kind"
      :label="t('dojo.exam.kind')"
      :options="kinds"
      data-part="exam-question-kind"
      @update:model-value="question = questionOfKind(question, $event as QuestionKind)"
    />
    <fieldset
      class="question__options"
      tabindex="-1"
      :aria-describedby="faults?.options ? `${id}-options-error` : question.kind === 'TRUE_FALSE' ? undefined : `${id}-mark`"
      :data-invalid="faults?.options ? 'true' : undefined"
      data-part="exam-question-options"
    >
      <legend class="question__label">
        {{ question.kind === 'TRUE_FALSE' ? t('dojo.exam.rightAnswer') : t('dojo.exam.options') }}
      </legend>
      <p
        v-if="question.kind !== 'TRUE_FALSE'"
        :id="`${id}-mark`"
        class="question__hint"
      >
        {{ t(`dojo.exam.mark.${question.kind}`) }}
      </p>
      <UiNotice
        v-if="faults?.options"
        :id="`${id}-options-error`"
        tone="error"
        compact
      >
        {{ said('options', faults.options) }}
      </UiNotice>
      <div
        v-if="question.kind === 'TRUE_FALSE'"
        class="question__answers"
      >
        <label
          v-for="answer in ANSWERS"
          :key="String(answer)"
          class="question__answer"
        >
          <input
            type="radio"
            :name="`${id}-answer`"
            :checked="question.answer === answer"
            :data-part="`exam-answer-${answer}`"
            @change="change({ answer })"
          >
          {{ t(`dojo.exam.${answer}`) }}
        </label>
      </div>
      <template v-else>
        <div
          v-for="(option, at) in question.options"
          :key="option.id"
          class="question__option"
          data-part="exam-option"
        >
          <!-- The whole square around the mark takes the press. -->
          <label class="question__right">
            <input
              :type="question.kind === 'ONE' ? 'radio' : 'checkbox'"
              :name="`${id}-right`"
              :checked="option.right"
              :aria-label="t('dojo.exam.right', { number: n(at + 1) })"
              data-part="exam-option-right"
              @change="question = withRight(question, option.id, ($event.target as HTMLInputElement).checked)"
            >
          </label>
          <UiInput
            :model-value="option.text"
            :label="t('dojo.exam.option', { number: n(at + 1) })"
            :maxlength="MAX_OPTION_TEXT"
            hide-label
            data-part="exam-option-text"
            @update:model-value="writeOption(at, $event)"
            @keydown.enter.prevent="nextOption(at)"
          />
          <UiButton
            v-if="question.options.length > MIN_QUESTION_OPTIONS"
            variant="icon"
            :aria-label="t('dojo.exam.removeOption', { number: n(at + 1) })"
            data-part="exam-option-remove"
            @click="removeOption(at)"
          >
            <UiIcon name="x" />
          </UiButton>
        </div>
        <div v-if="question.options.length < MAX_QUESTION_OPTIONS">
          <UiButton
            variant="quiet"
            :aria-label="t('dojo.exam.addOptionTo', { number: n(number) })"
            data-part="exam-option-add"
            @click="addOption"
          >
            {{ t('dojo.exam.addOption') }}
          </UiButton>
        </div>
      </template>
    </fieldset>
    <UiSelect
      v-if="forCourse"
      class="question__select"
      :model-value="gone ? '' : (question.reviewArticleId ?? '')"
      :label="t('dojo.exam.review')"
      :options="reviews"
      :placeholder="t('dojo.exam.chooseReview')"
      :error="said('review', gone ? 'GONE' : faults?.review)"
      data-part="exam-question-review"
      @update:model-value="change({ reviewArticleId: $event === '' ? null : $event })"
    />
    <NuxtLink
      v-if="reviewed"
      class="question__open"
      :to="`/dojo/articles/${reviewed}`"
      data-part="exam-open-article"
    >
      {{ t('dojo.exam.openArticle') }}
    </NuxtLink>
  </section>
</template>

<style scoped>
.question,
.question__options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.question p,
.question h1 {
  margin: 0;
}

.question h1 {
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

.question__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  justify-content: space-between;
}

.question__actions {
  display: flex;
  margin-inline-start: auto;
}

.question__open {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  min-height: var(--tap);
  font-weight: 700;
}

/* As tall as what is asked. */
.question__text :deep(.field__control) {
  field-sizing: content;
  resize: none;
}

.question__select {
  max-width: 24rem;
}

.question__options {
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.question__label {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.question__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.question__option {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}

.question__option > .field {
  flex: 1;
  min-width: 0;
}

.question__right {
  display: grid;
  place-items: center;
  width: var(--tap);
  height: var(--tap);
  cursor: pointer;
}

.question__right input {
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
}

.question__answers {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-5);
}

.question__answer {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap);
  cursor: pointer;
}

.question__answer input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
}
</style>
