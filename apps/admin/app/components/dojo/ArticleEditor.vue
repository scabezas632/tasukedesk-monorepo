<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { Article, ArticleEditors, Topic } from '@tasuke/sdk';
import { useArticleVideo } from '../../composables/useArticleVideo';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { useNow } from '../../composables/useNow';
import { usePolling } from '../../composables/usePolling';
import { articleAccessAllows } from '../../utils/article-access';
import { ARTICLE_STATE_MARK, articleForm, articleFormErrors, emptyArticleForm, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TITLE, MAX_ARTICLE_TOPICS, sameArticleForm, sameWriting, writtenContent } from '../../utils/articles';
import type { ArticleAccess } from '../../utils/article-access';
import type { ArticleActions, ArticleChange, ArticleEditorView, ArticleForm, ArticleFormErrors, ArticleFormField, ArticleOutcome, ArticleRefusal, ArticleTab } from '../../utils/articles';
import { formatDateTime, formatRecentDateTime } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { contentOfArticle } from '../../utils/article-text';
import { bodyReasonKey } from '../../utils/rich-text';
import type { RichTextState } from '../../utils/rich-text';
import { pushToast } from '../../utils/toasts';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import ArticleBody from './ArticleBody.vue';
import ArticleFacts from './ArticleFacts.vue';
import ArticlePlaces from './ArticlePlaces.vue';
import ArticleSheet from './ArticleSheet.vue';
import ArticleSide from './ArticleSide.vue';
import ArticleText from './ArticleText.vue';
import ArticleTopics from './ArticleTopics.vue';
import ArticleValidity from './ArticleValidity.vue';
import ArticleVersions from './ArticleVersions.vue';
import ArticleVideoUpload from './ArticleVideoUpload.vue';
import ArticleViewSwitch from './ArticleViewSwitch.vue';
import CompleterList from './CompleterList.vue';
import EditorFrame from './EditorFrame.vue';
import ExamCard from './ExamCard.vue';
import SheetField from './SheetField.vue';

/**
 * ADR-0170 §1, §9: writing an article. An author saves drafts; an editor also publishes, archives and restores. The customers keep reading what was published until the draft is.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's text unseen: when the article moved on, what was typed stays and the agent chooses between it and what
 * is saved. Who else has it open is only told, never locked. The editor holds the article from the moment it opens (`article` is read once) and tells its page what it became (`changed`).
 * `contacts`: whoever completed it is a contact this agent may open in Desk. `videos`: this installation keeps videos.
 *
 * A video takes minutes to get to the text. The agent goes on writing and may save; what would leave it out waits: publishing, and saving a new article, whose page gives way to another.
 *
 * The article is written on the sheet the customer reads, and can be seen as they see it without leaving it (board «Editor-B»). `context`: the product, when it is not the one in use.
 */
const props = defineProps<{ article?: Article | undefined; productId: string; productName: string; access: ArticleAccess; topics: readonly Topic[]; agentId?: string | undefined; contacts?: boolean; videos?: boolean; actions: ArticleActions; /** The topic a new article starts with; no change of the agent. */ topicId?: string | undefined; context?: string | undefined }>();
const emit = defineEmits<{ created: [id: string]; changed: [article: Article]; dirty: [dirty: boolean] }>();
const { t, te, locale } = useI18n();
const id = useId();
const root = useTemplateRef<HTMLElement>('root');

