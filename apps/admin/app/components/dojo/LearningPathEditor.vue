<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ArticleLanguage, ArticleListItem, CompleterList as Completers, LearningPath, Topic } from '@tasuke/sdk';
import { useDojoExam } from '../../composables/useDojoExam';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { emptyPathForm, inItsLanguage, MAX_PATH_ARTICLES, MAX_PATH_DESCRIPTION, MAX_PATH_TITLE, pathForm, pathFormErrors, pathTranslationState, pathWordsIn, samePathForm, withPathWords } from '../../utils/learning-paths';
import type { PathWords, LearningPathActions, LearningPathChange, LearningPathForm, LearningPathFormErrors, LearningPathFormField, LearningPathRefusal } from '../../utils/learning-paths';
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
import LearningPathArticles from './LearningPathArticles.vue';
import LearningPathPreview from './LearningPathPreview.vue';
import PathCertificateStep from './PathCertificateStep.vue';
import PathExamStep from './PathExamStep.vue';
import SheetField from './SheetField.vue';

/**
 * ADR-0170 §5, §9: a learning path, for whoever publishes in its product. A draft needs only a title; once it is published, what is saved is what the customers see, at once, so it stays whole.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when the path moved on, what was changed here stays and the agent chooses between it and what is
 * saved. The editor holds the path from the moment it opens (`path` is read once) and tells its page what it became (`changed`), and when it names an article the page does not have
 * (`outdated`).
 *
 * Its title and its description are said once in each language, over the same articles (ADR-0172 §5).
 *
 * It is built as it is walked, with beside it how the customer sees it. `context`: the name of its product, when that is not the one in use. `adding`: it opens ready to choose an article.
 */
const props = defineProps<{
  path?: LearningPath | undefined;
  productId: string;
  productName: string;
  academyName: string | null;
  articles: readonly ArticleListItem[];
  topics?: readonly Topic[];
  contacts?: boolean;
  context?: string;
  adding?: boolean;
  actions: LearningPathActions;
}>();
const emit = defineEmits<{ created: [id: string]; changed: [path: LearningPath]; dirty: [dirty: boolean]; outdated: [] }>();
const { t, te, n, locale } = useI18n();
const root = useTemplateRef<HTMLElement>('root');

const current = shallowRef<LearningPath | undefined>(props.path);
/** The version the next change names: the one of what is on screen. */
let version = props.path?.version ?? 0;
const form = ref<LearningPathForm>(props.path === undefined ? emptyPathForm() : pathForm(props.path));
const saved = ref<LearningPathForm>(pathForm(form.value));
const dirty = computed(() => !samePathForm(form.value, saved.value));
watch(dirty, (value) => emit('dirty', value), { immediate: true });
const status = computed(() => current.value?.status ?? 'DRAFT');
const archived = computed(() => status.value === 'ARCHIVED');
const live = computed(() => status.value === 'PUBLISHED');

/** The language that is being written. */
const language = ref<ArticleLanguage>(form.value.language);
const other = computed<ArticleLanguage>(() => (form.value.language === 'es' ? 'en' : 'es'));
const translating = computed(() => language.value !== form.value.language);
const words = computed(() => pathWordsIn(form.value, language.value));
const write = (written: Partial<PathWords>): void => void (form.value = withPathWords(form.value, language.value, written));
const languageNames = computed(() => ({ language: t(`dojo.languages.name.${other.value}`), original: t(`dojo.languages.name.${form.value.language}`) }));
const translation = computed(() => pathTranslationState(form.value, other.value));
const languageMarks = computed(() => (translation.value === 'whole' ? undefined : { [other.value]: { text: t(`dojo.languages.${translation.value}`) } }));

