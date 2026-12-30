<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleLanguage } from '@tasuke/sdk';
import { lengthText, shortLength } from '../../utils/article-length';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §5: the course as the academy shows it, while it is written: a picture, nothing in it can be pressed. `articles`: only the titles of those the customers read now. `exam`: whether
 * they are asked for one; `certificate`: whether they get one. `language`: that of the title and the description.
 * `of`: a path shows its courses the same way, and its certificate at the end (ADR-0177 §3).
 * `audience`: who the course is for. How long each article takes, and all of them, is said as the academy does (ADR-0178); the exam is not counted.
 * Slot `picture`: the image of the course (ADR-0182 §2), over its words, as its card has it.
 * `sections`: when the course has them, those with something to read, each with its title and the language it comes in (ADR-0177 §2).
 */
interface Seen {
  readonly id: string;
  readonly title: string;
  readonly minutes: number | null;
}
interface SeenSection {
  readonly title: string;
  readonly language: ArticleLanguage;
  readonly articles: readonly Seen[];
}
const props = withDefaults(
  defineProps<{ title: string; description: string; audience?: string | undefined; language?: ArticleLanguage; articles: readonly Seen[]; exam: boolean; certificate: boolean; sections?: readonly SeenSection[] | undefined; of?: 'course' | 'path' }>(),
  { of: 'course', audience: undefined, language: undefined, sections: undefined },
);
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
  const minutes = props.articles.reduce((total, article) => total + (article.minutes ?? 0), 0);
  return [new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(parts), ...(minutes > 0 ? [lengthText(minutes, t, n)] : [])].join(' · ');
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
      />{{ t(`dojo.${of}.preview.title`) }}
    </h2>
    <div class="preview__card">
      <div
        v-if="$slots.picture"
        data-part="preview-picture"
      >
        <slot name="picture" />
      </div>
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
        <p
          v-if="audience?.trim()"
          class="preview__audience"
          :lang="language"
          data-part="preview-audience"
        >
          {{ audience }}
        </p>
        <p
          class="preview__summary"
          data-part="preview-summary"
        >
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
              <span
                v-if="article.minutes !== null"
                class="preview__length"
                data-part="preview-length"
              >{{ shortLength(article.minutes, t, n) }}</span>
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

.preview__audience {
  font-size: var(--text-sm);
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

.preview li > [data-part='preview-title'] {
  min-width: 0;
}

.preview__length {
  flex: none;
  margin-inline-start: auto;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--color-ink-muted);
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