const current = shallowRef<Article | undefined>(props.article);
/** The version the next change names: the one the text on screen was read at. */
let version = props.article?.version ?? 0;
const opened = props.article === undefined ? undefined : writtenContent(props.article);
const blank = (): ArticleForm => ({ ...emptyArticleForm(locale.value), ...(props.topicId === undefined ? {} : { topicIds: [props.topicId] }) });
const form = ref<ArticleForm>(opened === undefined ? blank() : articleForm(opened));
const saved = ref<ArticleForm>(articleForm(form.value));
const dirty = computed(() => !sameArticleForm(form.value, saved.value));
const { state: videoState, title: videoTitle, moving: videoMoving, pending: videoPending, start: bringVideo, retry: retryVideo, cancel: cancelVideo } = useArticleVideo(props.productId, props.actions, (video) => {
  arrived = video;
  placeVideo();
});
const unsaved = computed(() => dirty.value || videoPending.value);
/** The page of a new article is left when it is saved: a video that is not in the text yet would be lost. */
const heldByVideo = computed(() => current.value === undefined && videoPending.value);
watch(unsaved, (value) => emit('dirty', value), { immediate: true });
/** The page of the new article takes over, once it knows there is nothing left to save: it asks before a navigation loses anything. */
async function created(articleId: string): Promise<void> {
  await nextTick();
  emit('created', articleId);
}

const editorOpened = ref(0);
/** The visual editor writes a saved text its own way as it opens: that is the text as saved, not a change of the agent. */
let opening = true;
const initialText = shallowRef(contentOfArticle(saved.value.text));
const tooLong = ref(false);
const field = useTemplateRef<{ insertVideo: (video: { readonly videoId: string; readonly title: string }) => boolean }>('field');
/** A video that got here waits for the field, when it is being opened again. */
let arrived: { readonly videoId: string; readonly title: string } | undefined;
function placeVideo(): void {
  if (arrived === undefined || opening) return;
  const title = arrived.title.trim() || t('dojo.article.video.tool');
  if (field.value?.insertVideo({ videoId: arrived.videoId, title }) !== true) return;
  arrived = undefined;
  pushToast({ kind: 'success', message: t('dojo.article.video.arrived', { title }) });
}
function onText(state: RichTextState): void {
  if (opening) {
    opening = false;
    if (form.value.text === saved.value.text) saved.value.text = state.markdown;
  }
  form.value.text = state.markdown;
  tooLong.value = state.over;
  if (arrived !== undefined) void nextTick(placeVideo);
}

const localErrors = ref<ArticleFormErrors>({});
const refusal = ref<ArticleRefusal>();
const conflict = shallowRef<Article>();
const movedOn = ref(false);
const settled = ref(false);
const busy = ref<'save' | 'publish' | ArticleChange>();
function forget(): void {
  localErrors.value = {};
  refusal.value = undefined;
  conflict.value = undefined;
  movedOn.value = false;
}
/** Shows an article as the API has it, in place of what was on screen, or beside what the agent went on writing. */
function adopt(article: Article, writing = false): void {
  forget();
  const content = writtenContent(article);
  current.value = article;
  version = article.version;
  if (content !== undefined) saved.value = articleForm(content);
  if (!writing) {
    if (content !== undefined) {
      form.value = articleForm(content);
      initialText.value = contentOfArticle(content.text);
    }
    opening = true;
    editorOpened.value += 1;
  }
  emit('changed', article);
}

const isEditor = computed(() => articleAccessAllows(props.access, 'EDITOR'));
const archived = computed(() => current.value?.status === 'ARCHIVED');
watch(archived, (now) => {
  if (now) cancelVideo();
});
const hasDraft = computed(() => current.value === undefined || current.value.draft !== null);
const publishable = computed(() => dirty.value || (current.value !== undefined && hasDraft.value));
const discardable = computed(() => current.value?.status === 'PUBLISHED' && current.value.draft !== null);
const hasTopics = computed(() => props.topics.some((topic) => !topic.archived));

