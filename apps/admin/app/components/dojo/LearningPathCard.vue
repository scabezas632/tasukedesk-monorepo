<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, LearningPathListItem } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { listedSteps } from '../../utils/learning-paths';
import UiIcon from '../ui/UiIcon.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import type { IconName } from '../ui/icons';

/** One path of the list: its title, its state and who completed it, and under them its steps joined by a line: the articles, its exam and its certificate. */
const props = defineProps<{ path: LearningPathListItem; articles: readonly ArticleListItem[] }>();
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
  const { articleIds, finishers: count, status } = props.path;
  if (articleIds.length === 0) return t('dojo.paths.noArticles');
  if (count > 0) return t('dojo.paths.finishers', { count: n(count) }, count);
  return status === 'DRAFT' ? undefined : t('dojo.paths.nobody');
});

/** Said only of a path that is told of in more than one (ADR-0172 §5). */
const languages = computed(() => {
  const names = props.path.languages.map((language) => t(`dojo.languages.name.${language}`));
  return names.length < 2 ? undefined : t('dojo.languages.in', { languages: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names) });
});

const steps = computed<Step[]>(() => {
  const { articleIds, exam, certificate } = props.path;
  const ending: Step[] = [
    ...(exam === null ? [] : [{ key: 'exam', mark: { icon: 'edit' } as const, title: t('dojo.paths.exam'), note: t('dojo.paths.questions', { count: n(exam.questionCount) }, exam.questionCount), ending: true }]),
    ...(certificate ? [{ key: 'certificate', mark: { icon: 'award' } as const, title: t('dojo.paths.certificate'), note: t('dojo.paths.certificateName'), ending: true }] : []),
  ];
  const { shown, more } = listedSteps(articleIds, ending.length);
  const walked: Step[] = shown.map((articleId, at) => {
    const article = props.articles.find((candidate) => candidate.id === articleId);
    return { key: articleId, mark: { number: n(at + 1) }, title: article?.title ?? t('dojo.path.unknownArticle'), unpublished: article?.status !== 'PUBLISHED' };
  });
  const rest: Step[] = more === 0 ? [] : [{ key: 'more', mark: { icon: 'more' }, title: t('dojo.paths.more', { count: n(more) }, more) }];
  return [...walked, ...rest, ...ending];
});
</script>

<template>
  <article
    class="cfg-card path-card"
    data-part="path"
  >
    <div class="path-card__head">
      <h2>
        <NuxtLink
          class="path-card__title"
          data-part="path-title"
          :to="`/dojo/paths/${path.id}`"
        >
          {{ path.title }}
        </NuxtLink>
      </h2>
      <UiStateTag
        :state="ARTICLE_STATE_MARK[path.status]"
        :label="t(`dojo.paths.status.${path.status}`)"
      />
      <span
        v-if="languages"
        class="path-card__languages"
        data-part="path-languages"
      >{{ languages }}</span>
      <span
        v-if="finishers"
        class="path-card__finishers"
        data-part="path-finishers"
      >{{ finishers }}</span>
    </div>
    <div
      v-if="path.articleIds.length === 0"
      class="path-card__start"
    >
      <p>{{ t('dojo.paths.start') }}</p>
      <NuxtLink
        v-if="path.status !== 'ARCHIVED'"
        class="path-card__add"
        data-part="path-add-article"
        :to="`/dojo/paths/${path.id}?add=1`"
      >
        <UiIcon
          name="plus"
          :size="18"
        />
        {{ t('dojo.paths.addArticle') }}
      </NuxtLink>
    </div>
    <div
      v-else
      class="path-card__way"
    >
      <ol
        class="path-card__steps"
        role="list"
      >
        <li
          v-for="step in steps"
          :key="step.key"
          class="path-card__step"
          data-part="path-step"
        >
          <span
            class="path-card__mark"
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
            class="path-card__text"
            data-part="step-text"
          >
            <span :class="{ 'path-card__ending': step.ending }">{{ step.title }}</span>
            <span
              v-if="step.note"
              class="path-card__note"
            >{{ step.note }}</span>
            <span
              v-if="step.unpublished"
              class="path-card__unpublished"
            >
              <UiIcon
                name="triangle-alert"
                :size="14"
              />{{ t('dojo.paths.unpublished') }}
            </span>
          </span>
        </li>
      </ol>
    </div>
  </article>
</template>

<style scoped>
.path-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.path-card__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
}

.path-card h2,
.path-card p {
  margin: 0;
}

.path-card h2 {
  min-width: 0;
  font-size: var(--text-md);
}

.path-card__title {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  overflow-wrap: anywhere;
  text-decoration: none;
}

.path-card__title:hover {
  text-decoration: underline;
}

.path-card__languages {
  color: var(--color-ink-muted);
}

.path-card__finishers {
  margin-inline-start: auto;
  color: var(--color-ink-muted);
}

.path-card__way {
  container: path-way / inline-size;
}

/* Six equal columns, so the steps of every card stand under each other. */
.path-card__steps {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  list-style: none;
}

.path-card__step {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-start;
  min-width: 0;
}

/* The line from one circle to the next. */
.path-card__step:not(:last-child)::before {
  content: '';
  position: absolute;
  inset-block-start: 0.8125rem;
  inset-inline: 1.75rem 0;
  border-block-start: 2px solid var(--color-line);
}

.path-card__mark {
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

.path-card__text {
  display: grid;
  justify-items: start;
  min-width: 0;
  padding-inline-end: var(--space-4);
  font-size: var(--text-sm);
  line-height: var(--leading-tight);
  overflow-wrap: anywhere;
}

.path-card__ending {
  font-weight: 700;
}

.path-card__note {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.path-card__unpublished {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.path-card__start {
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

.path-card__add {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
}

/* On a phone it is on a line of its own more often than not: it starts where the others do. */
@media (max-width: 47.99rem) {
  .path-card__finishers {
    margin-inline-start: 0;
  }
}

/* Where six do not fit, the steps go down the card with the line at their left. */
@container path-way (max-width: 40rem) {
  .path-card__steps {
    grid-template-columns: minmax(0, 1fr);
  }

  .path-card__step {
    flex-direction: row;
    gap: var(--space-3);
    padding-block-end: var(--space-3);
  }

  .path-card__step:last-child {
    padding-block-end: 0;
  }

  .path-card__step:not(:last-child)::before {
    inset-block: 1.75rem 0;
    inset-inline: 0.8125rem auto;
    border-block-start: 0;
    border-inline-start: 2px solid var(--color-line);
  }

  .path-card__text {
    padding-block-start: 0.25rem;
    padding-inline-end: 0;
  }
}
</style>
