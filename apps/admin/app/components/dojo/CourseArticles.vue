<script setup lang="ts" generic="Item extends Walked">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { ArticleLanguage, Topic } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { articleAdded, articleMoved, articleRemoved, sectionAdded, sectionMoved, sectionRemoved, sectionTitleIn, withSectionTitle } from '../../utils/course-sections';
import type { Arrangement, CourseSectionForm } from '../../utils/course-sections';
import { MAX_COURSE_ARTICLES, MAX_COURSE_SECTIONS, MAX_COURSE_TITLE } from '../../utils/courses';
import { MAX_PATH_COURSES } from '../../utils/learning-paths';
import { characterCount } from '../../utils/product-config';
import { topicPath } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CourseInsert from './CourseInsert.vue';
import CourseStep from './CourseStep.vue';
import SheetField from './SheetField.vue';
import type { Walked } from './way-kind';

/**
 * ADR-0170 §5: the articles of a course as steps in the order somebody learns best, with a place between each two, and after the last one, where another of the product can join. An
 * archived one is not offered; one already in the course stays, and whatever the customers do not see says so. Every change is said for a screen reader and leaves the focus where the next one
 * is made. `adding`: it opens ready to choose one.
 *
 * ADR-0177 §2: the course may be divided into sections, each a title in the way with its own places to add. `language` is the one being written and `original` that of the course.
 * `checked`: a save was tried, so a title says what is wrong with it.
 *
 * ADR-0177 §3: the courses of a path (`of`) are walked the same way, `articles` being those that may be in it, with no sections.
 */
const props = withDefaults(defineProps<{
  articles: readonly Item[];
  topics?: readonly Topic[];
  of?: 'course' | 'path';
  productName: string;
  language: ArticleLanguage;
  original: ArticleLanguage;
  checked?: boolean;
  error?: string | undefined;
  readonly?: boolean;
  adding?: boolean;
}>(), { of: 'course', topics: () => [], error: undefined });
const chosen = defineModel<Arrangement>({ required: true });
const emit = defineEmits<{ save: [] }>();
const { t, n } = useI18n();
const id = useId();
/** What differs between the two: the texts that name what is walked, how many fit and where one is read. */
const WALKS = {
  course: { label: 'articles', empty: 'noArticles', unknown: 'unknownArticle', reasons: 'articlesReasons', max: MAX_COURSE_ARTICLES, page: '/dojo/articles', status: 'dojo.articles.status' },
  path: { label: 'courses', empty: 'noCourses', unknown: 'unknownCourse', reasons: 'coursesReasons', max: MAX_PATH_COURSES, page: '/dojo/courses', status: 'dojo.courses.status' },
} as const;
const walk = WALKS[props.of];
const root = useTemplateRef<HTMLElement>('root');

const translating = computed(() => props.language !== props.original);
const languageName = computed(() => t(`dojo.languages.name.${props.original}`));
/** How a section is called where it is named: by its title, or by its place while it has none. */
const nameOf = (section: CourseSectionForm, at: number): string => section.title.trim() || t('dojo.course.section.unnamed', { position: n(at + 1) });

function stepOf(articleId: string) {
  const article = props.articles.find((candidate) => candidate.id === articleId);
  const topicId = article?.topicIds?.[0];
  const topic = topicId === undefined ? undefined : topicPath(props.topics, topicId)?.join(t('common.pathSeparator'));
  return { id: articleId, article, title: article?.title ?? t(`dojo.${props.of}.${walk.unknown}`), topic };
}
type Step = ReturnType<typeof stepOf>;
/** One per section, or a single one with every article while the course has none. `before`: how many articles go before it. */
const groups = computed(() => {
  const { sections, articleIds } = chosen.value;
  let before = 0;
  return (sections.length === 0 ? [undefined] : sections).map((section) => {
    const steps = (section?.articleIds ?? articleIds).map(stepOf);
    const group = { section, steps, before };
    before += steps.length;
    return group;
  });
});

