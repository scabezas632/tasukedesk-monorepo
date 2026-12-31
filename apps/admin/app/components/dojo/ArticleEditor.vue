<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import { ARTICLE_LANGUAGES } from '@tasuke/sdk';
import type { Article, ArticleAudioHead, ArticleCaptionsHead, ArticleEditors, ArticleLanguage, ShownArticleVideo, Topic } from '@tasuke/sdk';
import { useDojoArticleTranslation } from '../../composables/useDojoArticleTranslation';
import { useArticleVideo } from '../../composables/useArticleVideo';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { useNow } from '../../composables/useNow';
import { usePolling } from '../../composables/usePolling';
import { articleAccessAllows } from '../../utils/article-access';
import { ARTICLE_STATE_MARK, articleForm, articleFormErrors, emptyArticleForm, MAX_ARTICLE_TOPICS, sameArticleForm, sameTranslationForm, sameWriting, translationForm, translationOf, writtenContent } from '../../utils/articles';
import type { ArticleAccess } from '../../utils/article-access';
import type { ArticleActions, ArticleChange, ArticleEditorView, ArticleForm, ArticleFormErrors, ArticleFormField, ArticleOutcome, ArticleRefusal, ArticleTab, TranslationForm } from '../../utils/articles';
import { formatDateTime, formatRecentDateTime } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { contentOfArticle } from '../../utils/article-text';
import { bodyReasonKey } from '../../utils/rich-text';
import type { RichTextState } from '../../utils/rich-text';
import { pushToast } from '../../utils/toasts';
import { videoLanguages } from '../../utils/video-languages';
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
import ArticleScreenFields from './ArticleScreenFields.vue';
import ArticleSheet from './ArticleSheet.vue';
import ArticleSide from './ArticleSide.vue';
import ArticleTopics from './ArticleTopics.vue';
import ArticleValidity from './ArticleValidity.vue';
import ArticleVersions from './ArticleVersions.vue';
import ArticleVideo from './ArticleVideo.vue';
import ArticleVideoCard from './ArticleVideoCard.vue';
import ArticleViewSwitch from './ArticleViewSwitch.vue';
import ArticleWriting from './ArticleWriting.vue';
import AudioRow from './AudioRow.vue';
import CaptionsRow from './CaptionsRow.vue';
import CompleterList from './CompleterList.vue';
import EditorFrame from './EditorFrame.vue';
import ExamCard from './ExamCard.vue';
import LanguageTabs from './LanguageTabs.vue';

/**
 * ADR-0170 §1, §9: writing an article. An author saves drafts; an editor also publishes, archives and restores. The customers keep reading what was published until the draft is.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's text unseen: when the article moved on, what was typed stays and the agent chooses between it and what
 * is saved. Who else has it open is only told, never locked. The editor holds the article from the moment it opens (`article` is read once) and tells its page what it became (`changed`).
 * `contacts`: whoever completed it is a contact this agent may open in Desk. `videos`: this installation keeps videos; `captionGenerator`: and has a service that
 * writes their subtitles (ADR-0179 §7).
 *
 * ADR-0179 §4: its one video is over the text, in a card of its own, and takes minutes to get here. The agent goes on writing and may save; what would leave it out waits: publishing, and
 * saving a new article, whose page gives way to another. Changing it changes the draft, as a word does.
 *
 * The article is written on the sheet the customer reads, and can be seen as they see it without leaving it (board «Editor-B»). `context`: the product, when it is not the one in use.
 *
 * ADR-0172 §1, §4: it may be written in another language too, chosen at the head of the text. Each language has its text, draft, publication and conflicts; all the rest is of the article.
 */
const props = defineProps<{ article?: Article | undefined; productId: string; productName: string; access: ArticleAccess; topics: readonly Topic[]; agentId?: string | undefined; contacts?: boolean; videos?: boolean; captionGenerator?: boolean; actions: ArticleActions; /** The topic a new article starts with; no change of the agent. */ topicId?: string | undefined; context?: string | undefined }>();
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