const narrow = ref(false);
const phone = useMediaQuery('(max-width: 47.99rem)');
const chosenView = ref<ArticleEditorView>('write');
/** Where the details have room at the side they are no view of their own; an archived article is only read. */
const views = computed((): ArticleEditorView[] => [...(archived.value ? (['read'] as const) : (['write', 'read'] as const)), ...(narrow.value ? (['details'] as const) : [])]);
const view = computed({
  get: (): ArticleEditorView => (views.value.includes(chosenView.value) ? chosenView.value : (views.value[0] ?? 'write')),
  set: (next: ArticleEditorView) => (chosenView.value = next),
});
/** Why a video or an image did not get here is said on the written sheet: whoever is not looking at it is told all the same. */
function tell(code: string): void {
  if (view.value !== 'write') pushToast({ kind: 'error', message: said(code) });
}
watch(
  () => videoState.value?.failure,
  (failure) => void (failure !== undefined && tell(failure)),
);
const images: Pick<ArticleActions, 'uploadImage'> = {
  uploadImage: async (productId, file) => {
    const outcome = await props.actions.uploadImage(productId, file);
    if (!outcome.ok) tell(outcome.code);
    return outcome;
  },
};
const only = computed(() => (!narrow.value ? undefined : view.value === 'details' ? 'side' : 'page'));
const switches = computed(() => views.value.length > 1);
const tab = ref<ArticleTab>('details');
const tabs = computed((): ArticleTab[] => (current.value === undefined ? ['details'] : ['details', ...(isEditor.value ? (['exam'] as const) : []), 'activity']));
/** Says what is wrong with the form and takes the agent to the first of it. */
function checks(publishing: boolean): boolean {
  forget();
  localErrors.value = articleFormErrors(form.value, { publishing, hasTopics: hasTopics.value });
  if (Object.keys(localErrors.value).length === 0 && !tooLong.value) return true;
  showWrong(tooLong.value ? [...Object.keys(localErrors.value), 'text'] : Object.keys(localErrors.value));
  return false;
}
/** Brings into sight what holds the first wrong field, and takes the agent to it. */
function showWrong(fields: readonly string[]): void {
  if (fields.some((wrong) => wrong !== 'topicIds')) view.value = 'write';
  else if (fields.length > 0) {
    tab.value = 'details';
    if (narrow.value) view.value = 'details';
  }
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
function fieldError(field: ArticleFormField): string | undefined {
  const reason = localErrors.value[field] ?? (refusal.value?.field === field ? refusal.value.reason : undefined);
  if (field === 'text' && tooLong.value && reason === undefined && Object.keys(localErrors.value).length > 0) return t('dojo.article.reasons.TOO_LONG');
  if (reason === undefined) return refusal.value?.field === field ? said(refusal.value.code) : undefined;
  const key = field === 'topicIds' ? `dojo.article.topicsReasons.${reason}` : bodyReasonKey(reason, 'dojo.article.reasons', (candidate) => te(candidate));
  return key !== undefined && te(key) ? t(key, { max: MAX_ARTICLE_TOPICS }) : said(refusal.value?.code ?? 'INVALID_ARTICLE');
}
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('dojo.article.fixErrors');
  return refusal.value === undefined || refusal.value.field !== undefined ? undefined : said(refusal.value.code);
});