const localErrors = ref<LearningPathFormErrors>({});
const refusal = ref<LearningPathRefusal>();
const conflict = shallowRef<LearningPath>();
const movedOn = ref(false);
const settled = ref(false);
const busy = ref<'save' | LearningPathChange>();
function forget(): void {
  localErrors.value = {};
  refusal.value = undefined;
  conflict.value = undefined;
  movedOn.value = false;
}
/** Shows a path as the API has it, in place of what was on screen, or beside what the agent went on changing. */
function adopt(path: LearningPath, changing = false): void {
  forget();
  current.value = path;
  version = path.version;
  if (!changing) form.value = pathForm(path);
  saved.value = pathForm(path);
  emit('changed', path);
  if (path.articleIds.some((id) => props.articles.every((article) => article.id !== id))) emit('outdated');
}

/** Says what is wrong with the form and takes the agent to the first of it. */
function checks(seen: boolean): boolean {
  forget();
  form.value = inItsLanguage(form.value);
  const errors = pathFormErrors(form.value, seen);
  localErrors.value = errors;
  if (Object.keys(errors).length === 0) return true;
  if (errors.title !== undefined || errors.description !== undefined) language.value = form.value.language;
  else if (errors.translations !== undefined) language.value = other.value;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
  return false;
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
function reasonOf(field: LearningPathFormField, reason: string | undefined, code: string): string {
  if (field === 'translations') return t('dojo.path.translation.invalid', languageNames.value);
  const key = `${field === 'articleIds' ? 'dojo.path.articlesReasons' : 'dojo.article.reasons'}.${reason ?? ''}`;
  return te(key) ? t(key, { max: n(MAX_PATH_ARTICLES) }) : said(code);
}
const refused = (outcome: LearningPathRefusal): string => (outcome.field === undefined ? said(outcome.code) : reasonOf(outcome.field, outcome.reason, outcome.code));
/** Of the title or the description in the language on screen: what is wrong with a translation is only that it is too long. */
function wordsError(field: keyof PathWords): string | undefined {
  if (!translating.value) return fieldError(field);
  const max = { title: MAX_PATH_TITLE, description: MAX_PATH_DESCRIPTION }[field];
  return localErrors.value.translations !== undefined && characterCount(words.value[field].trim()) > max ? t('dojo.article.reasons.TOO_LONG') : undefined;
}
function fieldError(field: LearningPathFormField): string | undefined {
  const reason = localErrors.value[field];
  if (reason !== undefined) return reasonOf(field, reason, 'INVALID_LEARNING_PATH');
  return refusal.value?.field === field ? refused(refusal.value) : undefined;
}
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('dojo.article.fixErrors');
  return refusal.value === undefined || (refusal.value.field !== undefined && refusal.value.field !== 'translations') ? undefined : refused(refusal.value);
});