/** The language of the article is its original; the other one is its translation (ADR-0172 §1). */
const other = computed((): ArticleLanguage => ARTICLE_LANGUAGES.find(({ language }) => language !== form.value.language)?.language ?? 'en');
const translation = useDojoArticleTranslation(props.article, () => other.value);
const onOther = ref(false);
/** Its field is made the first time it is shown, and stays. */
const seen = ref(false);
const translating = computed(() => onOther.value && current.value !== undefined);
const shownLanguage = computed(() => (translating.value ? other.value : form.value.language));
const entry = computed(() => translationOf(current.value, other.value));
const originalPublished = computed(() => current.value?.published ?? null);
/** Changing the video answers what the API said of the one before. */
function putVideo(video: ShownArticleVideo | null): void {
  form.value.video = video;
  removedVideo.value = undefined;
  if (refusal.value?.field === 'video') refusal.value = undefined;
}
/** The one that was just taken out: getting another one here takes minutes. */
const removedVideo = shallowRef<ShownArticleVideo>();
function removeVideo(): void {
  const { video } = form.value;
  putVideo(null);
  removedVideo.value = video ?? undefined;
}
const { state: videoState, fileName: videoFile, moving: videoMoving, pending: videoPending, start: startVideo, retry: retryVideo, cancel: cancelVideo } = useArticleVideo(props.productId, props.actions, (video) => {
  putVideo(video);
  pushToast({ kind: 'success', message: t('dojo.article.video.arrived') });
});
/** ADR-0179 §6: the sound of the video in the other language, which is written and published with its text. Of a video that is not there any more it would never be heard. */
function putAudio(audio: ArticleAudioHead | null): void {
  translation.form.value.audio = audio;
  if (translation.refusal.value?.field === 'audio') translation.refusal.value = undefined;
}
const { state: audioState, fileName: audioFile, moving: audioMoving, pending: audioPending, start: startAudio, retry: retryAudio, cancel: cancelAudio } = useArticleVideo(props.productId, props.actions, ({ id: audioId }, picture) => {
  if (picture === undefined) return;
  putAudio({ id: audioId, videoId: picture.id });
  pushToast({ kind: 'success', message: t('dojo.article.audio.arrived') });
});
watch(() => form.value.video?.id, cancelAudio);
/** Why one dropped on the text is not taken now. */
const noVideo = computed(() => {
  if (translating.value) return t('dojo.article.video.elsewhere', { language: t(`dojo.languages.name.${form.value.language}`) });
  if (videoState.value !== undefined) return t('dojo.article.video.one');
  return form.value.video === null ? undefined : t('dojo.article.video.taken');
});
/** ADR-0179 §5: each language has its subtitles, and they are written and published with its text. */
function putCaptions(language: ArticleLanguage, captions: ArticleCaptionsHead | null): void {
  const [written, refused] = language === form.value.language ? [form, refusal] : [translation.form, translation.refusal];
  written.value.captions = captions;
  if (refused.value?.field === 'captions') refused.value = undefined;
}
/** The sound the translation has for the video there is: without one, nobody speaks its language there. */
const otherSound = computed(() => {
  const { audio } = translation.form.value;
  return audio && audio.videoId === form.value.video?.id ? audio.id : undefined;
});
const captioned = computed(() => [
  { language: form.value.language, title: form.value.title, captions: form.value.captions, heard: form.value.video?.id, error: fieldError('captions') },
  { language: other.value, title: translation.form.value.title || form.value.title, captions: translation.form.value.captions, heard: otherSound.value, error: translationError('captions') },
]);
/** What the video is previewed with: what is written now, saved or not; of an archived article, what is saved. */
const videoIn = computed(() => {
  const [original, translated] = archived.value ? [saved.value, translation.saved.value] : [form.value, translation.form.value];
  return videoLanguages(original.video, original, { ...translated, language: other.value }, shownLanguage.value);
});
/** What was made for the video there is, or is on its way: with another one nobody would see it. */
const videoLoses = computed(() => {
  const inWords = (languages: readonly ArticleLanguage[]): string => names(languages.map((language) => t(`dojo.languages.name.${language}`)));
  const captions = videoIn.value.captions.map(({ language }) => language);
  const audios = audioPending.value ? [other.value] : videoIn.value.audios.map(({ language }) => language);
  const things = [
    ...(captions.length === 0 ? [] : [t('dojo.article.video.replacing.captions', { languages: inWords(captions) })]),
    ...(audios.length === 0 ? [] : [t('dojo.article.video.replacing.audio', { languages: inWords(audios) })]),
  ];
  return things.length === 0 ? undefined : names(things);
});
/** Its card: where it can be added, and wherever there is one to see. */
type Written = { readonly videoPlace: HTMLElement | null };
const [written, translated] = [useTemplateRef<Written>('written'), useTemplateRef<Written>('translated')];
/** ADR-0181: the card is on the sheet that is written, between the summary and the text. It is one for both languages, so it is taken from one sheet to the other with all it holds. */
const videoPlace = computed(() => (translating.value ? translated.value : written.value)?.videoPlace ?? undefined);
const videoCard = computed(() => view.value === 'write' && !archived.value && (form.value.video !== null || videoState.value !== undefined || (props.videos === true && !translating.value)));
const unsaved = computed(() => dirty.value || translation.dirty.value || videoPending.value || audioPending.value);
/** The page of a new article is left when it is saved: a video that is not here yet would be lost. */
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
function onText(state: RichTextState): void {
  if (opening) {
    opening = false;
    if (form.value.text === saved.value.text) saved.value.text = state.markdown;
  }
  form.value.text = state.markdown;
  tooLong.value = state.over;
}