const available = computed(() => props.articles.filter((article) => article.status !== 'ARCHIVED' && !chosen.value.articleIds.includes(article.id)));
const full = computed(() => chosen.value.articleIds.length >= walk.max);
const insertable = computed(() => !props.readonly && !full.value && available.value.length > 0);
/** The place whose search is open: the section and how many of its articles go before it. */
type Place = { readonly group: number; readonly at: number };
const lastPlace = (): Place => ({ group: groups.value.length - 1, at: groups.value.at(-1)?.steps.length ?? 0 });
const openAt = ref<Place | undefined>(props.adding ? lastPlace() : undefined);
const isOpen = (group: number, at: number): boolean => openAt.value?.group === group && openAt.value.at === at;
const toggle = (group: number, at: number): void => void (openAt.value = isOpen(group, at) ? undefined : { group, at });

const said = ref('');
function apply(next: Arrangement): void {
  chosen.value = next;
  openAt.value = undefined;
}
/** The button that was pressed may be gone or have nowhere to go: the focus takes the first of these that can be pressed, or else `fallback`, or the list when there is none. */
async function focusOn(selectors: readonly string[], fallback = '[data-part="course-insert"]'): Promise<void> {
  await nextTick();
  for (const selector of selectors) {
    const found = root.value?.querySelector<HTMLElement>(selector);
    if (found && !found.hasAttribute('disabled')) return found.focus();
  }
  (root.value?.querySelector<HTMLElement>(fallback) ?? root.value)?.focus();
}
const ofArticle = (articleId: string | undefined, part: string): string => `[data-article="${articleId ?? ''}"] [data-part="${part}"]`;
const ofSection = (at: number, part: string): string => `[data-section="${at}"] [data-part="${part}"]`;
/** Where an article is, in words: in its section, or in the course while it has none. */
function placeOf(arrangement: Arrangement, articleId: string) {
  const at = arrangement.sections.findIndex((section) => section.articleIds.includes(articleId));
  const section = arrangement.sections[at];
  const ids = section?.articleIds ?? arrangement.articleIds;
  return { section: section === undefined ? undefined : nameOf(section, at), position: n(ids.indexOf(articleId) + 1), count: n(ids.length) };
}
function move({ id: articleId, title }: Step, offset: -1 | 1): void {
  const next = articleMoved(chosen.value, articleId, offset);
  if (next === undefined) return;
  apply(next);
  const place = placeOf(next, articleId);
  said.value = t(place.section === undefined ? `dojo.${props.of}.moved` : 'dojo.course.section.movedArticle', { ...place, title });
  const ways = [ofArticle(articleId, 'course-up'), ofArticle(articleId, 'course-down')];
  void focusOn(offset === -1 ? ways : ways.reverse());
}
function remove({ id: articleId, title }: Step): void {
  const at = chosen.value.articleIds.indexOf(articleId);
  const next = articleRemoved(chosen.value, articleId);
  apply(next);
  said.value = t(`dojo.${props.of}.removed`, { title });
  void focusOn(next.articleIds.length === 0 ? [] : [ofArticle(next.articleIds[at] ?? next.articleIds[at - 1], 'course-remove')]);
}
function add({ id: articleId, title }: Item): void {
  const { group, at } = openAt.value ?? lastPlace();
  const next = articleAdded(chosen.value, group, at, articleId);
  apply(next);
  const place = placeOf(next, articleId);
  said.value = t(place.section === undefined ? `dojo.${props.of}.added` : 'dojo.course.section.addedArticle', { ...place, title });
  void focusOn([ofArticle(articleId, 'course-article-title')]);
}

