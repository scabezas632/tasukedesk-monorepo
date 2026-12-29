<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { ArticleListItem, Topic } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { MAX_COURSE_ARTICLES } from '../../utils/courses';
import { movedIds } from '../../utils/moved-ids';
import { topicPath } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CourseInsert from './CourseInsert.vue';
import CourseStep from './CourseStep.vue';

/**
 * ADR-0170 §5: the articles of a course as steps in the order somebody learns best, with a place between each two, and after the last one, where another of the product can join. An
 * archived one is not offered; one already in the course stays, and whatever the customers do not see says so. Every change is said for a screen reader and leaves the focus where the next one
 * is made. `adding`: it opens ready to choose one.
 */
const props = defineProps<{ articles: readonly ArticleListItem[]; topics: readonly Topic[]; productName: string; error?: string | undefined; readonly?: boolean; adding?: boolean }>();
const chosen = defineModel<string[]>({ required: true });
const { t, n } = useI18n();
const id = useId();
const root = useTemplateRef<HTMLElement>('root');

const steps = computed(() =>
  chosen.value.map((articleId) => {
    const article = props.articles.find((candidate) => candidate.id === articleId);
    const topicId = article?.topicIds[0];
    const topic = topicId === undefined ? undefined : topicPath(props.topics, topicId)?.join(t('common.pathSeparator'));
    return { id: articleId, article, title: article?.title ?? t('dojo.course.unknownArticle'), topic };
  }),
);
type Step = (typeof steps.value)[number];

const available = computed(() => props.articles.filter((article) => article.status !== 'ARCHIVED' && !chosen.value.includes(article.id)));
const full = computed(() => chosen.value.length >= MAX_COURSE_ARTICLES);
const insertable = computed(() => !props.readonly && !full.value && available.value.length > 0);
/** The place whose search is open, counted in articles before it. */
const openAt = ref<number | undefined>(props.adding ? chosen.value.length : undefined);
const toggle = (at: number): void => void (openAt.value = openAt.value === at ? undefined : at);

const said = ref('');
/** The button that was pressed may be gone or have nowhere to go: the focus takes the first of these that can be pressed, or else a place to add one, or the list when there is none. */
async function focusOn(...buttons: ReadonlyArray<readonly [articleId: string | undefined, part: string]>): Promise<void> {
  await nextTick();
  for (const [articleId, part] of buttons) {
    const button = root.value?.querySelector<HTMLElement>(`[data-article="${articleId ?? ''}"] [data-part="${part}"]`);
    if (button && !button.hasAttribute('disabled')) return button.focus();
  }
  (root.value?.querySelector<HTMLElement>('[data-part="course-insert"]') ?? root.value)?.focus();
}
function move({ id: articleId, title }: Step, offset: -1 | 1): void {
  const next = movedIds(chosen.value, articleId, offset);
  if (next === undefined) return;
  chosen.value = next;
  openAt.value = undefined;
  said.value = t('dojo.course.moved', { title, position: n(next.indexOf(articleId) + 1), count: n(next.length) });
  const ways = [[articleId, 'course-up'], [articleId, 'course-down']] as const;
  void focusOn(...(offset === -1 ? ways : [ways[1], ways[0]]));
}
function remove({ id: articleId, title }: Step): void {
  const at = chosen.value.indexOf(articleId);
  const next = chosen.value.filter((other) => other !== articleId);
  chosen.value = next;
  openAt.value = undefined;
  said.value = t('dojo.course.removed', { title });
  if (next.length === 0) return void focusOn();
  void focusOn([next[at] ?? next[at - 1], 'course-remove']);
}
function add({ id: articleId, title }: ArticleListItem): void {
  const at = openAt.value ?? chosen.value.length;
  const next = [...chosen.value.slice(0, at), articleId, ...chosen.value.slice(at)];
  chosen.value = next;
  openAt.value = undefined;
  said.value = t('dojo.course.added', { title, position: n(at + 1), count: n(next.length) });
  void focusOn([articleId, 'course-article-title']);
}
</script>

