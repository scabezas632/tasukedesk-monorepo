<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import { wordsIn } from '../../utils/exams';
import type { QuestionForm } from '../../utils/exams';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §6: the open question as the customer gets it, while it is written: a picture, nothing in it can be pressed, and nothing says which answer is right. `language`: the one it is shown in,
 * whatever the panel is in; `translated`: whether that is another one than its own (ADR-0172 §6).
 */
const props = defineProps<{ question: QuestionForm; number: number; count: number; language: ArticleLanguage; translated?: boolean }>();
/** What the academy itself says in an exam. */
const FIXED = { es: ['Verdadero', 'Falso'], en: ['True', 'False'] } as const;
const { t, n } = useI18n();
const headingId = useId();

const words = computed(() => (props.translated === true ? wordsIn(props.question, props.language) : props.question));
const options = computed(() =>
  props.question.kind === 'TRUE_FALSE'
    ? FIXED[props.language]
    : words.value.options.map(({ text }, at) => text.trim() || t('dojo.exam.option', { number: n(at + 1) })),
);
</script>

<template>
  <section
    class="preview"
    :aria-labelledby="headingId"
    data-part="exam-preview"
  >
    <h2 :id="headingId">
      <UiIcon
        name="eye"
        :size="18"
      />{{ t('dojo.exam.preview.title') }}
    </h2>
    <div
      class="preview__card"
      :lang="language"
    >
      <p class="preview__position">
        {{ t('dojo.exam.position', { number: n(number), count: n(count) }) }}
      </p>
      <p class="preview__text">
        {{ words.text.trim() || t('dojo.exam.preview.unwritten') }}
      </p>
      <ul role="list">
        <li
          v-for="(option, at) in options"
          :key="at"
        >
          <span
            class="preview__mark"
            :class="{ 'preview__mark--square': question.kind === 'SEVERAL' }"
            aria-hidden="true"
          />
          <span data-part="exam-preview-option">{{ option }}</span>
        </li>
      </ul>
    </div>
    <p class="preview__note">
      {{ t('dojo.exam.preview.note') }}
    </p>
  </section>
</template>

<style scoped>
.preview,
.preview__card,
.preview ul {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.preview h2,
.preview p {
  margin: 0;
  overflow-wrap: anywhere;
}

.preview h2 {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  font-size: var(--text-md);
}

.preview__card {
  padding: var(--space-4);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

.preview__position,
.preview__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.preview__text {
  font-weight: 700;
  line-height: var(--leading-tight);
}

.preview ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.preview li {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  overflow-wrap: anywhere;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.preview__mark {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  border: 1.5px solid var(--color-line-strong);
  border-radius: 50%;
}

.preview__mark--square {
  border-radius: var(--radius-sm);
}
</style>