/** The API refused a change. When the path moved on, what is saved is read: beside what the agent changed, or in its place when they had changed nothing. */
async function answer(outcome: LearningPathRefusal): Promise<void> {
  const pathId = current.value?.id;
  if (outcome.code !== 'CONCURRENT_MODIFICATION' || pathId === undefined) {
    refusal.value = outcome;
    // One of its articles was archived or is of another product by now: the page reads them again, so the agent can tell which.
    if (outcome.field === 'articleIds') emit('outdated');
    return;
  }
  try {
    const latest = await props.actions.read(pathId);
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

/** Saves what is on screen; answers the id of the path it is in, or nothing when it was not saved. */
async function send(): Promise<string | undefined> {
  const sent = pathForm(form.value);
  const path = current.value;
  const outcome = path === undefined ? await props.actions.create(props.productId, sent) : { ...(await props.actions.save(path.id, version, sent)), id: path.id };
  if (!outcome.ok) {
    await answer(outcome);
    return undefined;
  }
  version = outcome.version;
  saved.value = sent;
  if (path !== undefined) {
    settled.value = true;
    current.value = { ...path, ...sent, version };
    void readFacts(path.id);
  }
  return outcome.id;
}
/** Who edited it last, and when, after a save. A later version is left for the next change to find: what is on screen was not written over it. */
async function readFacts(pathId: string): Promise<void> {
  try {
    const read = await props.actions.read(pathId);
    if (read.version !== version) return;
    current.value = read;
    emit('changed', read);
  } catch {
    // It is saved: only the line that says when is left as it was.
  }
}
async function doing(what: 'save' | LearningPathChange, work: () => Promise<void>): Promise<void> {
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
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="path-conflict"], [data-part="path-moved-on"]')?.focus());
}
/** The page of the new path takes over, once it knows there is nothing left to save: it asks before a navigation loses anything. */
async function created(pathId: string): Promise<void> {
  await nextTick();
  emit('created', pathId);
}
const save = (): Promise<void> =>
  doing('save', async () => {
    if (!checks(live.value)) return;
    const isNew = current.value === undefined;
    const pathId = await send();
    if (pathId !== undefined && isNew) await created(pathId);
  });

/** Changes the state of the saved path. */
async function change(pathId: string, what: LearningPathChange): Promise<boolean> {
  const outcome = await props.actions.change(pathId, what, version);
  if (!outcome.ok) {
    await answer(outcome);
    return false;
  }
  version = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.path.done.${what}`) });
  return true;
}
async function show(pathId: string, changing = (): boolean => false): Promise<void> {
  try {
    const read = await props.actions.read(pathId);
    adopt(read, changing());
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}
const publish = (): Promise<void> =>
  doing('publish', async () => {
    if (!checks(true)) return;
    const isNew = current.value === undefined;
    const pathId = isNew || dirty.value ? await send() : current.value?.id;
    if (pathId === undefined) return;
    const published = await change(pathId, 'publish');
    if (isNew) {
      if (!published && refusal.value !== undefined) pushToast({ kind: 'error', message: refused(refusal.value) });
      await created(pathId);
    } else if (published) await show(pathId, () => dirty.value);
  });

const archiving = ref(false);
const apply = (what: 'archive' | 'restore'): Promise<void> =>
  doing(what, async () => {
    const pathId = current.value?.id;
    if (pathId === undefined) return;
    forget();
    const changed = await change(pathId, what);
    archiving.value = false;
    if (changed) await show(pathId);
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
const exam = useDojoExam(() => 'path', () => current.value?.id, () => current.value?.version);
/** How many completed it, for the bar: read once, when the editor opens a saved one. A read that fails only leaves it unsaid. */
const api = useApi();
const completions = ref<number>();
async function countCompletions(pathId: string): Promise<void> {
  try {
    completions.value = (await api<Completers>(`/api/knowledge/learning-paths/${encodeURIComponent(pathId)}/completions?limit=1`)).total;
  } catch {
    completions.value = undefined;
  }
}
if (props.path !== undefined) void countCompletions(props.path.id);
const finishers = computed(() => {
  const count = completions.value;
  if (count === undefined) return undefined;
  if (count > 0) return t('dojo.paths.finishers', { count: n(count) }, count);
  return status.value === 'DRAFT' ? undefined : t('dojo.paths.nobody');
});
const seen = computed(() => form.value.articleIds.flatMap((id) => props.articles.filter((article) => article.id === id && article.status === 'PUBLISHED')));

const titleOf = (articleId: string): string => props.articles.find((article) => article.id === articleId)?.title ?? t('dojo.path.unknownArticle');
function editedLast({ updatedAt, updatedBy }: LearningPath): string {
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
}

const NOTES = { DRAFT: 'dojo.path.draftNote', PUBLISHED: 'dojo.path.publishedNote', ARCHIVED: 'dojo.path.archivedNote' } as const;
const saveState = computed(() => {
  if (dirty.value) return t('dojo.article.unsaved');
  if (!settled.value) return '';
  return live.value ? t('dojo.path.savedLive') : t('dojo.article.saved');
});
</script>

<template>
  <div
    ref="root"
    class="path"
    data-part="path-editor"
  >
    <EditorFrame>
      <template #lead>
        <NuxtLink
          class="path__back"
          data-part="back"
          to="/dojo/paths"
        >
          {{ t('dojo.paths.title') }}
        </NuxtLink>
        <span
          v-if="context"
          class="path__fact"
          data-part="context"
        >{{ context }}</span>
        <UiStateTag
          :state="ARTICLE_STATE_MARK[status]"
          :label="t(`dojo.paths.status.${status}`)"
          data-part="path-status"
        />
        <span
          v-if="finishers"
          class="path__fact"
          data-part="path-finishers"
        >{{ finishers }}</span>
      </template>
      <template #status>
        <span
          role="status"
          data-part="path-save-state"
        >{{ saveState }}</span>
      </template>
      <template #actions>
        <UiButton
          v-if="archived"
          :busy="busy === 'restore'"
          data-part="path-restore"
          @click="apply('restore')"
        >
          {{ t('dojo.path.restore') }}
        </UiButton>
        <template v-else>
          <UiButton
            v-if="current"
            variant="quiet"
            data-part="path-archive"
            @click="archiving = true"
          >
            {{ t('dojo.path.archive') }}
          </UiButton>
          <UiButton
            type="submit"
            :form="formId"
            :variant="live ? 'action' : 'secondary'"
            :busy="busy === 'save'"
            :disabled="busy !== undefined && busy !== 'save'"
            data-part="path-save"
          >
            {{ live ? t('dojo.path.save') : t('dojo.path.saveDraft') }}
          </UiButton>
          <UiButton
            v-if="!live"
            :busy="busy === 'publish'"
            :disabled="busy !== undefined && busy !== 'publish'"
            data-part="path-publish"
            @click="publish"
          >
            {{ t('dojo.path.publish') }}
          </UiButton>
        </template>
      </template>
      <template #alert>
        <UiNotice
          v-if="formError"
          tone="error"
          compact
          data-part="path-error"
        >
          {{ formError }}
        </UiNotice>
      </template>

      <UiNotice
        v-if="movedOn"
        tone="warning"
        tabindex="-1"
        data-part="path-moved-on"
      >
        {{ t('dojo.path.conflict.updated') }}
      </UiNotice>
      <UiNotice
        v-if="conflict"
        tone="warning"
        :title="t('dojo.path.conflict.title')"
        tabindex="-1"
        data-part="path-conflict"
      >
        <p>{{ t('dojo.path.conflict.text') }} {{ editedLast(conflict) }}.</p>
        <p v-if="conflict.status === 'ARCHIVED'">
          {{ t('dojo.path.conflict.archived') }}
        </p>
        <details>
          <summary>{{ t('dojo.path.conflict.see') }}</summary>
          <div class="path__saved">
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
            <ol>
              <li
                v-for="articleId in conflict.articleIds"
                :key="articleId"
              >
                {{ titleOf(articleId) }}
              </li>
            </ol>
            <p v-if="conflict.certificate">
              {{ t('dojo.path.conflict.certificate') }}
            </p>
          </div>
        </details>
        <template #actions>
          <UiButton
            v-if="conflict.status !== 'ARCHIVED'"
            variant="secondary"
            data-part="path-keep-mine"
            @click="keepMine"
          >
            {{ t('dojo.path.conflict.keepMine') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="path-use-saved"
            @click="useSaved"
          >
            {{ t('dojo.path.conflict.useSaved') }}
          </UiButton>
        </template>
      </UiNotice>

      <component
        :is="archived ? 'div' : 'form'"
        :id="formId"
        class="path__written"
        novalidate
        @submit.prevent="save"
      >
        <LanguageTabs
          v-if="!archived || form.translations.length > 0"
          v-model="language"
          :original="form.language"
          :marks="languageMarks"
        />
        <div
          v-if="archived"
          class="path__heading"
          :lang="language"
        >
          <h1>{{ words.title || saved.title }}</h1>
          <p
            v-if="words.description"
            class="path__subtitle"
          >
            {{ words.description }}
          </p>
        </div>
        <div
          v-else
          class="path__heading"
        >
          <!-- The title is written where it is read; the heading of the page says the saved one. -->
          <h1 class="sr-only">
            {{ saved.title || t('dojo.paths.add') }}
          </h1>
          <SheetField
            :model-value="words.title"
            kind="title"
            :lang="language"
            :label="t('dojo.path.title')"
            :error="wordsError('title')"
            :maxlength="MAX_PATH_TITLE"
            :placeholder="t('dojo.path.titlePlaceholder')"
            :required="!translating"
            data-part="path-title"
            @update:model-value="write({ title: $event })"
            @keydown.enter.prevent="save"
          />
          <p
            v-if="translating && form.title.trim()"
            class="path__original"
            data-part="path-original"
          >
            {{ t('dojo.path.translation.said', { ...languageNames, text: form.title }) }}
          </p>
          <SheetField
            :model-value="words.description"
            kind="description"
            :lang="language"
            :label="t('dojo.path.description')"
            :error="wordsError('description')"
            :maxlength="MAX_PATH_DESCRIPTION"
            :placeholder="t('dojo.path.descriptionHint')"
            data-part="path-description"
            @update:model-value="write({ description: $event })"
          />
          <template v-if="translating">
            <p
              v-if="form.description.trim()"
              class="path__original"
              data-part="path-original-description"
            >
              {{ t('dojo.path.translation.said', { ...languageNames, text: form.description }) }}
            </p>
            <UiNotice
              tone="fact"
              data-part="path-translation-note"
            >
              {{ t(`dojo.path.translation.${translation === 'whole' ? 'whole' : 'left'}`, languageNames) }} {{ t('dojo.path.translation.shared') }}
            </UiNotice>
          </template>
        </div>
        <div class="path__way">
          <LearningPathArticles
            v-model="form.articleIds"
            :articles="articles"
            :topics="topics ?? []"
            :product-name="productName"
            :error="fieldError('articleIds')"
            :readonly="archived"
            :adding="adding"
          />
          <PathExamStep
            v-if="current"
            :path-id="current.id"
            :loaded="exam"
          />
          <PathCertificateStep
            v-model="form.certificate"
            :academy-name="academyName"
            :disabled="archived"
          />
        </div>
      </component>

      <template #side>
        <LearningPathPreview
          :title="words.title"
          :description="words.description"
          :language="language"
          :articles="seen"
          :exam="exam.exam.value?.enabled === true && exam.count.value > 0"
          :certificate="form.certificate && academyName !== null"
        />
        <section
          class="path__facts"
          :aria-label="t('dojo.path.details')"
          data-part="path-facts"
        >
          <p data-part="path-note">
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
          kind="path"
          :contacts="contacts"
        />
      </template>
    </EditorFrame>

    <ConfigDialog
      :open="archiving"
      :title="t('dojo.path.archiveDialog.title', { title: saved.title })"
      :submit-label="t('dojo.path.archive')"
      :busy="busy === 'archive'"
      @submit="apply('archive')"
      @close="archiving = false"
    >
      <p data-part="path-archive-text">
        <template v-if="live">
          {{ t('dojo.path.archiveDialog.published') }}
        </template>
        {{ t('dojo.path.archiveDialog.text') }}
        <template v-if="dirty">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.path,
.path__written,
.path__heading,
.path__way {
  min-width: 0;
}

.path__written {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
}

.path__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.path__fact {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.path__heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  overflow-wrap: anywhere;
}

.path__heading h1,
.path__heading p {
  margin: 0;
}

.path__heading h1 {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.path__subtitle {
  font-size: var(--text-md);
  color: var(--color-ink-muted);
}

.path__original {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.path__facts,
.path__saved {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.path__saved {
  max-height: 24rem;
  padding-block: var(--space-2);
  overflow-y: auto;
}

.path__facts p,
.path__saved p,
.path__saved ol {
  margin: 0;
  overflow-wrap: anywhere;
}

.path__facts p {
  font-size: var(--text-sm);
}

.path summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
