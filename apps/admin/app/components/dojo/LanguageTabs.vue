<script setup lang="ts">
import { computed } from 'vue';
import { ARTICLE_LANGUAGES } from '@tasuke/sdk';
import type { ArticleLanguage } from '@tasuke/sdk';
import UiIcon from '../ui/UiIcon.vue';
import UiTabs from '../ui/UiTabs.vue';
import LanguageFlag from './LanguageFlag.vue';

/**
 * ADR-0172 §3: the language that is being written, chosen by its flag and its own name, as the customer does. The original one goes first and says it is, unless it has something else to say.
 * `marks`: how far each one is, in a word or two («Sin traducir»), and whether that asks for something (`warns`).
 */
const props = defineProps<{ modelValue: ArticleLanguage; original: ArticleLanguage; marks?: Partial<Record<ArticleLanguage, { readonly text: string; readonly warns?: boolean }>> | undefined; label?: string | undefined }>();
const emit = defineEmits<{ 'update:modelValue': [language: ArticleLanguage] }>();
const { t } = useI18n();

const languages = computed(() => [...ARTICLE_LANGUAGES].sort((a, b) => Number(b.language === props.original) - Number(a.language === props.original)));
const tabs = computed(() =>
  languages.value.map(({ language, name }) => ({ id: language, label: name, language, mark: props.marks?.[language] ?? (language === props.original ? { text: t('dojo.languages.original'), warns: false } : undefined) })),
);
const choose = (id: string): void => emit('update:modelValue', id === 'en' ? 'en' : 'es');
</script>

<template>
  <UiTabs
    :tabs="tabs"
    :model-value="modelValue"
    :label="label ?? t('dojo.languages.label')"
    data-part="language-tabs"
    @update:model-value="choose"
  >
    <template #default="{ index }">
      <span
        v-for="tab in tabs.slice(index, index + 1)"
        :key="tab.id"
        class="language"
      >
        <LanguageFlag :language="tab.language" />
        <span :lang="tab.language">{{ tab.label }}</span>
        <span
          v-if="tab.mark"
          class="language__mark"
          :class="{ 'language__mark--warns': tab.mark.warns }"
          :data-mark="tab.language"
        ><UiIcon
          v-if="tab.mark.warns"
          name="triangle-alert"
          :size="14"
        />{{ tab.mark.text }}</span>
      </span>
    </template>
  </UiTabs>
</template>

<style scoped>
.language {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.language__mark {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--color-ink-muted);
}

.language__mark--warns {
  color: var(--color-ink);
}

.language__mark--warns :deep(svg) {
  flex: none;
  color: var(--color-warning-line);
}

/* On a phone the mark goes under the name, so that both tabs fit whole. */
@media (max-width: 47.99rem) {
  .language {
    display: inline-grid;
    grid-template-columns: auto auto;
    column-gap: var(--space-2);
    row-gap: 0;
    justify-content: start;
    justify-items: start;
  }

  .language__mark {
    grid-column: 2;
  }
}
</style>