/** The API refused a change. When the article moved on, what is saved is read: beside what the agent wrote, or in its place when they had written nothing. */
async function refused(outcome: ArticleRefusal): Promise<void> {
  const articleId = current.value?.id;
  if (outcome.code !== 'CONCURRENT_MODIFICATION' || articleId === undefined) {
    refusal.value = outcome;
    if (outcome.field !== undefined) showWrong([outcome.field]);
    // A topic deleted since is not on screen to be unchecked: it leaves here, or no other save would pass.
    if (outcome.field === 'topicIds') form.value.topicIds = form.value.topicIds.filter((topicId) => props.topics.some((topic) => topic.id === topicId));
    return;
  }
  try {
    const latest = await props.actions.read(articleId);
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

/**
 * A change of the article, at the version on screen. When only who is in charge or the day of its review moved on (ADR-0170 §3), nobody wrote anything the agent has not seen: it goes again
 * at the version it is at.
 */
async function attempt(articleId: string, call: (at: number) => Promise<ArticleOutcome<{ readonly version: number }>>): Promise<ArticleOutcome<{ readonly version: number }>> {
  const outcome = await call(version);
  if (outcome.ok || outcome.code !== 'CONCURRENT_MODIFICATION' || current.value === undefined) return outcome;
  try {
    const latest = await props.actions.read(articleId);
    if (!sameWriting(latest, current.value)) return outcome;
    current.value = latest;
    version = latest.version;
  } catch {
    return outcome;
  }
  return call(version);
}

/** Sends the draft; answers the id of the article it is saved in, or nothing when it was not. */
async function send(): Promise<string | undefined> {
  const sent = articleForm(form.value);
  const article = current.value;
  if (article === undefined) {
    const outcome = await props.actions.create(props.productId, sent);
    if (!outcome.ok) {
      await refused(outcome);
      return undefined;
    }
    version = outcome.version;
    saved.value = sent;
    return outcome.id;
  }
  const outcome = await attempt(article.id, (at) => props.actions.saveDraft(article.id, at, sent));
  if (!outcome.ok) {
    await refused(outcome);
    return undefined;
  }
  version = outcome.version;
  saved.value = sent;
  settled.value = true;
  const before = current.value ?? article;
  current.value = { ...before, version, draft: { ...sent, videos: writtenContent(before)?.videos ?? [] } };
  void readFacts(article.id);
  return article.id;
}
/** Who edited it last, and when, after a save. A later version is left for the next change to find: what is on screen was not written over it. */
async function readFacts(articleId: string): Promise<void> {
  try {
    const read = await props.actions.read(articleId);
    if (read.version !== version) return;
    current.value = read;
    emit('changed', read);
  } catch {
    // The draft is saved: only the line that says when is left as it was.
  }
}
async function doing(what: 'save' | 'publish' | ArticleChange, work: () => Promise<void>): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = what;
  try {
    await work();
  } finally {
    busy.value = undefined;
    showMoved();
  }
}
/** Why nothing was changed is said over the text: that half comes into sight and the agent is taken to it, once no question is in the way. */
function showMoved(): void {
  if (conflict.value === undefined && !movedOn.value) return;
  if (only.value === 'side') view.value = 'write';
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="article-conflict"], [data-part="article-moved-on"]')?.focus());
}
const save = (): Promise<void> =>
  doing('save', async () => {
    if (heldByVideo.value || !checks(false)) return;
    const isNew = current.value === undefined;
    const articleId = await send();
    if (articleId !== undefined && isNew) await created(articleId);
  });

/** Changes the state of the saved article. */
async function change(articleId: string, what: 'publish' | ArticleChange, call: (at: number) => Promise<ArticleOutcome<{ readonly version: number }>>): Promise<boolean> {
  const outcome = await attempt(articleId, call);
  if (!outcome.ok) {
    await refused(outcome);
    return false;
  }
  version = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.article.done.${what}`) });
  return true;
}
async function show(articleId: string, writing = (): boolean => false): Promise<void> {
  try {
    const read = await props.actions.read(articleId);
    adopt(read, writing());
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}
/** Saves what is not saved yet and publishes it. */
async function publishSaved(changeMatters: boolean): Promise<void> {
  const isNew = current.value === undefined;
  const articleId = isNew || dirty.value ? await send() : current.value?.id;
  if (articleId === undefined) return;
  const published = await change(articleId, 'publish', (at) => props.actions.publish(articleId, at, changeMatters));
  if (isNew) {
    if (!published && refusal.value !== undefined) pushToast({ kind: 'error', message: said(refusal.value.code) });
    await created(articleId);
  } else if (published) await show(articleId, () => dirty.value);
}
/** ADR-0170 §5: how many people completed the article, while the agent is asked whether the change matters to them; nothing is saved nor published before the answer. */
const completedBy = ref(0);
const matters = ref(false);
const publish = (): Promise<void> =>
  doing('publish', async () => {
    if (!checks(true)) return;
    if (current.value !== undefined) {
      try {
        completedBy.value = await props.actions.completedBy(current.value.id);
      } catch (error) {
        refusal.value = { code: problemCode(error) };
        return;
      }
      matters.value = false;
      if (completedBy.value > 0) return;
    }
    await publishSaved(false);
  });
const publishAnswered = (): Promise<void> =>
  doing('publish', async () => {
    await publishSaved(matters.value);
    completedBy.value = 0;
  });

/** ADR-0170 §3: the validity changes beside what the agent is writing, which stays as it is. */
async function changeValidity(what: 'renew' | 'review', call: (articleId: string, at: number) => Promise<ArticleOutcome<{ readonly version: number }>>): Promise<ArticleRefusal | undefined> {
  const articleId = current.value?.id;
  if (articleId === undefined) return undefined;
  const outcome = await attempt(articleId, (at) => call(articleId, at));
  if (!outcome.ok) return outcome;
  version = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.article.done.${what}`) });
  await readFacts(articleId);
  return undefined;
}
const renew = (): Promise<ArticleRefusal | undefined> => changeValidity('renew', (articleId, at) => props.actions.renew(articleId, at));
const changeReview = (review: { ownerId: string; reviewOn: string | null }): Promise<ArticleRefusal | undefined> =>
  changeValidity('review', (articleId, at) => props.actions.changeReview(articleId, at, review));

