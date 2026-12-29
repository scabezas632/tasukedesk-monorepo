<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, CourseListItem } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { listedSteps } from '../../utils/courses';
import UiIcon from '../ui/UiIcon.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import type { IconName } from '../ui/icons';

/** One course of the list: its title, its state and who completed it, and under them its steps joined by a line: the articles, its exam and its certificate. */
const props = defineProps<{ course: CourseListItem; articles: readonly ArticleListItem[] }>();
const { t, n, locale } = useI18n();

/** `mark`: what its circle holds. `lines`: what is read of it, the second one said quieter. */
interface Step {
  readonly key: string;
  readonly mark: { readonly number: string } | { readonly icon: IconName };
  readonly title: string;
  readonly note?: string;
  readonly unpublished?: boolean;
  readonly ending?: boolean;
}

const finishers = computed(() => {
  const { articleIds, finishers: count, status } = props.course;
  if (articleIds.length === 0) return t('dojo.courses.noArticles');
  if (count > 0) return t('dojo.courses.finishers', { count: n(count) }, count);
  return status === 'DRAFT' ? undefined : t('dojo.courses.nobody');
});

/** Said only of a course that is told of in more than one (ADR-0172 §5). */
const languages = computed(() => {
  const names = props.course.languages.map((language) => t(`dojo.languages.name.${language}`));
  return names.length < 2 ? undefined : t('dojo.languages.in', { languages: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names) });
});

const steps = computed<Step[]>(() => {
  const { articleIds, exam, certificate } = props.course;
  const ending: Step[] = [
    ...(exam === null ? [] : [{ key: 'exam', mark: { icon: 'edit' } as const, title: t('dojo.courses.exam'), note: t('dojo.courses.questions', { count: n(exam.questionCount) }, exam.questionCount), ending: true }]),
    ...(certificate ? [{ key: 'certificate', mark: { icon: 'award' } as const, title: t('dojo.courses.certificate'), note: t('dojo.courses.certificateName'), ending: true }] : []),
  ];
  const { shown, more } = listedSteps(articleIds, ending.length);
  const walked: Step[] = shown.map((articleId, at) => {
    const article = props.articles.find((candidate) => candidate.id === articleId);
    return { key: articleId, mark: { number: n(at + 1) }, title: article?.title ?? t('dojo.course.unknownArticle'), unpublished: article?.status !== 'PUBLISHED' };
  });
  const rest: Step[] = more === 0 ? [] : [{ key: 'more', mark: { icon: 'more' }, title: t('dojo.courses.more', { count: n(more) }, more) }];
  return [...walked, ...rest, ...ending];
});
</script>

<template>
  <article
    class="cfg-card course-card"
    data-part="course"
  >
    <div class="course-card__head">
      <h2>
        <NuxtLink
          class="course-card__title"
          data-part="course-title"
          :to="`/dojo/courses/${course.id}`"
        >
          {{ course.title }}
        </NuxtLink>
      </h2>
      <UiStateTag
        :state="ARTICLE_STATE_MARK[course.status]"
        :label="t(`dojo.courses.status.${course.status}`)"
      />
      <span
        v-if="languages"
        class="course-card__languages"
        data-part="course-languages"
      >{{ languages }}</span>
      <span
        v-if="finishers"
        class="course-card__finishers"
        data-part="course-finishers"
      >{{ finishers }}</span>
    </div>
    <div
      v-if="course.articleIds.length === 0"
      class="course-card__start"
    >
      <p>{{ t('dojo.courses.start') }}</p>
      <NuxtLink
        v-if="course.status !== 'ARCHIVED'"
        class="course-card__add"
        data-part="course-add-article"
        :to="`/dojo/courses/${course.id}?add=1`"
      >
        <UiIcon
          name="plus"
          :size="18"
        />
        {{ t('dojo.courses.addArticle') }}
      </NuxtLink>
    </div>
    <div
      v-else
      class="course-card__way"
    >
      <ol
        class="course-card__steps"
        role="list"
      >
        <li
          v-for="step in steps"
          :key="step.key"
          class="course-card__step"
          data-part="course-step"
        >
          <span
            class="course-card__mark"
            aria-hidden="true"
          >
            <template v-if="'number' in step.mark">{{ step.mark.number }}</template>
            <UiIcon
              v-else
              :name="step.mark.icon"
              :size="16"
            />
          </span>
          <span
            class="course-card__text"
            data-part="step-text"
          >
            <span :class="{ 'course-card__ending': step.ending }">{{ step.title }}</span>
            <span
              v-if="step.note"
              class="course-card__note"
            >{{ step.note }}</span>
            <span
              v-if="step.unpublished"
              class="course-card__unpublished"
            >
              <UiIcon
                name="triangle-alert"
                :size="14"
              />{{ t('dojo.courses.unpublished') }}
            </span>
          </span>
        </li>
      </ol>
    </div>
  </article>
</template>

<style scoped>
.course-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.course-card__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
}

.course-card h2,
.course-card p {
  margin: 0;
}

.course-card h2 {
  min-width: 0;
  font-size: var(--text-md);
}

.course-card__title {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  overflow-wrap: anywhere;
  text-decoration: none;
}

.course-card__title:hover {
  text-decoration: underline;
}

.course-card__languages {
  color: var(--color-ink-muted);
}

.course-card__finishers {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.course-card__way {
  container: course-way / inline-size;
}

/* Six equal columns, so the steps of every card stand under each other. */
.course-card__steps {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  list-style: none;
}

.course-card__step {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-start;
  min-width: 0;
}

/* The line from one circle to the next. */
.course-card__step:not(:last-child)::before {
  content: '';
  position: absolute;
  inset-block-start: 0.8125rem;
  inset-inline: 1.75rem 0;
  border-block-start: 2px solid var(--color-line);
}

.course-card__mark {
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

.course-card__text {
  display: grid;
  justify-items: start;
  min-width: 0;
  padding-inline-end: var(--space-4);
  font-size: var(--text-sm);
  line-height: var(--leading-tight);
  overflow-wrap: anywhere;
}

.course-card__ending {
  font-weight: 700;
}

.course-card__note {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.course-card__unpublished {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.course-card__start {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-1) var(--space-4);
  color: var(--color-ink-muted);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.course-card__add {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
}

/* On a phone it is on a line of its own more often than not: it starts where the others do. */
@media (max-width: 47.99rem) {
  .course-card__finishers {
    margin-inline-start: 0;
  }
}

/* Where six do not fit, the steps go down the card with the line at their left. */
@container course-way (max-width: 40rem) {
  .course-card__steps {
    grid-template-columns: minmax(0, 1fr);
  }

  .course-card__step {
    flex-direction: row;
    gap: var(--space-3);
    padding-block-end: var(--space-3);
  }

  .course-card__step:last-child {
    padding-block-end: 0;
  }

  .course-card__step:not(:last-child)::before {
    inset-block: 1.75rem 0;
    inset-inline: 0.8125rem auto;
    border-block-start: 0;
    border-inline-start: 2px solid var(--color-line);
  }

  .course-card__text {
    padding-block-start: 0.25rem;
    padding-inline-end: 0;
  }
}
</style>
