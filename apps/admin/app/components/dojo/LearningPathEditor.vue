<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ArticleListItem, LearningPath } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { emptyPathForm, MAX_PATH_ARTICLES, MAX_PATH_DESCRIPTION, MAX_PATH_TITLE, pathForm, pathFormErrors, samePathForm } from '../../utils/learning-paths';
import type { LearningPathActions, LearningPathChange, LearningPathForm, LearningPathFormErrors, LearningPathFormField, LearningPathRefusal } from '../../utils/learning-paths';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CertificateOption from './CertificateOption.vue';
import CompleterList from './CompleterList.vue';
import EditorBar from './EditorBar.vue';
import EditorColumns from './EditorColumns.vue';
import ExamCard from './ExamCard.vue';
import LearningPathArticles from './LearningPathArticles.vue';

/**
 * ADR-0170 §5, §9: a learning path, for whoever publishes in its product. A draft needs only a title; once it is published, what is saved is what the customers see, at once, so it stays whole.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when the path moved on, what was changed here stays and the agent chooses between it and what is
 * saved. The editor holds the path from the moment it opens (`path` is read once) and tells its page what it became (`changed`), and when it names an article the page does not have
 * (`outdated`).
 */
const props = defineProps<{ path?: LearningPath | undefined; productId: string; productName: string; academyName: string | null; articles: readonly ArticleListItem[]; contacts?: boolean; actions: LearningPathActions }>();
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
  localErrors.value = pathFormErrors(form.value, seen);
  if (Object.keys(localErrors.value).length === 0) return true;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
  return false;
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
function reasonOf(field: LearningPathFormField, reason: string | undefined, code: string): string {
  const key = `${field === 'articleIds' ? 'dojo.path.articlesReasons' : 'dojo.article.reasons'}.${reason ?? ''}`;
  return te(key) ? t(key, { max: n(MAX_PATH_ARTICLES) }) : said(code);
}
const refused = (outcome: LearningPathRefusal): string => (outcome.field === undefined ? said(outcome.code) : reasonOf(outcome.field, outcome.reason, outcome.code));
function fieldError(field: LearningPathFormField): string | undefined {
  const reason = localErrors.value[field];
  if (reason !== undefined) return reasonOf(field, reason, 'INVALID_LEARNING_PATH');
  return refusal.value?.field === field ? refused(refusal.value) : undefined;
}
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('dojo.article.fixErrors');
  return refusal.value === undefined || refusal.value.field !== undefined ? undefined : refused(refusal.value);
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
  }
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
    <ConfigPageAction v-if="current">
      <UiButton
        v-if="archived"
        :busy="busy === 'restore'"
        data-part="path-restore"
        @click="apply('restore')"
      >
        {{ t('dojo.path.restore') }}
      </UiButton>
      <UiButton
        v-else
        variant="secondary"
        data-part="path-archive"
        @click="archiving = true"
      >
        {{ t('dojo.path.archive') }}
      </UiButton>
    </ConfigPageAction>

    <UiNotice
      v-if="movedOn"
      tone="warning"
      data-part="path-moved-on"
    >
      {{ t('dojo.path.conflict.updated') }}
    </UiNotice>
    <UiNotice
      v-if="conflict"
      tone="warning"
      :title="t('dojo.path.conflict.title')"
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

    <EditorColumns>
      <section
        v-if="archived"
        class="cfg-card path__form"
      >
        <p v-if="saved.description">
          {{ saved.description }}
        </p>
        <LearningPathArticles
          v-model="form.articleIds"
          :articles="articles"
          :product-name="productName"
          readonly
        />
        <UiNotice
          v-if="formError"
          tone="error"
          data-part="path-error"
        >
          {{ formError }}
        </UiNotice>
      </section>
      <form
        v-else
        class="cfg-card path__form"
        novalidate
        @submit.prevent="save"
      >
        <UiInput
          v-model="form.title"
          :label="t('dojo.path.title')"
          :error="fieldError('title')"
          :maxlength="MAX_PATH_TITLE"
          required
          data-part="path-title"
        />
        <!-- One line for the API: a line break typed or pasted is a space. -->
        <UiInput
          :model-value="form.description"
          :label="t('dojo.path.description')"
          :hint="t('dojo.path.descriptionHint')"
          :error="fieldError('description')"
          :maxlength="MAX_PATH_DESCRIPTION"
          :rows="2"
          multiline
          data-part="path-description"
          @update:model-value="form.description = $event.replace(/[\r\n]+/g, ' ')"
        />
        <LearningPathArticles
          v-model="form.articleIds"
          :articles="articles"
          :product-name="productName"
          :error="fieldError('articleIds')"
        />
        <CertificateOption
          v-model="form.certificate"
          of="path"
          :academy-name="academyName"
        />
        <EditorBar
          part="path"
          :error="formError"
          :status="saveState"
        >
          <UiButton
            type="submit"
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
        </EditorBar>
      </form>

      <template #side>
        <section
          class="cfg-card path__facts"
          :aria-label="t('dojo.path.details')"
          data-part="path-facts"
        >
          <p>
            <UiStateTag
              :state="ARTICLE_STATE_MARK[status]"
              :label="t(`dojo.paths.status.${status}`)"
              data-part="path-status"
            />
          </p>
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
        <ExamCard
          v-if="current"
          :id="current.id"
          kind="path"
          :version="current.version"
        />
        <CompleterList
          v-if="current && status !== 'DRAFT'"
          :id="current.id"
          kind="path"
          :contacts="contacts"
        />
      </template>
    </EditorColumns>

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
.path__form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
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

.path__form > p,
.path__facts p,
.path__saved p,
.path__saved ol {
  margin: 0;
  overflow-wrap: anywhere;
}

.path summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
