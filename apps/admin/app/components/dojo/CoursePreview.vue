<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §5: the course as the academy shows it, while it is written: a picture, nothing in it can be pressed. `articles`: only the titles of those the customers read now. `exam`: whether
 * they are asked for one; `certificate`: whether they get one. `language`: that of the title and the description.
 */
const props = defineProps<{ title: string; description: string; language?: ArticleLanguage; articles: readonly { readonly id: string; readonly title: string }[]; exam: boolean; certificate: boolean }>();
const { t, n, locale } = useI18n();
const headingId = useId();

const summary = computed(() => {
  const parts = [
    t('dojo.course.preview.articles', { count: n(props.articles.length) }, props.articles.length),
    ...(props.exam ? [t('dojo.course.preview.exam')] : []),
    ...(props.certificate ? [t('dojo.course.preview.certificate')] : []),
  ];
  return new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(parts);
});
</script>

<template>
  <section
    class="preview"
    :aria-labelledby="headingId"
    data-part="course-preview"
  >
    <h2 :id="headingId">
      <UiIcon
        name="eye"
        :size="18"
      />{{ t('dojo.course.preview.title') }}
    </h2>
    <div class="preview__card">
      <div class="preview__head">
        <p
          class="preview__title"
          :lang="title.trim() ? language : undefined"
        >
          {{ title.trim() || t('dojo.course.titlePlaceholder') }}
        </p>
        <p
          v-if="description.trim()"
          class="preview__description"
          :lang="language"
        >
          {{ description }}
        </p>
        <p class="preview__summary">
          {{ summary }}
        </p>
      </div>
      <ol
        v-if="articles.length > 0 || exam"
        role="list"
      >
        <li
          v-for="(article, at) in articles"
          :key="article.id"
        >
          <span
            class="preview__mark"
            aria-hidden="true"
          >{{ n(at + 1) }}</span>
          <span data-part="preview-title">{{ article.title }}</span>
        </li>
        <li v-if="exam">
          <span
            class="preview__mark"
            aria-hidden="true"
          ><UiIcon
            name="edit"
            :size="14"
          /></span>
          <span data-part="preview-title">{{ t('dojo.courses.exam') }}</span>
        </li>
      </ol>
    </div>
    <p class="preview__note">
      {{ t('dojo.course.preview.note') }}
    </p>
  </section>
</template>

<style scoped>
.preview {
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
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

.preview__head {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
}

.preview__title {
  font-size: var(--text-lg);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.preview__description,
.preview__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.preview__summary {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.preview ol {
  margin: 0;
  padding: 0;
  list-style: none;
}

.preview li {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-action-text);
  overflow-wrap: anywhere;
  border-block-start: 1px solid var(--color-line);
}

.preview li > span:last-child {
  min-width: 0;
}

.preview__mark {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 1.625rem;
  height: 1.625rem;
  font-size: var(--text-xs);
  color: var(--color-ink);
  border: 1.5px solid var(--color-line-strong);
  border-radius: 50%;
}
</style>
