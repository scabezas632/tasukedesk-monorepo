<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ArticleLanguage, ArticleListItem, CompleterList as Completers, Course, Topic } from '@tasuke/sdk';
import { useDojoExam } from '../../composables/useDojoExam';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { sectionTitleIn } from '../../utils/course-sections';
import { formatDateTime } from '../../utils/format';
import { emptyCourseForm, inItsLanguage, MAX_COURSE_ARTICLES, MAX_COURSE_DESCRIPTION, MAX_COURSE_SECTIONS, MAX_COURSE_TITLE, courseForm, courseFormErrors, courseTranslationState, courseWordsIn, sameCourseForm, withCourseWords } from '../../utils/courses';
import type { CourseWords, CourseActions, CourseChange, CourseForm, CourseFormErrors, CourseFormField, CourseRefusal } from '../../utils/courses';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { characterCount } from '../../utils/product-config';
import { pushToast } from '../../utils/toasts';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CompleterList from './CompleterList.vue';
import EditorFrame from './EditorFrame.vue';
import LanguageTabs from './LanguageTabs.vue';
import CourseArticles from './CourseArticles.vue';
import CoursePreview from './CoursePreview.vue';
import CourseCertificateStep from './CourseCertificateStep.vue';
import CourseExamStep from './CourseExamStep.vue';
import SheetField from './SheetField.vue';

/**
 * ADR-0170 §5, §9: a course, for whoever publishes in its product. A draft needs only a title; once it is published, what is saved is what the customers see, at once, so it stays whole.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when the course moved on, what was changed here stays and the agent chooses between it and what is
 * saved. The editor holds the course from the moment it opens (`course` is read once) and tells its page what it became (`changed`), and when it names an article the page does not have
 * (`outdated`).
 *
 * Its title and its description are said once in each language, over the same articles (ADR-0172 §5).
 *
 * It is built as it is walked, with beside it how the customer sees it. `context`: the name of its product, when that is not the one in use. `adding`: it opens ready to choose an article.
 */
const props = defineProps<{
  course?: Course | undefined;
  productId: string;
  productName: string;
  academyName: string | null;
  articles: readonly ArticleListItem[];
  topics?: readonly Topic[];
  contacts?: boolean;
  context?: string;
  adding?: boolean;
  actions: CourseActions;
}>();
const emit = defineEmits<{ created: [id: string]; changed: [course: Course]; dirty: [dirty: boolean]; outdated: [] }>();
const { t, te, n, locale } = useI18n();
const root = useTemplateRef<HTMLElement>('root');

const current = shallowRef<Course | undefined>(props.course);
/** The version the next change names: the one of what is on screen. */
let version = props.course?.version ?? 0;
const form = ref<CourseForm>(props.course === undefined ? emptyCourseForm() : courseForm(props.course));
const saved = ref<CourseForm>(courseForm(form.value));
const dirty = computed(() => !sameCourseForm(form.value, saved.value));
watch(dirty, (value) => emit('dirty', value), { immediate: true });
const status = computed(() => current.value?.status ?? 'DRAFT');
const archived = computed(() => status.value === 'ARCHIVED');
const live = computed(() => status.value === 'PUBLISHED');

/** The language that is being written. */
const language = ref<ArticleLanguage>(form.value.language);
const other = computed<ArticleLanguage>(() => (form.value.language === 'es' ? 'en' : 'es'));
const translating = computed(() => language.value !== form.value.language);
const words = computed(() => courseWordsIn(form.value, language.value));
const write = (written: Partial<CourseWords>): void => void (form.value = withCourseWords(form.value, language.value, written));
const languageNames = computed(() => ({ language: t(`dojo.languages.name.${other.value}`), original: t(`dojo.languages.name.${form.value.language}`) }));
const translation = computed(() => courseTranslationState(form.value, other.value));
const languageMarks = computed(() => (translation.value === 'whole' ? undefined : { [other.value]: { text: t(`dojo.languages.${translation.value}`) } }));

const localErrors = ref<CourseFormErrors>({});
const refusal = ref<CourseRefusal>();
const conflict = shallowRef<Course>();
const movedOn = ref(false);
const settled = ref(false);
const busy = ref<'save' | CourseChange>();
function forget(): void {
  localErrors.value = {};
  refusal.value = undefined;
  conflict.value = undefined;
  movedOn.value = false;
}
/** Shows a course as the API has it, in place of what was on screen, or beside what the agent went on changing. */
function adopt(course: Course, changing = false): void {
  forget();
  current.value = course;
  version = course.version;
  if (!changing) form.value = courseForm(course);
  saved.value = courseForm(course);
  emit('changed', course);
  if (course.articleIds.some((id) => props.articles.every((article) => article.id !== id))) emit('outdated');
}