const sectionsFull = computed(() => chosen.value.sections.length >= MAX_COURSE_SECTIONS);
function addSection(): void {
  const at = chosen.value.sections.length;
  apply(sectionAdded(chosen.value));
  said.value = t('dojo.course.section.added', { position: n(at + 1) });
  void focusOn([`[data-section="${at}"] textarea`]);
}
function moveSection(section: CourseSectionForm, at: number, offset: -1 | 1): void {
  const next = sectionMoved(chosen.value, at, offset);
  if (next === undefined) return;
  apply(next);
  said.value = t('dojo.course.section.moved', { title: nameOf(section, at + offset), position: n(at + offset + 1), count: n(next.sections.length) });
  const ways = [ofSection(at + offset, 'course-section-up'), ofSection(at + offset, 'course-section-down')];
  void focusOn(offset === -1 ? ways : ways.reverse());
}
function removeSection(section: CourseSectionForm, at: number): void {
  const next = sectionRemoved(chosen.value, at);
  apply(next);
  said.value = t('dojo.course.section.removed', { title: nameOf(section, at) });
  void focusOn(next.sections.length === 0 ? [] : [ofSection(Math.min(at, next.sections.length - 1), 'course-section-remove')], '[data-part="course-section-add"]');
}
function writeTitle(at: number, title: string): void {
  const sections = chosen.value.sections.map((section, i) => (i === at ? withSectionTitle(section, props.original, props.language, title) : section));
  chosen.value = { ...chosen.value, sections };
}
function titleError(section: CourseSectionForm): string | undefined {
  if (!props.checked) return undefined;
  const title = sectionTitleIn(section, props.original, props.language).trim();
  if (title === '' && !translating.value) return t('dojo.article.reasons.REQUIRED');
  return characterCount(title) > MAX_COURSE_TITLE ? t('dojo.article.reasons.TOO_LONG') : undefined;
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
    >{{ t(`dojo.${of}.${walk.label}`) }}</span>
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
    <component
      :is="group.section ? 'section' : 'div'"
      v-for="(group, g) in groups"
      :key="g"
      :data-section="group.section ? g : undefined"
      :data-part="group.section ? 'course-section' : undefined"
    >
      <CourseStep v-if="group.section">
        <div class="steps__section">
          <div class="steps__heading">
            <h2
              v-if="readonly"
              class="steps__name"
              data-part="course-section-title"
              :lang="sectionTitleIn(group.section, original, language) ? language : original"
            >
              {{ sectionTitleIn(group.section, original, language) || group.section.title }}
            </h2>
            <template v-else>
              <!-- Its title is written where it is read; the heading says it to a screen reader. -->
              <h2 class="sr-only">
                {{ nameOf(group.section, g) }}
              </h2>
              <SheetField
                :model-value="sectionTitleIn(group.section, original, language)"
                kind="section"
                :lang="language"
                :label="t('dojo.course.section.title', { position: n(g + 1) })"
                :error="titleError(group.section)"
                :maxlength="MAX_COURSE_TITLE"
                :placeholder="t('dojo.course.section.titlePlaceholder')"
                :required="!translating"
                data-part="course-section-title"
                @update:model-value="writeTitle(g, $event)"
                @keydown.enter.prevent="emit('save')"
              />
            </template>
          </div>
          <span
            class="steps__count"
            data-part="course-section-count"
          >{{ t('dojo.course.preview.articles', { count: n(group.steps.length) }, group.steps.length) }}</span>
          <div
            v-if="!readonly"
            class="steps__actions"
          >
            <UiButton
              variant="icon"
              :disabled="g === 0"
              :aria-label="t('dojo.course.section.moveUp', { title: nameOf(group.section, g) })"
              data-part="course-section-up"
              @click="moveSection(group.section, g, -1)"
            >
              <UiIcon name="arrow-up" />
            </UiButton>
            <UiButton
              variant="icon"
              :disabled="g === groups.length - 1"
              :aria-label="t('dojo.course.section.moveDown', { title: nameOf(group.section, g) })"
              data-part="course-section-down"
              @click="moveSection(group.section, g, 1)"
            >
              <UiIcon name="arrow-down" />
            </UiButton>
            <UiButton
              variant="icon"
              :aria-label="t('dojo.course.section.removeOf', { title: nameOf(group.section, g) })"
              data-part="course-section-remove"
              @click="removeSection(group.section, g)"
            >
              <UiIcon name="x" />
            </UiButton>
          </div>
        </div>
        <p
          v-if="translating && !readonly && group.section.title.trim()"
          class="steps__original"
          data-part="course-section-original"
        >
          {{ t('dojo.course.translation.said', { original: languageName, text: group.section.title }) }}
        </p>
      </CourseStep>
      <ol
        v-if="group.steps.length > 0"
        class="steps__list"
        role="list"
      >
        <CourseStep
          v-for="(step, at) in group.steps"
          :key="step.id"
          as="li"
        >
          <template #mark>
            {{ n(group.before + at + 1) }}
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
                :to="`${walk.page}/${step.id}`"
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
                <span v-if="step.article && step.article.status !== 'PUBLISHED'">{{ t(`dojo.${of}.notSeen`) }}</span>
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
              :label="t(`${walk.status}.${step.article.status}`)"
            />
            <div
              v-if="!readonly"
              class="steps__actions"
            >
              <UiButton
                variant="icon"
                :disabled="g === 0 && at === 0"
                :aria-label="t(`dojo.${of}.moveUp`, { title: step.title })"
                data-part="course-up"
                @click="move(step, -1)"
              >
                <UiIcon name="arrow-up" />
              </UiButton>
              <UiButton
                variant="icon"
                :disabled="g === groups.length - 1 && at === group.steps.length - 1"
                :aria-label="t(`dojo.${of}.moveDown`, { title: step.title })"
                data-part="course-down"
                @click="move(step, 1)"
              >
                <UiIcon name="arrow-down" />
              </UiButton>
              <UiButton
                variant="icon"
                :aria-label="t(`dojo.${of}.removeOf`, { title: step.title })"
                data-part="course-remove"
                @click="remove(step)"
              >
                <UiIcon name="x" />
              </UiButton>
            </div>
          </div>
          <CourseInsert
            v-if="insertable"
            :of="of"
            :open="isOpen(g, at + 1)"
            :label="t(at === group.steps.length - 1 ? `dojo.${of}.insertAnother` : `dojo.${of}.insertHere`)"
            :name="
              at < group.steps.length - 1
                ? t(`dojo.${of}.insertHereAfter`, { title: step.title })
                : group.section && t('dojo.course.section.addAnother', { title: nameOf(group.section, g) })
            "
            :available="available"
            @toggle="toggle(g, at + 1)"
            @add="add"
          />
        </CourseStep>
      </ol>
      <CourseStep
        v-else
        :last="!group.section"
      >
        <p class="cfg-muted">
          {{ t(group.section ? 'dojo.course.section.empty' : `dojo.${of}.${walk.empty}`) }}
        </p>
        <CourseInsert
          v-if="insertable"
          :of="of"
          :open="isOpen(g, 0)"
          :label="t(`dojo.${of}.insertFirst`)"
          :name="group.section && t('dojo.course.section.addFirst', { title: nameOf(group.section, g) })"
          :available="available"
          @toggle="toggle(g, 0)"
          @add="add"
        />
      </CourseStep>
    </component>
    <template v-if="!readonly">
      <CourseStep v-if="full || available.length === 0">
        <p
          v-if="full"
          class="cfg-muted"
          data-part="course-full"
        >
          {{ t(`dojo.${of}.${walk.reasons}.TOO_LONG`, { max: n(walk.max) }) }}
        </p>
        <p
          v-else
          class="cfg-muted"
        >
          {{ t(`dojo.${of}.nothingToAdd`, { product: productName }) }}
        </p>
      </CourseStep>
      <CourseStep v-if="of === 'course'">
        <UiButton
          variant="quiet"
          :blocked="sectionsFull"
          :blocked-reason="sectionsFull ? t('dojo.course.sectionsReasons.TOO_MANY', { max: n(MAX_COURSE_SECTIONS) }) : undefined"
          data-part="course-section-add"
          @click="addSection"
        >
          <UiIcon
            name="plus"
            :size="18"
          />
          {{ t('dojo.course.section.add') }}
        </UiButton>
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

/* What the way says of itself starts where the titles do. */
.steps .cfg-muted {
  padding-inline-start: var(--space-4);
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

/* A section is a heading in the way, not a card. */
.steps__section {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  padding-inline-start: var(--space-4);
}

/* The line of its field is outside the column: the margin keeps the focus ring off the count. */
.steps__heading {
  flex: 1 1 14rem;
  min-width: 0;
  margin-inline-end: var(--space-3);
  overflow-wrap: anywhere;
}

.steps__name {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-md);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.steps__count,
.steps__original {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.steps__original {
  padding-inline-start: var(--space-4);
}
</style>
