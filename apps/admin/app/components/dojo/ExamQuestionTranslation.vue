<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import { characterCount } from '../../utils/product-config';
import { MAX_OPTION_TEXT, MAX_QUESTION_TEXT, withConfirmed, withOptionWords, withWords, wordsIn } from '../../utils/exams';
import type { QuestionForm, TranslationState } from '../../utils/exams';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0172 §6: what the open question says in another language: its words and those of its options, each under what it says in the original one. How it is answered, what is right and where it is
 * reviewed are of the question, whatever the language. `state`: how far it is; one left behind by a change is corrected, or said to still hold.
 */
const props = defineProps<{ number: number; count: number; language: ArticleLanguage; original: ArticleLanguage; state: TranslationState; faulty: boolean }>();
const question = defineModel<QuestionForm>({ required: true });
const { t, n } = useI18n();
const id = useId();

const words = computed(() => wordsIn(question.value, props.language));
const names = computed(() => ({ language: t(`dojo.languages.name.${props.language}`), original: t(`dojo.languages.name.${props.original}`) }));
const attrs = computed(() => ({ lang: props.language }));
const originalOf = (text: string): string => (text.trim() === '' ? t('dojo.exam.translation.unsaid', names.value) : t('dojo.exam.translation.said', { ...names.value, text }));
const options = computed(() => question.value.options.flatMap((option, at) => (words.value.options[at] === undefined ? [] : [{ ...option, said: words.value.options[at].text }])));
const tooLong = (text: string, max: number): string | undefined => (props.faulty && characterCount(text.trim()) > max ? t('dojo.article.reasons.TOO_LONG') : undefined);
const confirmed = computed(() => question.value.translations.some(({ language, confirmed: said }) => language === props.language && said === true));
</script>

<template>
  <section
    class="translation"
    :aria-labelledby="`${id}-heading`"
    data-part="exam-question-translation"
  >
    <h1
      :id="`${id}-heading`"
      tabindex="-1"
      data-part="exam-heading"
    >
      {{ t('dojo.exam.position', { number: n(number), count: n(count) }) }}
    </h1>
    <UiNotice
      v-if="state === 'outdated'"
      tone="warning"
      :title="t('dojo.exam.translation.outdated.title')"
      data-part="exam-translation-outdated"
    >
      {{ t('dojo.exam.translation.outdated.text', names) }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="exam-translation-confirm"
          @click="question = withConfirmed(question, language)"
        >
          {{ t('dojo.languages.confirm') }}
        </UiButton>
      </template>
    </UiNotice>
    <UiNotice
      v-else-if="confirmed"
      tone="fact"
      data-part="exam-translation-confirmed"
    >
      {{ t('dojo.exam.translation.confirmed') }}
    </UiNotice>
    <!-- One line for the API: a line break typed or pasted is a space. -->
    <UiInput
      :model-value="words.text"
      :label="t('dojo.exam.text')"
      :hint="originalOf(question.text)"
      :error="tooLong(words.text, MAX_QUESTION_TEXT)"
      :maxlength="MAX_QUESTION_TEXT"
      :rows="1"
      :control-attrs="attrs"
      multiline
      class="translation__text"
      data-part="exam-translation-text"
      @update:model-value="question = withWords(question, language, $event.replace(/[\r\n]+/g, ' '))"
    />
    <p
      v-if="question.kind === 'TRUE_FALSE'"
      class="translation__muted"
    >
      {{ t('dojo.exam.translation.fixed') }}
    </p>
    <fieldset
      v-else
      class="translation__options"
    >
      <legend>{{ t('dojo.exam.options') }}</legend>
      <UiInput
        v-for="(option, at) in options"
        :key="option.id"
        :model-value="option.said"
        :label="option.right ? `${t('dojo.exam.option', { number: n(at + 1) })} · ${t('dojo.exam.translation.right')}` : t('dojo.exam.option', { number: n(at + 1) })"
        :hint="originalOf(option.text)"
        :error="tooLong(option.said, MAX_OPTION_TEXT)"
        :maxlength="MAX_OPTION_TEXT"
        :control-attrs="attrs"
        data-part="exam-translation-option"
        @update:model-value="question = withOptionWords(question, language, option.id, $event)"
        @keydown.enter.prevent
      />
    </fieldset>
  </section>
</template>

<style scoped>
.translation,
.translation__options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.translation h1,
.translation p {
  margin: 0;
}

.translation h1 {
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

/* As tall as what is asked. */
.translation__text :deep(.field__control) {
  field-sizing: content;
  resize: none;
}

.translation__options {
  margin: 0;
  padding: 0;
  border: 0;
}

.translation__options legend {
  padding: 0;
  margin-block-end: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}

.translation__muted {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