/** Says what is wrong with the form and takes the agent to the first of it. */
function checks(seen: boolean): boolean {
  forget();
  form.value = inItsLanguage(form.value);
  const errors = courseFormErrors(form.value, seen);
  localErrors.value = errors;
  if (Object.keys(errors).length === 0) return true;
  if (errors.title !== undefined || errors.description !== undefined || errors.sections !== undefined) language.value = form.value.language;
  else if (errors.translations !== undefined) language.value = other.value;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
  return false;
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
function reasonOf(field: CourseFormField, reason: string | undefined, code: string): string {
  if (field === 'translations') return t(`dojo.course.translation.${form.value.sections.length > 0 ? 'invalidSections' : 'invalid'}`, languageNames.value);
  const of = { articleIds: 'dojo.course.articlesReasons', sections: 'dojo.course.sectionsReasons' } as const;
  const key = `${field === 'articleIds' || field === 'sections' ? of[field] : 'dojo.article.reasons'}.${reason ?? ''}`;
  return te(key) ? t(key, { max: n(field === 'sections' ? MAX_COURSE_SECTIONS : MAX_COURSE_ARTICLES) }) : said(code);
}
const refused = (outcome: CourseRefusal): string => (outcome.field === undefined ? said(outcome.code) : reasonOf(outcome.field, outcome.reason, outcome.code));
/** Of the title or the description in the language on screen: what is wrong with a translation is only that it is too long. */
function wordsError(field: keyof CourseWords): string | undefined {
  if (!translating.value) return fieldError(field);
  const max = { title: MAX_COURSE_TITLE, description: MAX_COURSE_DESCRIPTION }[field];
  return localErrors.value.translations !== undefined && characterCount(words.value[field].trim()) > max ? t('dojo.article.reasons.TOO_LONG') : undefined;
}
function fieldError(field: CourseFormField): string | undefined {
  const reason = localErrors.value[field];
  if (reason !== undefined) return reasonOf(field, reason, 'INVALID_COURSE');
  return refusal.value?.field === field ? refused(refusal.value) : undefined;
}
/** What is said over the articles: of them, or what the API refused of the sections; a title checked here says it by itself. */
const articlesError = computed(() => fieldError('articleIds') ?? (refusal.value?.field === 'sections' ? refused(refusal.value) : undefined));
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('dojo.article.fixErrors');
  return refusal.value === undefined || (refusal.value.field !== undefined && refusal.value.field !== 'translations') ? undefined : refused(refusal.value);
});

/** The API refused a change. When the course moved on, what is saved is read: beside what the agent changed, or in its place when they had changed nothing. */
async function answer(outcome: CourseRefusal): Promise<void> {
  const courseId = current.value?.id;
  if (outcome.code !== 'CONCURRENT_MODIFICATION' || courseId === undefined) {
    refusal.value = outcome;
    // One of its articles was archived or is of another product by now: the page reads them again, so the agent can tell which.
    if (outcome.field === 'articleIds') emit('outdated');
    return;
  }
  try {
    const latest = await props.actions.read(courseId);
    if (dirty.value) {
      conflict.value = latest;
      return;
    }
    adopt(latest);
    movedOn.value = true;
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}

/** Saves what is on screen; answers the id of the course it is in, or nothing when it was not saved. */
async function send(): Promise<string | undefined> {
  const sent = courseForm(form.value);
  const course = current.value;
  const outcome = course === undefined ? await props.actions.create(props.productId, sent) : { ...(await props.actions.save(course.id, version, sent)), id: course.id };
  if (!outcome.ok) {
    await answer(outcome);
    return undefined;
  }
  version = outcome.version;
  saved.value = sent;
  if (course !== undefined) {
    settled.value = true;
    current.value = { ...course, ...sent, version };
    void readFacts(course.id);
  }
  return outcome.id;
}
/** Who edited it last, and when, after a save. A later version is left for the next change to find: what is on screen was not written over it. */
async function readFacts(courseId: string): Promise<void> {
  try {
    const read = await props.actions.read(courseId);
    if (read.version !== version) return;
    current.value = read;
    emit('changed', read);
  } catch {
    // It is saved: only the line that says when is left as it was.
  }
}
async function doing(what: 'save' | CourseChange, work: () => Promise<void>): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = what;
  try {
    await work();
  } finally {
    busy.value = undefined;
    showMoved();
  }
}
/** Why nothing was changed is said at the top of the page: the agent is taken to it, once no question is in the way. */
function showMoved(): void {
  if (conflict.value === undefined && !movedOn.value) return;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="course-conflict"], [data-part="course-moved-on"]')?.focus());
}
/** The page of the new course takes over, once it knows there is nothing left to save: it asks before a navigation loses anything. */
async function created(courseId: string): Promise<void> {
  await nextTick();
  emit('created', courseId);
}
const save = (): Promise<void> =>
  doing('save', async () => {
    if (!checks(live.value)) return;
    const isNew = current.value === undefined;
    const courseId = await send();
    if (courseId !== undefined && isNew) await created(courseId);
  });