const localErrors = ref<ArticleFormErrors>({});
const refusal = ref<ArticleRefusal>();
const conflict = shallowRef<Article>();
const movedOn = ref(false);
const settled = ref(false);
type Doing = 'save' | 'publish' | 'withdraw' | 'confirm' | 'discard-translation' | ArticleChange;
const busy = ref<Doing>();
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
  removedVideo.value = undefined;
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
/**
 * ADR-0172 §4: an article read after a change of a translation. The original takes what is new in it only when nothing typed there would be lost: until then it stays as the agent read it, so
 * that its next save finds what somebody else wrote instead of going over it.
 */
function refresh(read: Article): void {
  const before = current.value;
  if (before === undefined || sameWriting(read, before)) current.value = read;
  else if (dirty.value) current.value = { ...read, status: before.status, draft: before.draft, published: before.published };
  else return adopt(read);
  emit('changed', current.value);
}

const isEditor = computed(() => articleAccessAllows(props.access, 'EDITOR'));
const archived = computed(() => current.value?.status === 'ARCHIVED');
watch(archived, (now) => {
  if (!now) return;
  cancelVideo();
  cancelAudio();
});
const hasDraft = computed(() => current.value === undefined || current.value.draft !== null);
const publishable = computed(() => dirty.value || (current.value !== undefined && hasDraft.value));
const discardable = computed(() => (translating.value ? (entry.value?.draft ?? null) !== null : current.value?.status === 'PUBLISHED' && current.value.draft !== null));
const translationPublishable = computed(() => translation.dirty.value || (entry.value?.draft ?? null) !== null);
const withdrawable = computed(() => translating.value && isEditor.value && (entry.value?.published ?? null) !== null);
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
for (const coming of [videoState, audioState])
  watch(
    () => coming.value?.failure,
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
  if (fields.some((wrong) => wrong !== 'topicIds' && !wrong.startsWith('screen.'))) view.value = 'write';
  else if (fields.length > 0) {
    tab.value = 'details';
    if (narrow.value) view.value = 'details';
  }
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-language="${shownLanguage.value}"] [aria-invalid="true"], [data-language="${shownLanguage.value}"][data-invalid="true"], [data-part="article-video-card"][data-invalid="true"], [data-part="editor-side"] [data-invalid="true"], [data-part="editor-side"] [aria-invalid="true"]`)?.focus());
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
/** ADR-0189: each half of a screen says what is wrong with it. */
const screenReasons = (field: ArticleFormField): string | undefined => (field === 'screen.name' ? 'screen.reasons.name' : field === 'screen.url' ? 'screen.reasons.url' : undefined);
function fieldError(field: ArticleFormField): string | undefined {
  const reason = localErrors.value[field] ?? (refusal.value?.field === field ? refusal.value.reason : undefined);
  if (field === 'text' && tooLong.value && reason === undefined && Object.keys(localErrors.value).length > 0) return t('dojo.article.reasons.TOO_LONG');
  if (reason === undefined) return refusal.value?.field === field ? said(refusal.value.code) : undefined;
  const own = field === 'topicIds' ? 'topicsReasons' : field === 'video' ? 'videoReasons' : field === 'captions' ? 'captions.reasons' : screenReasons(field);
  const key = own !== undefined ? `dojo.article.${own}.${reason}` : bodyReasonKey(reason, 'dojo.article.reasons', (candidate) => te(candidate));
  return key !== undefined && te(key) ? t(key, { max: MAX_ARTICLE_TOPICS }) : said(refusal.value?.code ?? 'INVALID_ARTICLE');
}
const originalErrors = computed(() => ({ title: fieldError('title'), summary: fieldError('summary'), text: fieldError('text') }));
function translationError(field: 'title' | 'summary' | 'text' | 'captions' | 'audio' | 'screen.name' | 'screen.url'): string | undefined {
  const { errors, refusal: refused, tooLong: over } = translation;
  const reason = errors.value[field] ?? (refused.value?.field === field ? refused.value.reason : undefined);
  if (field === 'text' && over.value && reason === undefined && Object.keys(errors.value).length > 0) return t('dojo.article.reasons.TOO_LONG');
  if (reason === undefined) return refused.value?.field === field ? said(refused.value.code) : undefined;
  const own = field === 'captions' || field === 'audio' ? `${field}.reasons` : screenReasons(field);
  const key = own !== undefined ? `dojo.article.${own}.${reason}` : bodyReasonKey(reason, 'dojo.article.reasons', (candidate) => te(candidate));
  return key !== undefined && te(key) ? t(key) : said(refused.value?.code ?? 'INVALID_ARTICLE');
}
const translationErrors = computed(() => ({ title: translationError('title'), summary: translationError('summary'), text: translationError('text') }));
/** ADR-0189: the screen that the language on screen names, and what is wrong with it. */
const screen = computed({
  get: () => (translating.value ? translation.form.value : form.value).screen,
  set: (value) => void ((translating.value ? translation.form.value : form.value).screen = value),
});
const screenErrors = computed(() => {
  const errorOf = translating.value ? translationError : fieldError;
  return { name: errorOf('screen.name'), url: errorOf('screen.url') };
});
const formError = computed(() => {
  const errors = translating.value ? translation.errors.value : localErrors.value;
  const refused = translating.value ? translation.refusal.value : refusal.value;
  if (Object.keys(errors).length > 0) return t('dojo.article.fixErrors');
  return refused === undefined || refused.field !== undefined ? undefined : said(refused.code);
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
  current.value = { ...before, version, draft: { ...sent, audio: null, videos: sent.video === null ? [] : [{ id: sent.video.id, duration: sent.video.duration }] } };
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
async function doing(what: Doing, work: () => Promise<void>): Promise<void> {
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
  const [seenConflict, moved] = translating.value ? [translation.conflict.value, translation.movedOn.value] : [conflict.value, movedOn.value];
  if (seenConflict === undefined && !moved) return;
  if (only.value === 'side') view.value = 'write';
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="article-conflict"], [data-part="article-moved-on"]')?.focus());
}
const saveOriginal = (): Promise<void> =>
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
    translation.follow(read);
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
const publishOriginal = (): Promise<void> =>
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
    await (translating.value ? publishTranslated(matters.value) : publishSaved(matters.value));
    completedBy.value = 0;
  });

/** Reads the article again and puts in each language what it has now; a failure leaves what is on screen, which the next change is checked against. */
async function reread(articleId: string): Promise<Article | undefined> {
  try {
    const read = await props.actions.read(articleId);
    refresh(read);
    return read;
  } catch {
    return undefined;
  }
}
/** The API refused a change of the translation: when that language moved on, what is saved is read, beside what was typed or in its place. */
async function translationRefused(outcome: ArticleRefusal): Promise<void> {
  const articleId = current.value?.id;
  if (outcome.code !== 'CONCURRENT_MODIFICATION' || articleId === undefined) {
    translation.refusal.value = outcome;
    if (outcome.field !== undefined) showWrong([outcome.field]);
    return;
  }
  try {
    const latest = await props.actions.read(articleId);
    if (translation.dirty.value) {
      translation.conflict.value = latest;
      return;
    }
    refresh(latest);
    translation.adopt(latest);
    translation.movedOn.value = true;
  } catch (error) {
    translation.refusal.value = { code: problemCode(error) };
  }
}
function checksTranslation(publishing: boolean): boolean {
  translation.forget();
  translation.errors.value = articleFormErrors({ ...translation.form.value, topicIds: [], language: other.value, video: null }, { publishing, hasTopics: false });
  const wrong = Object.keys(translation.errors.value);
  if (wrong.length === 0 && !translation.tooLong.value) return true;
  showWrong(translation.tooLong.value ? [...wrong, 'text'] : wrong);
  return false;
}
/** Sends the draft of the translation; whether it is saved. */
async function sendTranslation(): Promise<boolean> {
  const articleId = current.value?.id;
  if (articleId === undefined) return false;
  const sent = { ...translation.form.value };
  const outcome = await props.actions.saveTranslation(articleId, other.value, translation.version.value, sent);
  if (!outcome.ok) {
    await translationRefused(outcome);
    return false;
  }
  translation.version.value = outcome.version;
  translation.saved.value = sent;
  translation.settled.value = true;
  await reread(articleId);
  return true;
}
const saveTranslated = (): Promise<void> =>
  doing('save', async () => {
    if (checksTranslation(false)) await sendTranslation();
  });
/** A change of the saved translation, which moves the version it is written over. */
async function changeTranslated(call: (articleId: string, at: number) => Promise<ArticleOutcome<{ readonly version: number }>>, done: string): Promise<boolean> {
  const articleId = current.value?.id;
  if (articleId === undefined) return false;
  translation.forget();
  const outcome = await call(articleId, translation.version.value);
  if (!outcome.ok) {
    await translationRefused(outcome);
    return false;
  }
  translation.version.value = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.article.translation.done.${done}`) });
  return true;
}
async function publishTranslated(changeMatters: boolean): Promise<void> {
  if (translation.dirty.value && !(await sendTranslation())) return;
  const original = originalPublished.value?.number;
  if (original === undefined) return;
  const language = other.value;
  const published = await changeTranslated((articleId, at) => props.actions.publishTranslation(articleId, language, { expectedVersion: at, original, ...(changeMatters ? { changeMatters } : {}) }), 'publish');
  if (!published || current.value === undefined) return;
  const read = await reread(current.value.id);
  if (read !== undefined) translation.follow(read);
}
/** ADR-0172 §5: the first publication of a translation asks nothing of whoever completed the article, so it asks nothing of the agent. */
const publishTranslation = (): Promise<void> =>
  doing('publish', async () => {
    if (originalPublished.value === null || !checksTranslation(true) || current.value === undefined) return;
    if ((entry.value?.published ?? null) !== null) {
      try {
        completedBy.value = await props.actions.completedBy(current.value.id);
      } catch (error) {
        translation.refusal.value = { code: problemCode(error) };
        return;
      }
      matters.value = false;
      if (completedBy.value > 0) return;
    }
    await publishTranslated(false);
  });
