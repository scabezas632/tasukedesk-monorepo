<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TITLE } from '../../utils/articles';
import type { ArticleActions } from '../../utils/articles';
import type { RichTextState } from '../../utils/rich-text';
import UiNotice from '../ui/UiNotice.vue';
import ArticleText from './ArticleText.vue';
import SheetField from './SheetField.vue';

/**
 * ADR-0172 §1: what is written of an article in one language, on the sheet: its title, its summary and its text. There is one for each language that was opened, so going from one to the
 * other loses nothing, not even an image on its way. `content` is read when the field is made: `revision` makes it again.
 */
defineProps<{
  language: ArticleLanguage;
  productId: string;
  title: string;
  summary: string;
  content: JSONContent;
  revision: number;
  errors: { readonly title?: string | undefined; readonly summary?: string | undefined; readonly text?: string | undefined };
  actions: Pick<ArticleActions, 'uploadImage'>;
  videos: boolean;
  videoPending: boolean;
}>();
const emit = defineEmits<{ 'update:title': [value: string]; 'update:summary': [value: string]; change: [state: RichTextState]; video: [file: File]; save: [] }>();
const { t } = useI18n();
const id = useId();
const field = useTemplateRef<{ insertVideo: (video: { readonly videoId: string; readonly title: string }) => boolean }>('field');
defineExpose({ insertVideo: (video: { readonly videoId: string; readonly title: string }): boolean => field.value?.insertVideo(video) === true });
</script>

<template>
  <div
    data-part="article-written"
    :data-language="language"
  >
    <span
      :id="`${id}-text`"
      class="sr-only"
    >{{ t('dojo.article.text') }}</span>
    <ArticleText
      :key="revision"
      ref="field"
      :product-id="productId"
      :labelledby="`${id}-text`"
      :describedby="errors.text ? `${id}-text-error` : undefined"
      :content="content"
      :invalid="errors.text !== undefined"
      :actions="actions"
      :videos="videos"
      :video-pending="videoPending"
      @change="emit('change', $event)"
      @video="emit('video', $event)"
    >
      <template #heading>
        <SheetField
          :model-value="title"
          kind="title"
          :label="t('dojo.article.title')"
          :error="errors.title"
          :maxlength="MAX_ARTICLE_TITLE"
          :placeholder="t('dojo.article.titlePlaceholder')"
          required
          data-part="article-title"
          @update:model-value="emit('update:title', $event)"
          @keydown.enter.prevent="emit('save')"
        />
        <SheetField
          :model-value="summary"
          kind="description"
          :label="t('dojo.article.summary')"
          :error="errors.summary"
          :maxlength="MAX_ARTICLE_SUMMARY"
          :placeholder="t('dojo.article.summaryHint')"
          data-part="article-summary"
          @update:model-value="emit('update:summary', $event)"
          @keydown.enter.prevent
        />
        <hr class="paper__line">
      </template>
      <template #foot>
        <UiNotice
          v-if="errors.text"
          :id="`${id}-text-error`"
          tone="error"
          compact
          data-part="article-text-error"
        >
          {{ errors.text }}
        </UiNotice>
        <slot name="foot" />
      </template>
    </ArticleText>
  </div>
</template>