/** Changes the state of the saved course. */
async function change(courseId: string, what: CourseChange): Promise<boolean> {
  const outcome = await props.actions.change(courseId, what, version);
  if (!outcome.ok) {
    await answer(outcome);
    return false;
  }
  version = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.course.done.${what}`) });
  return true;
}
async function show(courseId: string, changing = (): boolean => false): Promise<void> {
  try {
    const read = await props.actions.read(courseId);
    adopt(read, changing());
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}
const publish = (): Promise<void> =>
  doing('publish', async () => {
    if (!checks(true)) return;
    const isNew = current.value === undefined;
    const courseId = isNew || dirty.value ? await send() : current.value?.id;
    if (courseId === undefined) return;
    const published = await change(courseId, 'publish');
    if (isNew) {
      if (!published && refusal.value !== undefined) pushToast({ kind: 'error', message: refused(refusal.value) });
      await created(courseId);
    } else if (published) await show(courseId, () => dirty.value);
  });

const archiving = ref(false);
const apply = (what: 'archive' | 'restore'): Promise<void> =>
  doing(what, async () => {
    const courseId = current.value?.id;
    if (courseId === undefined) return;
    forget();
    const changed = await change(courseId, what);
    archiving.value = false;
    if (changed) await show(courseId);
  });

function useSaved(): void {
  if (conflict.value !== undefined) adopt(conflict.value);
}
async function keepMine(): Promise<void> {
  const latest = conflict.value;
  if (latest === undefined) return;
  current.value = latest;
  version = latest.version;
  await save();
}
const formId = useId();
const exam = useDojoExam(() => 'course', () => current.value?.id, () => current.value?.version);
/** How many completed it, for the bar: read once, when the editor opens a saved one. A read that fails only leaves it unsaid. */
const api = useApi();
const completions = ref<number>();
async function countCompletions(courseId: string): Promise<void> {
  try {
    completions.value = (await api<Completers>(`/api/knowledge/courses/${encodeURIComponent(courseId)}/completions?limit=1`)).total;
  } catch {
    completions.value = undefined;
  }
}
if (props.course !== undefined) void countCompletions(props.course.id);
const finishers = computed(() => {
  const count = completions.value;
  if (count === undefined) return undefined;
  if (count > 0) return t('dojo.courses.finishers', { count: n(count) }, count);
  return status.value === 'DRAFT' ? undefined : t('dojo.courses.nobody');
});
const seen = computed(() => form.value.articleIds.flatMap((id) => props.articles.filter((article) => article.id === id && article.status === 'PUBLISHED')));

/** Each section as the customer reads it (ADR-0177 §2): its title in the language on screen, or the original, and nothing of one with nothing to read. */
const seenSections = computed(() =>
  form.value.sections.length === 0
    ? undefined
    : form.value.sections.flatMap((section) => {
        const articles = seen.value.filter((article) => section.articleIds.includes(article.id));
        if (articles.length === 0) return [];
        const written = sectionTitleIn(section, form.value.language, language.value).trim();
        return [{ title: written || section.title.trim(), language: written ? language.value : form.value.language, articles }];
      }),
);
const titlesTranslated = computed(() => form.value.sections.some((section) => section.translations.some(({ title }) => title.trim() !== '')));
/** What is still to be written in the other language: the words of the course first, then the titles of its sections. */
const left = computed(() => {
  if (translation.value === 'whole') return 'whole';
  return words.value.title.trim() && words.value.description.trim() ? 'sections' : 'left';
});

const titleOf = (articleId: string): string => props.articles.find((article) => article.id === articleId)?.title ?? t('dojo.course.unknownArticle');
function editedLast({ updatedAt, updatedBy }: Course): string {
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
}

const NOTES = { DRAFT: 'dojo.course.draftNote', PUBLISHED: 'dojo.course.publishedNote', ARCHIVED: 'dojo.course.archivedNote' } as const;
const saveState = computed(() => {
  if (dirty.value) return t('dojo.article.unsaved');
  if (!settled.value) return '';
  return live.value ? t('dojo.course.savedLive') : t('dojo.article.saved');
});
</script>

<template>
  <div
    ref="root"
    class="course"
    data-part="course-editor"
  >
    <EditorFrame>
      <template #lead>
        <NuxtLink
          class="course__back"
          data-part="back"
          to="/dojo/courses"
        >
          {{ t('dojo.courses.title') }}
        </NuxtLink>
        <span
          v-if="context"
          class="course__fact"
          data-part="context"
        >{{ context }}</span>
        <UiStateTag
          :state="ARTICLE_STATE_MARK[status]"
          :label="t(`dojo.courses.status.${status}`)"
          data-part="course-status"
        />
        <span
          v-if="finishers"
          class="course__fact"
          data-part="course-finishers"
        >{{ finishers }}</span>
      </template>
      <template #status>
        <span
          role="status"
          data-part="course-save-state"
        >{{ saveState }}</span>
      </template>
      <template #actions>
        <UiButton
          v-if="archived"
          :busy="busy === 'restore'"
          data-part="course-restore"
          @click="apply('restore')"
        >
          {{ t('dojo.course.restore') }}
        </UiButton>
        <template v-else>
          <UiButton
            v-if="current"
            variant="quiet"
            data-part="course-archive"
            @click="archiving = true"
          >
            {{ t('dojo.course.archive') }}
          </UiButton>
          <UiButton
            type="submit"
            :form="formId"
            :variant="live ? 'action' : 'secondary'"
            :busy="busy === 'save'"
            :disabled="busy !== undefined && busy !== 'save'"
            data-part="course-save"
          >
            {{ live ? t('dojo.course.save') : t('dojo.course.saveDraft') }}
          </UiButton>
          <UiButton
            v-if="!live"
            :busy="busy === 'publish'"
            :disabled="busy !== undefined && busy !== 'publish'"
            data-part="course-publish"
            @click="publish"
          >
            {{ t('dojo.course.publish') }}
          </UiButton>
        </template>
      </template>
      <template #alert>
        <UiNotice
          v-if="formError"
          tone="error"
          compact
          data-part="course-error"
        >
          {{ formError }}
        </UiNotice>
      </template>

      <UiNotice
        v-if="movedOn"
        tone="warning"
        tabindex="-1"
        data-part="course-moved-on"
      >
        {{ t('dojo.course.conflict.updated') }}
      </UiNotice>
      <UiNotice
        v-if="conflict"
        tone="warning"
        :title="t('dojo.course.conflict.title')"
        tabindex="-1"
        data-part="course-conflict"
      >
        <p>{{ t('dojo.course.conflict.text') }} {{ editedLast(conflict) }}.</p>
        <p v-if="conflict.status === 'ARCHIVED'">
          {{ t('dojo.course.conflict.archived') }}
        </p>
        <details>
          <summary>{{ t('dojo.course.conflict.see') }}</summary>
          <div class="course__saved">
            <p class="cfg-strong">
              {{ conflict.title }}
            </p>
            <p v-if="conflict.description">
              {{ conflict.description }}
            </p>
            <p
              v-for="said in conflict.translations"
              :key="said.language"
              :lang="said.language"
            >
              {{ [said.title, said.description].filter((one) => one !== '').join(' · ') }}
            </p>
            <template
              v-for="(part, at) in conflict.sections.length > 0 ? conflict.sections : [{ title: '', articleIds: conflict.articleIds }]"
              :key="at"
            >
              <p
                v-if="part.title"
                class="cfg-strong"
              >
                {{ part.title }}
              </p>
              <ol>
                <li
                  v-for="articleId in part.articleIds"
                  :key="articleId"
                >
                  {{ titleOf(articleId) }}
                </li>
              </ol>
            </template>
            <p v-if="conflict.certificate">
              {{ t('dojo.course.conflict.certificate') }}
            </p>
          </div>
        </details>
        <template #actions>
          <UiButton
            v-if="conflict.status !== 'ARCHIVED'"
            variant="secondary"
            data-part="course-keep-mine"
            @click="keepMine"
          >
            {{ t('dojo.course.conflict.keepMine') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="course-use-saved"
            @click="useSaved"
          >
            {{ t('dojo.course.conflict.useSaved') }}
          </UiButton>
        </template>
      </UiNotice>

      <component
        :is="archived ? 'div' : 'form'"
        :id="formId"
        class="course__written"
        novalidate
        @submit.prevent="save"
      >
        <LanguageTabs
          v-if="!archived || form.translations.length > 0 || titlesTranslated"
          v-model="language"
          :original="form.language"
          :marks="languageMarks"
        />
        <div
          v-if="archived"
          class="course__heading"
          :lang="language"
        >
          <h1>{{ words.title || saved.title }}</h1>
          <p
            v-if="words.description"
            class="course__subtitle"
          >
            {{ words.description }}
          </p>
        </div>
        <div
          v-else
          class="course__heading"
        >
          <!-- The title is written where it is read; the heading of the page says the saved one. -->
          <h1 class="sr-only">
            {{ saved.title || t('dojo.courses.add') }}
          </h1>
          <SheetField
            :model-value="words.title"
            kind="title"
            :lang="language"
            :label="t('dojo.course.title')"
            :error="wordsError('title')"
            :maxlength="MAX_COURSE_TITLE"
            :placeholder="t('dojo.course.titlePlaceholder')"
            :required="!translating"
            data-part="course-title"
            @update:model-value="write({ title: $event })"
            @keydown.enter.prevent="save"
          />
          <p
            v-if="translating && form.title.trim()"
            class="course__original"
            data-part="course-original"
          >
            {{ t('dojo.course.translation.said', { ...languageNames, text: form.title }) }}
          </p>
          <SheetField
            :model-value="words.description"
            kind="description"
            :lang="language"
            :label="t('dojo.course.description')"
            :error="wordsError('description')"
            :maxlength="MAX_COURSE_DESCRIPTION"
            :placeholder="t('dojo.course.descriptionHint')"
            data-part="course-description"
            @update:model-value="write({ description: $event })"
          />
          <template v-if="translating">
            <p
              v-if="form.description.trim()"
              class="course__original"
              data-part="course-original-description"
            >
              {{ t('dojo.course.translation.said', { ...languageNames, text: form.description }) }}
            </p>
            <UiNotice
              tone="fact"
              data-part="course-translation-note"
            >
              {{ t(`dojo.course.translation.${left}`, languageNames) }} {{ t('dojo.course.translation.shared') }}
            </UiNotice>
          </template>
        </div>
        <div class="course__way">
          <CourseArticles
            :model-value="{ articleIds: form.articleIds, sections: form.sections }"
            :articles="articles"
            :topics="topics ?? []"
            :product-name="productName"
            :language="language"
            :original="form.language"
            :checked="Object.keys(localErrors).length > 0"
            :error="articlesError"
            :readonly="archived"
            :adding="adding"
            @update:model-value="form = { ...form, ...$event }"
            @save="save"
          />
          <CourseExamStep
            v-if="current"
            :course-id="current.id"
            :loaded="exam"
          />
          <CourseCertificateStep
            v-model="form.certificate"
            :academy-name="academyName"
            :disabled="archived"
          />
        </div>
      </component>

      <template #side>
        <CoursePreview
          :title="words.title"
          :description="words.description"
          :language="language"
          :articles="seen"
          :sections="seenSections"
          :exam="exam.exam.value?.enabled === true && exam.count.value > 0"
          :certificate="form.certificate && academyName !== null"
        />
        <section
          class="course__facts"
          :aria-label="t('dojo.course.details')"
          data-part="course-facts"
        >
          <p data-part="course-note">
            {{ t(NOTES[status]) }}
          </p>
          <p
            v-if="current"
            class="cfg-muted"
          >
            {{ editedLast(current) }}
          </p>
        </section>
        <CompleterList
          v-if="current && status !== 'DRAFT'"
          :id="current.id"
          kind="course"
          :contacts="contacts"
        />
      </template>
    </EditorFrame>

    <ConfigDialog
      :open="archiving"
      :title="t('dojo.course.archiveDialog.title', { title: saved.title })"
      :submit-label="t('dojo.course.archive')"
      :busy="busy === 'archive'"
      @submit="apply('archive')"
      @close="archiving = false"
    >
      <p data-part="course-archive-text">
        <template v-if="live">
          {{ t('dojo.course.archiveDialog.published') }}
        </template>
        {{ t('dojo.course.archiveDialog.text') }}
        <template v-if="dirty">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.course,
.course__written,
.course__heading,
.course__way {
  min-width: 0;
}

.course__written {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
}

.course__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.course__fact {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.course__heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  overflow-wrap: anywhere;
}

.course__heading h1,
.course__heading p {
  margin: 0;
}

.course__heading h1 {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.course__subtitle {
  font-size: var(--text-md);
  color: var(--color-ink-muted);
}

.course__original {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.course__facts,
.course__saved {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.course__saved {
  max-height: 24rem;
  padding-block: var(--space-2);
  overflow-y: auto;
}

.course__facts p,
.course__saved p,
.course__saved ol {
  margin: 0;
  overflow-wrap: anywhere;
}

.course__facts p {
  font-size: var(--text-sm);
}

.course summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