<template>
  <div
    ref="root"
    class="steps"
    role="group"
    tabindex="-1"
    :aria-labelledby="`${id}-label`"
    :aria-describedby="error ? `${id}-error` : undefined"
    :data-invalid="error ? 'true' : undefined"
    data-part="course-articles"
  >
    <span
      :id="`${id}-label`"
      class="sr-only"
    >{{ t('dojo.course.articles') }}</span>
    <UiNotice
      v-if="error"
      :id="`${id}-error`"
      class="steps__error"
      tone="error"
      compact
      data-part="course-articles-error"
    >
      {{ error }}
    </UiNotice>
    <p
      class="sr-only"
      role="status"
      data-part="course-moved"
    >
      {{ said }}
    </p>
    <ol
      v-if="steps.length > 0"
      class="steps__list"
      role="list"
    >
      <CourseStep
        v-for="(step, at) in steps"
        :key="step.id"
        as="li"
      >
        <template #mark>
          {{ n(at + 1) }}
        </template>
        <div
          class="course-step__card"
          :data-article="step.id"
          data-part="course-article"
        >
          <div class="steps__what">
            <NuxtLink
              v-if="step.article"
              class="steps__title steps__link"
              data-part="course-article-title"
              :to="`/dojo/articles/${step.id}`"
            >
              {{ step.title }}
            </NuxtLink>
            <span
              v-else
              class="steps__title"
              data-part="course-article-title"
            >{{ step.title }}</span>
            <span
              v-if="step.topic || (step.article && step.article.status !== 'PUBLISHED')"
              class="steps__about"
            >
              <span v-if="step.topic">{{ step.topic }}</span>
              <span v-if="step.article && step.article.status !== 'PUBLISHED'">{{ t('dojo.course.notSeen') }}</span>
            </span>
          </div>
          <span
            v-if="step.article?.status === 'PUBLISHED' && step.article.hasDraft"
            class="steps__pending"
          >
            <UiIcon
              name="edit"
              :size="14"
            />{{ t('dojo.articles.pending') }}
          </span>
          <UiStateTag
            v-else-if="step.article"
            :state="ARTICLE_STATE_MARK[step.article.status]"
            :label="t(`dojo.articles.status.${step.article.status}`)"
          />
          <div
            v-if="!readonly"
            class="steps__actions"
          >
            <UiButton
              variant="icon"
              :disabled="at === 0"
              :aria-label="t('dojo.course.moveUp', { title: step.title })"
              data-part="course-up"
              @click="move(step, -1)"
            >
              <UiIcon name="arrow-up" />
            </UiButton>
            <UiButton
              variant="icon"
              :disabled="at === steps.length - 1"
              :aria-label="t('dojo.course.moveDown', { title: step.title })"
              data-part="course-down"
              @click="move(step, 1)"
            >
              <UiIcon name="arrow-down" />
            </UiButton>
            <UiButton
              variant="icon"
              :aria-label="t('dojo.course.removeOf', { title: step.title })"
              data-part="course-remove"
              @click="remove(step)"
            >
              <UiIcon name="x" />
            </UiButton>
          </div>
        </div>
        <CourseInsert
          v-if="insertable"
          :open="openAt === at + 1"
          :label="t(at === steps.length - 1 ? 'dojo.course.insertAnother' : 'dojo.course.insertHere')"
          :name="at === steps.length - 1 ? undefined : t('dojo.course.insertHereAfter', { title: step.title })"
          :available="available"
          @toggle="toggle(at + 1)"
          @add="add"
        />
      </CourseStep>
    </ol>
    <CourseStep
      v-else
      last
    >
      <p class="cfg-muted">
        {{ t('dojo.course.noArticles') }}
      </p>
      <CourseInsert
        v-if="insertable"
        :open="openAt === 0"
        :label="t('dojo.course.insertFirst')"
        :available="available"
        @toggle="toggle(0)"
        @add="add"
      />
    </CourseStep>
    <template v-if="!readonly">
      <CourseStep v-if="full || available.length === 0">
        <p
          v-if="full"
          class="cfg-muted"
          data-part="course-full"
        >
          {{ t('dojo.course.articlesReasons.TOO_LONG', { max: n(MAX_COURSE_ARTICLES) }) }}
        </p>
        <p
          v-else
          class="cfg-muted"
        >
          {{ t('dojo.course.nothingToAdd', { product: productName }) }}
        </p>
      </CourseStep>
    </template>
  </div>
</template>

<style scoped>
.steps {
  min-width: 0;
}

.steps p {
  margin: 0;
}

.steps__error {
  margin-block-end: var(--space-3);
}

.steps__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.steps__what {
  display: grid;
  flex: 1 1 12rem;
  justify-items: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.steps__title {
  font-weight: 700;
  line-height: var(--leading-tight);
}

.steps__link {
  display: inline-flex;
  align-items: center;
  min-height: 1.75rem;
  text-decoration: none;
}

.steps__link:hover {
  text-decoration: underline;
}

.steps__about {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.steps__pending {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  min-height: 1.5rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.steps__actions {
  display: flex;
  margin-inline-start: auto;
}
</style>
