<script setup lang="ts">
import type { VideoInText } from '../../utils/article-extensions';
import { MAX_ARTICLE_VIDEO_TITLE } from '../../utils/article-videos';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import ArticleVideo from './ArticleVideo.vue';

/** ADR-0170 §1: a video in the text that is being written: it plays as the customers will see it, its title is changed right there, and it is taken out with a button. */
defineProps<{ productId: string; video: VideoInText }>();
const { t } = useI18n();
</script>

<template>
  <div
    class="block"
    role="group"
    :aria-label="video.title || t('dojo.article.video.tool')"
    data-part="article-video-block"
  >
    <ArticleVideo
      :product-id="productId"
      :video-id="video.videoId"
      :title="video.title"
      untitled
    />
    <div class="block__foot">
      <UiInput
        class="block__title"
        :label="t('dojo.article.video.title')"
        :model-value="video.title"
        :maxlength="MAX_ARTICLE_VIDEO_TITLE"
        :error="video.title.trim() === '' ? t('dojo.article.video.titleRequired') : undefined"
        data-part="article-video-title"
        @update:model-value="video.retitle"
      />
      <UiButton
        variant="quiet"
        data-part="article-video-remove"
        @click="video.remove"
      >
        {{ t('dojo.article.video.remove') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.block {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.block__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: end;
}

.block__title {
  flex: 1 1 14rem;
  min-width: 0;
}
</style>