const save = (): Promise<void> => (translating.value ? saveTranslated() : saveOriginal());
const publish = (): Promise<void> => (translating.value ? publishTranslation() : publishOriginal());
/** «Sigue al día»: what changed in the original leaves this language as it is. */
const confirmTranslation = (): Promise<void> =>
  doing('confirm', async () => {
    const original = originalPublished.value?.number;
    if (original === undefined) return;
    const language = other.value;
    if (!(await changeTranslated((articleId, at) => props.actions.confirmTranslation(articleId, language, at, original), 'confirm')) || current.value === undefined) return;
    const read = await reread(current.value.id);
    if (read !== undefined) translation.follow(read);
  });
const discardTranslation = (): Promise<void> =>
  doing('discard-translation', async () => {
    const language = other.value;
    const done = await changeTranslated((articleId, at) => props.actions.discardTranslation(articleId, language, at), 'discard');
    asking.value = undefined;
    if (!done || current.value === undefined) return;
    const read = await reread(current.value.id);
    if (read !== undefined) translation.adopt(read);
  });
const withdrawTranslation = (): Promise<void> =>
  doing('withdraw', async () => {
    const language = other.value;
    const done = await changeTranslated((articleId, at) => props.actions.withdrawTranslation(articleId, language, at), 'withdraw');
    asking.value = undefined;
    if (!done || current.value === undefined) return;
    const read = await reread(current.value.id);
    if (read === undefined) return;
    // What was typed stays: withdrawing was ours, so it is what it is written over now.
    if (translation.dirty.value) translation.saved.value = translation.written(read);
    else translation.adopt(read);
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

const asking = ref<'archive' | 'discard-draft' | 'discard-translation' | 'withdraw'>();
/** ADR-0170 §5: the courses the customers stop seeing it in. One that cannot be read is not said: archiving does not wait for it. */
const inCourses = shallowRef<readonly string[]>([]);
async function askToArchive(): Promise<void> {
  asking.value = 'archive';
  inCourses.value = [];
  if (current.value?.status !== 'PUBLISHED') return;
  const read = await props.actions.read(current.value.id).catch(() => undefined);
  inCourses.value = read?.places?.courses.map((course) => course.title) ?? [];
}
const names = (list: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(list);
const apply = (what: ArticleChange): Promise<void> =>
  doing(what, async () => {
    const articleId = current.value?.id;
    if (articleId === undefined) return;
    forget();
    const changed = await change(articleId, what, (at) => props.actions.change(articleId, what, at));
    asking.value = undefined;
    if (!changed) return;
    await show(articleId);
    // Archiving takes every language away, what was typed in them too (the question says so).
    if ((what === 'archive' || what === 'restore') && current.value !== undefined) translation.adopt(current.value);
  });

function useSaved(): void {
  const latest = translating.value ? translation.conflict.value : conflict.value;
  if (latest === undefined) return;
  if (!translating.value) {
    adopt(latest);
    translation.follow(latest);
    return;
  }
  refresh(latest);
  translation.adopt(latest);
}
async function keepMine(): Promise<void> {
  if (translating.value) {
    const theirs = translation.conflict.value;
    if (theirs === undefined) return;
    refresh(theirs);
    translation.version.value = theirs.version;
    translation.saved.value = translation.written(theirs);
    await saveTranslated();
    return;
  }
  const latest = conflict.value;
  if (latest === undefined) return;
  current.value = latest;
  version = latest.version;
  await saveOriginal();
}
const shownConflict = computed(() => (translating.value ? translation.conflict.value : conflict.value));
const shownMovedOn = computed(() => (translating.value ? translation.movedOn.value : movedOn.value));
const conflictContent = computed(() => {
  const latest = shownConflict.value;
  if (latest === undefined) return undefined;
  if (!translating.value) return writtenContent(latest);
  const theirs = translationOf(latest, other.value);
  const content = theirs?.draft ?? theirs?.published?.content;
  return content === undefined ? undefined : { ...content, language: other.value, video: null };
});
const lastEdit = computed(() => {
  if (shownConflict.value === undefined) return '';
  const { updatedAt, updatedBy } = shownConflict.value;
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
});

/** ADR-0170 §1: the agent has the article open to edit it; the API forgets it a minute after the last word. */
const PRESENCE_MS = 20_000;
const others = shallowRef<ArticleEditors['others']>([]);
async function announce(): Promise<void> {
  if (current.value === undefined || archived.value) return;
  const language = translating.value ? other.value : undefined;
  const found = await (language === undefined ? props.actions.announce(current.value.id) : props.actions.announce(current.value.id, language));
  if (language === (translating.value ? other.value : undefined)) others.value = found; // an answer about the other language is dropped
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
  if (translating.value && audioMoving.value && isEditor.value) return t('dojo.article.audio.waiting');
  if (translating.value) {
    if (translation.dirty.value) return t('dojo.article.unsaved');
    const published = entry.value?.published;
    if (published && !entry.value?.draft && !archived.value) return t('dojo.article.unchangedSince', { date: formatRecentDateTime(published.publishedAt, now.value, locale.value) });
    return translation.settled.value ? t('dojo.article.saved') : '';
  }
  if (dirty.value) return t('dojo.article.unsaved');
  if (current.value !== undefined && !archived.value && !publishable.value) return t('dojo.article.unchangedSince', { date: formatRecentDateTime(current.value.updatedAt, now.value, locale.value) });
  return settled.value ? t('dojo.article.saved') : '';
});

/** What is written now, saved or not, as the customers would read it; of an archived article, what is saved. The video is the same in every language. */
const reading = computed(() => {
  const original = archived.value ? saved.value : form.value;
  if (!translating.value) return original;
  return { ...(archived.value ? translation.saved.value : translation.form.value), language: other.value, video: original.video };
});

// ADR-0172 §1: the other language, at the head of the text.
watch(translating, (now) => {
  if (now) seen.value = true;
  others.value = [];
  void announce();
});
const choose = (language: ArticleLanguage): void => void (onOther.value = language !== form.value.language);
const marks = computed(() => {
  const found = entry.value;
  const mark = (): { text: string; warns?: boolean } | undefined => {
    if (translation.dirty.value && !translating.value) return { text: t('dojo.article.unsaved') };
    if (found === undefined) return { text: t('dojo.languages.missing') };
    if (found.outdated) return { text: t('dojo.languages.outdated'), warns: true };
    if (found.published === null) return { text: t('dojo.articles.status.DRAFT') };
    return found.draft === null ? undefined : { text: t('dojo.articles.pending') };
  };
  const said = mark();
  // What is of the article, as its topics, is saved with the original: it says so while another language is on screen.
  return { ...(translating.value && dirty.value ? { [form.value.language]: { text: t('dojo.article.unsaved') } } : {}), ...(said === undefined ? {} : { [other.value]: said }) };
});
/** «Copiar el original», offered while nothing is written in this language. */
/** The words of the original alone: the subtitles and the sound of a language are never those of another (ADR-0179 §5). */
const wordsOf = (content?: ArticleForm): TranslationForm => ({ ...translationForm(content), captions: translation.form.value.captions, audio: translation.form.value.audio });
const originalWords = computed(() => wordsOf(form.value));
const emptyWords = computed(() => wordsOf());
const copyable = computed(() => sameTranslationForm(translation.form.value, emptyWords.value) && !sameTranslationForm(originalWords.value, emptyWords.value));
const copyOriginal = (): void => translation.fill(originalWords.value);
/** ADR-0172 §1: the original language stays while there is another one, written or being written. */
const languageFixed = computed(() => (current.value?.translations.length ?? 0) > 0 || translation.dirty.value || audioPending.value);
const discardText = computed(() => (translating.value ? t(`dojo.article.translation.${entry.value?.published ? 'discardPublished' : 'discardNew'}`) : t('dojo.article.discardDialog.text')));
const otherName = computed(() => t(`dojo.languages.name.${other.value}`));
/** ADR-0172 §4: each language has its own state and is published on its own, so the bar names the one on screen once there is more than one. */
const named = computed(() => (languageFixed.value || translating.value ? t(`dojo.languages.name.${shownLanguage.value}`) : undefined));
const bar = computed(() => {
  const status = current.value?.status ?? 'DRAFT';
  if (named.value === undefined || status === 'ARCHIVED') return { status, label: t(`dojo.articles.status.${status}`) };
  const own = !translating.value ? status : (entry.value?.published ?? null) === null ? 'DRAFT' : 'PUBLISHED';
  return { status: own, label: t(`dojo.article.languageStatus.${translating.value && entry.value === undefined ? 'missing' : own}`, { language: named.value }) };
});
const publishLabel = computed(() => (named.value === undefined ? t('dojo.article.publish') : t('dojo.article.publishIn', { language: named.value })));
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
            :state="ARTICLE_STATE_MARK[bar.status]"
            :label="bar.label"
            data-part="article-status"
          />
          <span
            v-if="translating ? Boolean(entry?.published && entry.draft) : current.status === 'PUBLISHED' && current.draft !== null"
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
                @click="choose(() => (asking = translating ? 'discard-translation' : 'discard-draft'))"
              >
                {{ t('dojo.article.discard') }}
              </UiButton>
              <UiButton
                v-if="withdrawable"
                variant="quiet"
                data-part="article-withdraw"
                @click="choose(() => (asking = 'withdraw'))"
              >
                {{ t('dojo.article.translation.withdrawDialog.title', { language: otherName }) }}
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
            <!-- The language makes «Publicar» longer: on a phone this one leaves it the room, and is still read whole. -->
            <span :class="{ 'editor__save-whole': named !== undefined }">{{ t('dojo.article.save') }}</span>
            <span
              v-if="named !== undefined"
              class="editor__save-short"
              aria-hidden="true"
            >{{ t('common.save') }}</span>
          </UiButton>
          <UiButton
            v-if="isEditor"
            :busy="busy === 'publish'"
            :disabled="(busy !== undefined && busy !== 'publish') || videoMoving || (translating && audioMoving) || heldByVideo"
            :blocked="translating ? originalPublished === null || !translationPublishable : current !== undefined && !publishable"
            :blocked-reason="translating && originalPublished === null ? t('dojo.article.translation.originalFirst') : undefined"
            data-part="article-publish"
            @click="publish"
          >
            {{ publishLabel }}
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

        <LanguageTabs
          v-if="current"
          :model-value="shownLanguage"
          :original="form.language"
          :marks="marks"
          @update:model-value="choose"
        />
        <UiNotice
          v-if="editing && !archived"
          tone="info"
          data-part="article-editing"
        >
          {{ editing }} {{ t('dojo.article.editingHint') }}
        </UiNotice>
        <UiNotice
          v-if="shownMovedOn"
          tone="warning"
          tabindex="-1"
          data-part="article-moved-on"
        >
          {{ t('dojo.article.conflict.updated') }}
        </UiNotice>
        <UiNotice
          v-if="shownConflict"
          tone="warning"
          :title="t('dojo.article.conflict.title')"
          tabindex="-1"
          data-part="article-conflict"
        >
          <p>{{ t('dojo.article.conflict.text') }} {{ lastEdit }}.</p>
          <p v-if="shownConflict.status === 'ARCHIVED'">
            {{ t('dojo.article.conflict.archived') }}
          </p>
          <details v-if="conflictContent">
            <summary>{{ t('dojo.article.conflict.see') }}</summary>
            <div
              class="editor__saved"
              :lang="conflictContent.language"
            >
              <h2>{{ conflictContent.title }}</h2>
              <ArticleBody
                :content="conflictContent"
                :product-id="productId"
                :level="3"
              >
                <ArticleVideo
                  v-if="conflictContent.video"
                  :key="conflictContent.video.id"
                  :product-id="productId"
                  :video="conflictContent.video"
                  :title="conflictContent.title"
                />
              </ArticleBody>
            </div>
          </details>
          <template #actions>
            <UiButton
              v-if="shownConflict.status !== 'ARCHIVED'"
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
        <UiNotice
          v-if="translating && entry?.outdated && !archived"
          tone="warning"
          data-part="article-outdated"
        >
          <p>{{ t('dojo.article.translation.outdated') }}</p>
          <details v-if="originalPublished">
            <summary>{{ t('dojo.article.translation.seeOriginal') }}</summary>
            <div
              class="editor__saved"
              :lang="originalPublished.content.language"
            >
              <h2>{{ originalPublished.content.title }}</h2>
              <ArticleBody
                :content="originalPublished.content"
                :product-id="productId"
                :level="3"
              />
            </div>
          </details>
          <template
            v-if="isEditor"
            #actions
          >
            <UiButton
              variant="secondary"
              :busy="busy === 'confirm'"
              :disabled="busy !== undefined && busy !== 'confirm'"
              data-part="article-confirm"
              @click="confirmTranslation"
            >
              {{ t('dojo.languages.confirm') }}
            </UiButton>
          </template>
        </UiNotice>
        <div v-if="translating && !archived && copyable">
          <UiButton
            variant="secondary"
            data-part="article-copy-original"
            @click="copyOriginal"
          >
            {{ t('dojo.article.translation.copyOriginal') }}
          </UiButton>
        </div>
      <ArticleSheet>
        <template v-if="!archived">
          <ArticleWriting
            v-show="view !== 'read' && !translating"
            ref="written"
            :language="form.language"
            :product-id="productId"
            :title="form.title"
            :summary="form.summary"
            :content="initialText"
            :revision="editorOpened"
            :errors="originalErrors"
            :actions="images"
            :videos="videos"
            :no-video="noVideo"
            @update:title="form.title = $event"
            @update:summary="form.summary = $event"
            @change="onText"
            @video="startVideo"
            @save="save"
          />
          <ArticleWriting
            v-if="seen"
            ref="translated"
            v-show="view !== 'read' && translating"
            :language="other"
            :product-id="productId"
            :title="translation.form.value.title"
            :summary="translation.form.value.summary"
            :content="translation.initialText.value"
            :revision="translation.editorKey.value"
            :errors="translationErrors"
            :actions="images"
            :videos="videos"
            :no-video="noVideo"
            @update:title="translation.form.value.title = $event"
            @update:summary="translation.form.value.summary = $event"
            @change="translation.onText"
            @video="startVideo"
            @save="save"
          />
        </template>
        <div
          v-if="view === 'read' || archived"
          class="paper"
          :class="{ 'editor__read': !archived }"
          data-part="article-read"
        >
          <p
            v-if="translating && archived && !entry"
            class="cfg-muted"
          >
            {{ t('dojo.article.translation.none', { language: otherName }) }}
          </p>
          <template v-else>
            <h2
              class="paper__title"
              :lang="reading.language"
            >
              {{ reading.title }}
            </h2>
            <ArticleBody
              :content="reading"
              :product-id="productId"
              :level="3"
            >
              <ArticleVideo
                v-if="reading.video"
                :key="reading.video.id"
                class="paper__video"
                :product-id="productId"
                :video="reading.video"
                :title="reading.title"
                :languages="videoIn"
              />
            </ArticleBody>
          </template>
        </div>
        <Teleport
          :to="videoPlace"
          :disabled="videoPlace === undefined"
        >
          <ArticleVideoCard
            v-if="videoCard"
            :product-id="productId"
            :video="form.video"
            :title="form.title"
            :state="videoState"
            :file-name="videoFile"
            :keeps="videos === true"
            :language="form.language"
            :locked="translating"
            :removed="removedVideo !== undefined"
            :languages="videoIn"
            :loses="videoLoses"
            :error="fieldError('video')"
            @choose="startVideo"
            @cancel="cancelVideo"
            @retry="retryVideo"
            @remove="removeVideo"
            @restore="putVideo(removedVideo ?? null)"
          >
            <template v-if="form.video">
              <AudioRow
                v-if="seen"
                v-show="translating"
                :video="form.video"
                :language="other"
                :original="form.language"
                :audio="translation.form.value.audio"
                :state="audioState"
                :file-name="audioFile"
                :keeps="videos === true"
                :error="translationError('audio')"
                @choose="startAudio($event, form.video)"
                @cancel="cancelAudio"
                @retry="retryAudio"
                @change="putAudio"
              />
              <template
                v-for="one in captioned"
                :key="one.language"
              >
                <CaptionsRow
                  v-if="one.language === form.language || seen"
                  v-show="one.language === shownLanguage"
                  :product-id="productId"
                  :video="form.video"
                  :title="one.title"
                  :language="one.language"
                  :captions="one.captions"
                  :heard="one.heard"
                  :generator="captionGenerator"
                  :actions="actions"
                  :error="one.error"
                  @change="putCaptions(one.language, $event)"
                />
              </template>
            </template>
          </ArticleVideoCard>
        </Teleport>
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
              <ArticleScreenFields
                v-model="screen"
                :language="current?.translations.length ? shownLanguage : undefined"
                :errors="screenErrors"
              />
              <div>
                <UiSelect
                  class="editor__language"
                  :label="t('dojo.article.language')"
                  :model-value="form.language"
                  :options="languages"
                  :disabled="languageFixed"
                  :described-by="languageFixed ? `${id}-language-fixed` : undefined"
                  data-part="article-language"
                  @update:model-value="form.language = $event === 'en' ? 'en' : 'es'"
                />
                <p
                  v-if="languageFixed"
                  :id="`${id}-language-fixed`"
                  class="cfg-muted editor__fixed"
                  data-part="article-language-fixed"
                >
                  {{ t('dojo.article.translation.languageFixed') }}
                </p>
              </div>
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
                :translated="current.translations.flatMap(({ published }) => (published ? [published.number] : []))"
                :languages="current.translations.length > 0"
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
      :submit-label="publishLabel"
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
          <template v-if="inCourses.length > 0">
            {{ t('dojo.article.archiveDialog.courses', { count: inCourses.length, names: names(inCourses.map((title) => t('dojo.article.archiveDialog.course', { title }))) }, inCourses.length) }}
          </template>
        </template>
        {{ t('dojo.article.archiveDialog.text') }}
        <template v-if="dirty || translation.dirty.value">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
    <ConfigDialog
      :open="asking === 'withdraw'"
      :title="t('dojo.article.translation.withdrawDialog.title', { language: otherName })"
      :submit-label="t('dojo.article.translation.withdraw')"
      :busy="busy === 'withdraw'"
      @submit="withdrawTranslation"
      @close="asking = undefined"
    >
      <p data-part="article-withdraw-text">
        {{ t('dojo.article.translation.withdrawDialog.text') }}
      </p>
    </ConfigDialog>
    <ConfigDialog
      :open="asking === 'discard-draft' || asking === 'discard-translation'"
      :title="t('dojo.article.discardDialog.title')"
      :submit-label="t('dojo.article.discardDialog.submit')"
      :busy="busy === 'discard-draft' || busy === 'discard-translation'"
      @submit="asking === 'discard-translation' ? discardTranslation() : apply('discard-draft')"
      @close="asking = undefined"
    >
      <p data-part="article-discard-text">
        {{ discardText }}
        <template v-if="translating ? translation.dirty.value : dirty">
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

.editor__fixed {
  margin-block: var(--space-2) 0;
}

/* Read, the sheet stays where it is written: under the row of the tools, which are not there. */
@container editor-frame (min-width: 60rem) {
  .editor__read {
    margin-block-start: calc(var(--tap) + var(--space-4));
  }
}

.editor__save-short {
  display: none;
}

/* The three actions of the foot of a phone, on one line. */
@media (max-width: 47.99rem) {
  .editor__save-whole {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .editor__save-short {
    display: inline;
  }
}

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