const asking = ref<'archive' | 'discard-draft'>();
/** ADR-0170 §5: the learning paths the customers stop seeing it in. One that cannot be read is not said: archiving does not wait for it. */
const inPaths = shallowRef<readonly string[]>([]);
async function askToArchive(): Promise<void> {
  asking.value = 'archive';
  inPaths.value = [];
  if (current.value?.status !== 'PUBLISHED') return;
  const read = await props.actions.read(current.value.id).catch(() => undefined);
  inPaths.value = read?.places?.paths.map((path) => path.title) ?? [];
}
const names = (list: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(list);
const apply = (what: ArticleChange): Promise<void> =>
  doing(what, async () => {
    const articleId = current.value?.id;
    if (articleId === undefined) return;
    forget();
    const changed = await change(articleId, what, (at) => props.actions.change(articleId, what, at));
    asking.value = undefined;
    if (changed) await show(articleId);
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
const conflictContent = computed(() => (conflict.value === undefined ? undefined : writtenContent(conflict.value)));
const lastEdit = computed(() => {
  if (conflict.value === undefined) return '';
  const { updatedAt, updatedBy } = conflict.value;
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
});

/** ADR-0170 §1: the agent has the article open to edit it; the API forgets it a minute after the last word. */
const PRESENCE_MS = 20_000;
const others = shallowRef<ArticleEditors['others']>([]);
async function announce(): Promise<void> {
  if (current.value !== undefined && !archived.value) others.value = await props.actions.announce(current.value.id);
}
onMounted(() => void announce());
usePolling(() => void announce(), PRESENCE_MS);
onBeforeUnmount(() => {
  if (current.value !== undefined) void props.actions.leave(current.value.id);
});
const editing = computed(() =>
  others.value.length === 0
    ? undefined
    : t('dojo.article.editing', { names: names(others.value.map((person) => person.displayName)) }, others.value.length),
);

const languages = computed(() => (['es', 'en'] as const).map((value) => ({ value, label: t(`dojo.articles.language.${value}`) })));
const now = useNow();
/** What the bar says of the draft; also why it cannot be saved, or published, by whoever may. */
const status = computed(() => {
  if (heldByVideo.value) return t(videoMoving.value ? 'dojo.article.video.waitingNew' : 'dojo.article.video.failedNew');
  if (videoMoving.value && isEditor.value) return t('dojo.article.video.waiting');
  if (dirty.value) return t('dojo.article.unsaved');
  if (current.value !== undefined && !archived.value && !publishable.value) return t('dojo.article.unchangedSince', { date: formatRecentDateTime(current.value.updatedAt, now.value, locale.value) });
  return settled.value ? t('dojo.article.saved') : '';
});

/** What is written now, saved or not, as the customers would read it; of an archived article, what is saved. */
const reading = computed(() => {
  const { title, summary, text, topicIds, language } = archived.value ? saved.value : form.value;
  const videos = current.value === undefined ? [] : (writtenContent(current.value)?.videos ?? []);
  return { title, summary, text, topicIds, language, videos };
});
</script>

<template>
  <div
    ref="root"
    class="editor"
    data-part="article-editor"
  >
    <!-- What «Guardar borrador» submits: the fields stand outside it, so that no form of the text's own panels is ever inside another. -->
    <form
      :id="`${id}-form`"
      novalidate
      @submit.prevent="save"
    />
    <h1 class="sr-only">
      {{ current === undefined ? t('dojo.articles.add') : saved.title }}
    </h1>
    <EditorFrame
      :only="only"
      @narrow="narrow = $event"
    >
      <template #lead>
        <NuxtLink
          class="editor__back"
          data-part="back"
          to="/dojo"
        >
          {{ t('dojo.articles.title') }}
        </NuxtLink>
        <span
          v-if="context"
          class="editor__fact"
          data-part="context"
        >{{ context }}</span>
        <template v-if="current">
          <UiStateTag
            :state="ARTICLE_STATE_MARK[current.status]"
            :label="t(`dojo.articles.status.${current.status}`)"
            data-part="article-status"
          />
          <span
            v-if="current.status === 'PUBLISHED' && current.draft !== null"
            class="cfg-tag"
            data-part="article-pending"
          >{{ t('dojo.articles.pending') }}</span>
        </template>
        <span
          class="editor__fact"
          role="status"
          data-part="article-save-state"
        >{{ status }}</span>
      </template>
      <template #top>
        <ArticleViewSwitch
          v-if="switches && phone"
          v-model="view"
          :views="views"
        />
      </template>
      <template #actions>
        <ArticleViewSwitch
          v-if="switches && !phone"
          v-model="view"
          :views="views"
        />
        <UiMenu
          v-if="current !== undefined && !archived && (isEditor || discardable)"
          :label="t('dojo.article.more')"
          variant="icon"
          align="end"
          layer
          part="article-more"
        >
          <template #trigger>
            <UiIcon
              name="more"
              :size="20"
            />
          </template>
          <template #default="{ choose }">
            <div class="menu__items">
              <UiButton
                v-if="discardable"
                variant="quiet"
                data-part="article-discard"
                @click="choose(() => (asking = 'discard-draft'))"
              >
                {{ t('dojo.article.discard') }}
              </UiButton>
              <UiButton
                v-if="isEditor"
                variant="quiet"
                data-part="article-archive"
                @click="choose(() => void askToArchive())"
              >
                {{ t('dojo.article.archive') }}
              </UiButton>
            </div>
          </template>
        </UiMenu>
        <UiButton
          v-if="archived && isEditor"
          :busy="busy === 'restore'"
          data-part="article-restore"
          @click="apply('restore')"
        >
          {{ t('dojo.article.restore') }}
        </UiButton>
        <template v-if="!archived">
          <UiButton
            type="submit"
            :form="`${id}-form`"
            :variant="isEditor ? 'secondary' : 'action'"
            :busy="busy === 'save'"
            :disabled="(busy !== undefined && busy !== 'save') || heldByVideo"
            data-part="article-save"
          >
            {{ t('dojo.article.save') }}
          </UiButton>
          <UiButton
            v-if="isEditor"
            :busy="busy === 'publish'"
            :disabled="(busy !== undefined && busy !== 'publish') || videoMoving || heldByVideo"
            :blocked="current !== undefined && !publishable"
            data-part="article-publish"
            @click="publish"
          >
            {{ t('dojo.article.publish') }}
          </UiButton>
        </template>
      </template>
      <template #alert>
        <UiNotice
          v-if="formError"
          tone="error"
          data-part="article-error"
        >
          {{ formError }}
        </UiNotice>
      </template>

        <UiNotice
          v-if="editing && !archived"
          tone="info"
          data-part="article-editing"
        >
          {{ editing }} {{ t('dojo.article.editingHint') }}
        </UiNotice>
        <UiNotice
          v-if="movedOn"
          tone="warning"
          tabindex="-1"
          data-part="article-moved-on"
        >
          {{ t('dojo.article.conflict.updated') }}
        </UiNotice>
        <UiNotice
          v-if="conflict"
          tone="warning"
          :title="t('dojo.article.conflict.title')"
          tabindex="-1"
          data-part="article-conflict"
        >
          <p>{{ t('dojo.article.conflict.text') }} {{ lastEdit }}.</p>
          <p v-if="conflict.status === 'ARCHIVED'">
            {{ t('dojo.article.conflict.archived') }}
          </p>
          <details v-if="conflictContent">
            <summary>{{ t('dojo.article.conflict.see') }}</summary>
            <div class="editor__saved">
              <h2>{{ conflictContent.title }}</h2>
              <ArticleBody
                :content="conflictContent"
                :product-id="productId"
                :level="3"
              />
            </div>
          </details>
          <template #actions>
            <UiButton
              v-if="conflict.status !== 'ARCHIVED'"
              variant="secondary"
              data-part="article-keep-mine"
              @click="keepMine"
            >
              {{ t('dojo.article.conflict.keepMine') }}
            </UiButton>
            <UiButton
              variant="quiet"
              data-part="article-use-saved"
              @click="useSaved"
            >
              {{ t('dojo.article.conflict.useSaved') }}
            </UiButton>
          </template>
        </UiNotice>
      <ArticleSheet>
        <div
          v-if="!archived"
          v-show="view !== 'read'"
          data-part="article-written"
        >
          <span
            :id="`${id}-text`"
            class="sr-only"
          >{{ t('dojo.article.text') }}</span>
          <ArticleText
            :key="editorOpened"
            ref="field"
            :product-id="productId"
            :labelledby="`${id}-text`"
            :describedby="fieldError('text') ? `${id}-text-error` : undefined"
            :content="initialText"
            :invalid="fieldError('text') !== undefined"
            :actions="images"
            :videos="videos"
            :video-pending="videoState !== undefined"
            @change="onText"
            @video="bringVideo"
          >
            <template #heading>
              <SheetField
                v-model="form.title"
                kind="title"
                :label="t('dojo.article.title')"
                :error="fieldError('title')"
                :maxlength="MAX_ARTICLE_TITLE"
                :placeholder="t('dojo.article.titlePlaceholder')"
                required
                data-part="article-title"
                @keydown.enter.prevent="save"
              />
              <SheetField
                v-model="form.summary"
                kind="description"
                :label="t('dojo.article.summary')"
                :error="fieldError('summary')"
                :maxlength="MAX_ARTICLE_SUMMARY"
                :placeholder="t('dojo.article.summaryHint')"
                data-part="article-summary"
                @keydown.enter.prevent
              />
              <hr class="paper__line">
            </template>
            <template #foot>
              <UiNotice
                v-if="fieldError('text')"
                :id="`${id}-text-error`"
                tone="error"
                compact
                data-part="article-text-error"
              >
                {{ fieldError('text') }}
              </UiNotice>
              <ArticleVideoUpload
                v-if="videoState"
                v-model:title="videoTitle"
                :state="videoState"
                @cancel="cancelVideo"
                @retry="retryVideo"
              />
            </template>
          </ArticleText>
        </div>
        <div
          v-if="view === 'read' || archived"
          class="paper"
          :class="{ 'editor__read': !archived }"
          data-part="article-read"
        >
          <h2 class="paper__title">
            {{ reading.title }}
          </h2>
          <ArticleBody
            :content="reading"
            :product-id="productId"
            :level="3"
          />
        </div>
      </ArticleSheet>

      <template #side>
        <ArticleSide
          v-model="tab"
          :tabs="tabs"
        >
          <template #details>
            <ArticleValidity
              v-if="current?.review && !archived"
              :article="current"
              :review="current.review"
              :access="access"
              :product-name="productName"
              :agent-id="agentId"
              :actions="actions"
              :renew="renew"
              :change="changeReview"
            />
            <template v-if="!archived">
              <ArticleTopics
                v-model="form.topicIds"
                :topics="topics"
                :product-name="productName"
                :error="fieldError('topicIds')"
              />
              <UiSelect
                class="editor__language"
                :label="t('dojo.article.language')"
                :model-value="form.language"
                :options="languages"
                data-part="article-language"
                @update:model-value="form.language = $event === 'en' ? 'en' : 'es'"
              />
            </template>
            <ArticlePlaces
              :article="current"
              :access="access"
              :topics="topics"
              :product-name="productName"
            />
            <ArticleFacts
              v-if="current && archived"
              :article="current"
              :access="access"
              :topics="topics"
              content
              untagged
            />
          </template>
          <template #exam>
            <ExamCard
              v-if="current"
              :id="current.id"
            />
          </template>
          <template #activity>
            <template v-if="current">
              <ArticleFacts
                v-if="!archived"
                :article="current"
                :access="access"
                :topics="topics"
                untagged
              />
              <CompleterList
                v-if="isEditor && current.status !== 'DRAFT'"
                :id="current.id"
                kind="article"
                :contacts="contacts"
              />
              <ArticleVersions
                :article-id="current.id"
                :product-id="productId"
                :current="current.published?.number"
                :actions="actions"
              />
            </template>
          </template>
        </ArticleSide>
      </template>
    </EditorFrame>

    <ConfigDialog
      :open="completedBy > 0"
      :title="t('dojo.article.publishDialog.title')"
      :submit-label="t('dojo.article.publish')"
      :busy="busy === 'publish'"
      @submit="publishAnswered"
      @close="completedBy = 0"
    >
      <p data-part="article-publish-text">
        {{ t('dojo.article.publishDialog.text', { count: completedBy }, completedBy) }}
      </p>
      <div>
        <UiCheckbox
          v-model="matters"
          :label="t('dojo.article.publishDialog.matters')"
          data-part="article-matters"
        />
        <p class="cfg-muted">
          {{ t('dojo.article.publishDialog.mattersHint') }}
        </p>
      </div>
    </ConfigDialog>

    <ConfigDialog
      :open="asking === 'archive'"
      :title="t('dojo.article.archiveDialog.title', { title: saved.title })"
      :submit-label="t('dojo.article.archive')"
      :busy="busy === 'archive'"
      @submit="apply('archive')"
      @close="asking = undefined"
    >
      <p data-part="article-archive-text">
        <template v-if="current?.status === 'PUBLISHED'">
          {{ t('dojo.article.archiveDialog.published') }}
          <template v-if="inPaths.length > 0">
            {{ t('dojo.article.archiveDialog.paths', { count: inPaths.length, names: names(inPaths.map((title) => t('dojo.article.archiveDialog.path', { title }))) }, inPaths.length) }}
          </template>
        </template>
        {{ t('dojo.article.archiveDialog.text') }}
        <template v-if="dirty">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
    <ConfigDialog
      :open="asking === 'discard-draft'"
      :title="t('dojo.article.discardDialog.title')"
      :submit-label="t('dojo.article.discardDialog.submit')"
      :busy="busy === 'discard-draft'"
      @submit="apply('discard-draft')"
      @close="asking = undefined"
    >
      <p data-part="article-discard-text">
        {{ t('dojo.article.discardDialog.text') }}
        <template v-if="dirty">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.editor {
  min-width: 0;
}

.editor__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.editor__fact {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.editor__fact:empty {
  display: none;
}

/* The language on one line, its name at the start and its choice at the end. */
.editor__language.field {
  flex-flow: row wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

/* Read, the sheet stays where it is written: under the row of the tools, which are not there. */
@container editor-frame (min-width: 60rem) {
  .editor__read {
    margin-block-start: calc(var(--tap) + var(--space-4));
  }
}

/* The three actions of the foot of the narrowest phone, on one line. */
@media (max-width: 22rem) {
  .editor :deep([data-part='editor-actions'] :is([data-part='article-save'], [data-part='article-publish'])) {
    padding-inline: var(--space-2);
  }
}

.editor__saved {
  display: grid;
  gap: var(--space-2);
  max-height: 24rem;
  padding-block: var(--space-2);
  overflow-y: auto;
}

.editor__saved h2 {
  margin: 0;
  font-size: var(--text-md);
}

.editor summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
