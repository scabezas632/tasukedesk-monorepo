<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §5: the course as the academy shows it, while it is written: a picture, nothing in it can be pressed. `articles`: only the titles of those the customers read now. `exam`: whether
 * they are asked for one; `certificate`: whether they get one. `language`: that of the title and the description.
 * `of`: a path shows its courses the same way, and its certificate at the end (ADR-0177 §3).
 * `sections`: when the course has them, those with something to read, each with its title and the language it comes in (ADR-0177 §2).
 */
const props = withDefaults(defineProps<{ title: string; description: string; language?: ArticleLanguage; articles: readonly { readonly id: string; readonly title: string }[]; exam: boolean; certificate: boolean; sections?: readonly { readonly title: string; readonly language: ArticleLanguage; readonly articles: readonly { readonly id: string; readonly title: string }[] }[] | undefined; of?: 'course' | 'path' }>(), { of: 'course', language: undefined, sections: undefined });
const { t, n, locale } = useI18n();
const headingId = useId();

/** The articles as they are walked, numbered through, under the title of each section; the exam closes the last one. */
const parts = computed(() => {
  const given = props.sections?.length ? props.sections : [{ title: undefined, language: props.language, articles: props.articles }];
  return given.map((part) => ({ ...part, articles: part.articles.map((article) => ({ ...article, position: props.articles.findIndex(({ id }) => id === article.id) + 1 })) }));
});

const summary = computed(() => {
  const parts = [
    t(`dojo.${props.of}.preview.${props.of === 'path' ? 'courses' : 'articles'}`, { count: n(props.articles.length) }, props.articles.length),
    ...(props.exam ? [t('dojo.course.preview.exam')] : []),
    ...(props.certificate ? [t(`dojo.${props.of}.preview.certificate`)] : []),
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
          {{ title.trim() || t(`dojo.${of}.titlePlaceholder`) }}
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
      <template v-if="articles.length > 0 || exam">
        <template
          v-for="(part, p) in parts"
          :key="p"
        >
          <h3
            v-if="part.title !== undefined"
            class="preview__section"
            :lang="part.title ? part.language : undefined"
            data-part="preview-section"
          >
            {{ part.title || t('dojo.course.section.titlePlaceholder') }}
          </h3>
          <ol role="list">
            <li
              v-for="article in part.articles"
              :key="article.id"
            >
              <span
                class="preview__mark"
                aria-hidden="true"
              >{{ n(article.position) }}</span>
              <span data-part="preview-title">{{ article.title }}</span>
            </li>
            <li v-if="exam && p === parts.length - 1">
              <span
                class="preview__mark"
                aria-hidden="true"
              ><UiIcon
                name="edit"
                :size="14"
              /></span>
              <span data-part="preview-title">{{ t('dojo.courses.exam') }}</span>
            </li>
            <!-- A path ends in its certificate (ADR-0177 §3). -->
            <li v-if="of === 'path' && certificate">
              <span
                class="preview__mark"
                aria-hidden="true"
              ><UiIcon
                name="award"
                :size="14"
              /></span>
              <span data-part="preview-title">{{ t('dojo.path.preview.certificateItem') }}</span>
            </li>
          </ol>
        </template>
      </template>
    </div>
    <p class="preview__note">
      {{ t(`dojo.${of}.preview.note`) }}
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

.preview h3 {
  margin: 0;
  padding: var(--space-3) var(--space-4) var(--space-2);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
  background: var(--color-surface);
  border-block-start: 1px solid var(--color-line);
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
