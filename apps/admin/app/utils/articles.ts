import type {
  ArticleAudioHead,
  Article,
  ArticleCaptions,
  ArticleCaptionsHead,
  ArticleContent,
  ArticleEditors,
  ArticleLanguage,
  ArticlePerson,
  ArticleReview,
  ArticleVideo,
  ArticleVersionList,
  ArticleVideoVersionQuality,
  CaptionCue,
  CaptionGeneration,
  ChosenArticleVideo,
  CompleterList,
  KnowledgeAuthorList,
  PublishedArticle,
  StartArticleVideoRequest,
  TemporaryAddress,
  VideoCaptionGeneration,
} from '@tasuke/sdk';
import type { ConfigState } from '../components/ui/UiStateTag.vue';
import { problemCode, problemField, problemQuestion, problemReason } from './problem';

/** The articles of Dojo (ADR-0170 §1, §9): what a form holds and checks, and the calls through the BFF. The API judges the rest. */
export type ArticleStatus = Article['status'];

/** What puts the academy in a page of a product (ADR-0170 §8). It is a value of the texts that name it: a message holds no HTML. */
export const ACADEMY_TAG = '<tasuke-academy>';

// The limits of the API, written again: the panel only imports the SDK.
export const MAX_ACADEMY_NAME = 80;
export const MAX_ACADEMY_URL = 500;
export const MAX_ARTICLE_TITLE = 120;
export const MAX_ARTICLE_SUMMARY = 300;
export const MAX_ARTICLE_TEXT = 50_000;
export const MAX_ARTICLE_TOPICS = 20;
export const MAX_SCREEN_NAME = 40;
export const MAX_SCREEN_URL = 500;
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const ARTICLE_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** Whether a page may be linked: a whole `https` address, with no user or password. The academy of the product (ADR-0170 §8), and the screen an article explains (ADR-0189). */
export function isAcademyUrl(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, username, password } = new URL(text);
  return protocol === 'https:' && username === '' && password === '';
}

/** The mark of each state (DESIGN.md, the Word-And-Mark State Rule): published is on, a draft is off, an archived one is out of use. */
export const ARTICLE_STATE_MARK: Readonly<Record<ArticleStatus, ConfigState>> = { PUBLISHED: 'on', DRAFT: 'off', ARCHIVED: 'unavailable' };

/** What an agent writes of an article, with the video over its text (ADR-0179 §1) and its subtitles in the language of the article (§5); what the API adds for older clients (`videos`) is not, nor the sound of a translation. */
type WrittenArticle = Omit<ArticleContent, 'videos' | 'audio'>;
export type ArticleForm = { -readonly [K in keyof WrittenArticle]: WrittenArticle[K] };
/** What a refusal may name; the sound is of a translation, and of a screen it is its name or its address (ADR-0189). */
export type ArticleFormField = Exclude<keyof ArticleForm, 'screen'> | 'audio' | 'screen.name' | 'screen.url';
export const ARTICLE_FORM_FIELDS: readonly ArticleFormField[] = ['title', 'summary', 'text', 'topicIds', 'language', 'video', 'captions', 'audio', 'screen.name', 'screen.url'];

export const emptyArticleForm = (language: string): ArticleForm => ({ title: '', summary: '', text: '', topicIds: [], language: language.startsWith('en') ? 'en' : 'es', video: null, captions: null, screen: null });
/** What is written of an article: its draft, or what is published when there are no changes. */
export const writtenContent = (article: Pick<Article, 'draft' | 'published'>): ArticleContent | undefined => article.draft ?? article.published?.content;
export const articleForm = ({ title, summary, text, topicIds, language, video, captions, screen }: WrittenArticle): ArticleForm => ({ title, summary, text, topicIds: [...topicIds], language, video, captions, screen });

/** ADR-0172 §1: what each language says of an article, the screen it names (ADR-0189), and the subtitles and the sound its video has in it (ADR-0179 §5, §6); its topics and the rest are of the article. */
type Words = Pick<ArticleForm, 'title' | 'summary' | 'text' | 'captions' | 'screen'>;
export type TranslationForm = Words & { audio: ArticleAudioHead | null };
export const translationForm = (content?: Words & { readonly audio?: ArticleAudioHead | null }): TranslationForm => ({
  title: content?.title ?? '',
  summary: content?.summary ?? '',
  text: content?.text ?? '',
  captions: content?.captions ?? null,
  audio: content?.audio ?? null,
  screen: content?.screen ?? null,
});
const sameScreen = (a: ArticleForm['screen'], b: ArticleForm['screen']): boolean => a?.name === b?.name && a?.url === b?.url;
export const sameTranslationForm = (a: TranslationForm, b: TranslationForm): boolean =>
  a.title === b.title && a.summary === b.summary && a.text === b.text && a.captions?.id === b.captions?.id && a.audio?.id === b.audio?.id && sameScreen(a.screen, b.screen);
export const translationOf = (article: Pick<Article, 'translations'> | undefined, language: ArticleLanguage): Article['translations'][number] | undefined => article?.translations.find((translation) => translation.language === language);

const sameTopics = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
const sameVideo = (a: ArticleForm['video'], b: ArticleForm['video']): boolean => a?.id === b?.id && a?.coverId === b?.coverId;
export const sameArticleForm = (a: ArticleForm, b: ArticleForm): boolean =>
  a.title === b.title && a.summary === b.summary && a.text === b.text && a.language === b.language && sameTopics(a.topicIds, b.topicIds) && sameVideo(a.video, b.video) && a.captions?.id === b.captions?.id && sameScreen(a.screen, b.screen);

type Written = Pick<Article, 'status' | 'draft' | 'published'>;
/** Whether nobody wrote, published or archived anything from one read of an article to the other: only who is in charge, or the day of its review, may be another (ADR-0170 §3). */
export function sameWriting(a: Written, b: Written): boolean {
  const [before, after] = [writtenContent(a), writtenContent(b)];
  if (a.status !== b.status || a.published?.number !== b.published?.number || (a.draft === null) !== (b.draft === null)) return false;
  return before !== undefined && after !== undefined && sameArticleForm(articleForm(before), articleForm(after));
}

/** The days an editor may choose for a review, as the API counts them: from tomorrow to two years ahead, in UTC. */
export function reviewDays(now: number): { readonly first: string; readonly last: string } {
  const today = new Date(now);
  const last = new Date(Date.UTC(today.getUTCFullYear() + 2, today.getUTCMonth(), today.getUTCDate()));
  if (last.getUTCMonth() !== today.getUTCMonth()) last.setUTCDate(0); // February 29th
  return { first: new Date(now + 24 * 60 * 60 * 1000).toISOString().slice(0, 10), last: last.toISOString().slice(0, 10) };
}

/** ADR-0170 §3: it is time to look at the article again, or it was. */
export const needsReview = (review: ArticleReview | null): boolean => review?.state === 'DUE' || review?.state === 'OVERDUE';

/** A reason of the API (`REQUIRED`, `TOO_LONG`, `INVALID`), found here first so that the agent need not wait for it. */
export type ArticleFormErrors = Partial<Record<ArticleFormField, 'REQUIRED' | 'TOO_LONG' | 'INVALID'>>;
const length = (text: string): number => [...text.trim()].length;
/** ADR-0189: a screen has a name and an address, or there is none. */
function screenErrors({ name, url }: NonNullable<ArticleForm['screen']>): ArticleFormErrors {
  const [named, addressed] = [length(name), length(url)];
  if (named === 0 && addressed === 0) return {};
  const ofUrl = addressed === 0 ? 'REQUIRED' : addressed > MAX_SCREEN_URL ? 'TOO_LONG' : isAcademyUrl(url.trim()) ? undefined : 'INVALID';
  return { ...(named === 0 ? { 'screen.name': 'REQUIRED' } : named > MAX_SCREEN_NAME ? { 'screen.name': 'TOO_LONG' } : {}), ...(ofUrl === undefined ? {} : { 'screen.url': ofUrl }) };
}
/** A draft needs a title; publishing needs a summary, a text and, where the product has topics to choose, one of them. */
export function articleFormErrors(form: ArticleForm, options: { readonly publishing: boolean; readonly hasTopics: boolean }): ArticleFormErrors {
  const errors: ArticleFormErrors = form.screen === null ? {} : screenErrors(form.screen);
  if (length(form.title) === 0) errors.title = 'REQUIRED';
  else if (length(form.title) > MAX_ARTICLE_TITLE) errors.title = 'TOO_LONG';
  if (length(form.summary) > MAX_ARTICLE_SUMMARY) errors.summary = 'TOO_LONG';
  if (length(form.text) > MAX_ARTICLE_TEXT) errors.text = 'TOO_LONG';
  if (form.topicIds.length > MAX_ARTICLE_TOPICS) errors.topicIds = 'TOO_LONG';
  if (!options.publishing) return errors;
  if (length(form.summary) === 0) errors.summary = 'REQUIRED';
  if (length(form.text) === 0) errors.text = 'REQUIRED';
  if (options.hasTopics && form.topicIds.length === 0) errors.topicIds = 'REQUIRED';
  return errors;
}

/** Why the API refused a change: its code and, when a field of the form is to blame, which one and what is wrong with it. */
export interface FormRefusal<F extends string> {
  readonly code: string;
  readonly field?: F;
  readonly reason?: string;
  /** Which question of an exam it is about, from 1. */
  readonly question?: number;
}
export type FormOutcome<T extends object, F extends string> = ({ readonly ok: true } & T) | ({ readonly ok: false } & FormRefusal<F>);
export type ArticleRefusal = FormRefusal<ArticleFormField>;
export type ArticleOutcome<T extends object = object> = FormOutcome<T, ArticleFormField>;

/** Waits for a change that was sent: a refusal is an answer, never a rejection, and names its field when it is one of the form (`fields`). */
export async function attemptChange<T extends object, F extends string>(call: Promise<unknown>, fields: readonly F[]): Promise<FormOutcome<T, F>> {
  try {
    return { ok: true, ...((await call) as T) };
  } catch (error) {
    const [named, reason, question] = [problemField(error), problemReason(error), problemQuestion(error)];
    const field = fields.find((name) => name === named);
    return { ok: false, code: problemCode(error), ...(field === undefined ? {} : { field }), ...(reason === undefined ? {} : { reason }), ...(question === undefined ? {} : { question }) };
  }
}

/** Where an image of a product's articles is read; the API decides who reads it. */
export const articleImageUrl = (productId: string, imageId: string): string => `/api/knowledge/products/${encodeURIComponent(productId)}/images/${encodeURIComponent(imageId)}`;
/** Where the versions of a video of a product's articles are asked for, each with the address it is watched at. */
export const articleVideoUrl = (productId: string, videoId: string): string => `/api/knowledge/products/${encodeURIComponent(productId)}/videos/${encodeURIComponent(videoId)}`;
const captionGenerationUrl = (productId: string, videoId: string): string => `${articleVideoUrl(productId, videoId)}/caption-generation`;
/** Where what some subtitles of a video say is read. */
export const articleCaptionsUrl = (productId: string, videoId: string, captionsId: string): string => `${articleVideoUrl(productId, videoId)}/captions/${encodeURIComponent(captionsId)}`;

/** An image for the articles of the product, or for its courses; what the API would refuse by its size or type is refused before it travels. */
export async function uploadArticleImage(api: KnowledgeApi, productId: string, file: File, types: readonly string[] = ARTICLE_IMAGE_TYPES): Promise<ArticleOutcome<{ readonly id: string }>> {
  if (!types.includes(file.type)) return { ok: false, code: 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' };
  if (file.size > MAX_ARTICLE_IMAGE_BYTES) return { ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' };
  const body = new FormData();
  body.append('file', file, 'image'); // the name of the file stays here: the API has no use for it
  return attemptChange(api(`/api/knowledge/products/${encodeURIComponent(productId)}/images`, { method: 'POST', body }), ARTICLE_FORM_FIELDS);
}

/** What changes the state of an article, publishing it apart: that has its own mark. */
export type ArticleChange = 'archive' | 'restore' | 'discard-draft';
export type KnowledgeApi = (url: string, options?: { method: string; body?: unknown }) => Promise<unknown>;
const urlOf = (id: string): string => `/api/knowledge/articles/${encodeURIComponent(id)}`;
const translationUrl = (id: string, language: ArticleLanguage, step: string): string => `${urlOf(id)}/translations/${language}/${step}`;

/** What the API knows of the video, of the subtitles and of the sound is not sent: only which ones they are. */
const sentWords = ({ captions, audio, ...form }: TranslationForm): Omit<TranslationForm, 'captions' | 'audio'> & { readonly captions: string | null; readonly audio: string | null } => ({
  ...form,
  captions: captions?.id ?? null,
  audio: audio?.id ?? null,
});
const sentForm = ({ video, captions, ...form }: ArticleForm): Omit<ArticleForm, 'video' | 'captions'> & { readonly video: ChosenArticleVideo | null; readonly captions: string | null } => ({
  ...form,
  video: video === null ? null : { id: video.id, coverId: video.coverId },
  captions: captions?.id ?? null,
});

/** The articles through the BFF; a refusal of a change is an answer, never a rejection. The reads reject, as every read of the panel does. */
export function articleActions(api: KnowledgeApi) {
  const attempt = <T extends object>(call: Promise<unknown>): Promise<ArticleOutcome<T>> => attemptChange(call, ARTICLE_FORM_FIELDS);
  return {
    read: async (id: string): Promise<Article> => (await api(urlOf(id))) as Article,
    versions: async (id: string): Promise<ArticleVersionList['items']> => ((await api(`${urlOf(id)}/versions`)) as ArticleVersionList).items,
    version: async (id: string, number: number): Promise<PublishedArticle> => (await api(`${urlOf(id)}/versions/${number}`)) as PublishedArticle,
    create: (productId: string, form: ArticleForm) => attempt<{ readonly id: string; readonly version: number }>(api('/api/knowledge/articles', { method: 'POST', body: { productId, ...sentForm(form) } })),
    saveDraft: (id: string, expectedVersion: number, form: ArticleForm) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/draft`, { method: 'PUT', body: { ...sentForm(form), expectedVersion } })),
    /** ADR-0170 §5: `changeMatters` tells whoever had completed it that it changed since. */
    publish: (id: string, expectedVersion: number, changeMatters: boolean) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/publish`, { method: 'POST', body: { expectedVersion, ...(changeMatters ? { changeMatters } : {}) } })),
    change: (id: string, change: ArticleChange, expectedVersion: number) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/${change}`, { method: 'POST', body: { expectedVersion } })),
    /** ADR-0170 §3, «Sigue vigente»: six months more for what the customers read. */
    renew: (id: string, expectedVersion: number) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/renew`, { method: 'POST', body: { expectedVersion } })),
    changeReview: (id: string, expectedVersion: number, review: { readonly ownerId: string; readonly reviewOn: string | null }) =>
      attempt<{ readonly version: number }>(api(`${urlOf(id)}/review`, { method: 'PUT', body: { ...review, expectedVersion } })),
    /** ADR-0172 §4: each language has its draft and its publication; `original` is the publication of the original that was on screen. */
    saveTranslation: (id: string, language: ArticleLanguage, expectedVersion: number, form: TranslationForm) =>
      attempt<{ readonly version: number }>(api(translationUrl(id, language, 'draft'), { method: 'PUT', body: { ...sentWords(form), expectedVersion } })),
    publishTranslation: (id: string, language: ArticleLanguage, { changeMatters, ...body }: { readonly expectedVersion: number; readonly original: number; readonly changeMatters?: boolean }) =>
      attempt<{ readonly version: number }>(api(translationUrl(id, language, 'publish'), { method: 'POST', body: { ...body, ...(changeMatters ? { changeMatters } : {}) } })),
    discardTranslation: (id: string, language: ArticleLanguage, expectedVersion: number) => attempt<{ readonly version: number }>(api(translationUrl(id, language, 'discard-draft'), { method: 'POST', body: { expectedVersion } })),
    withdrawTranslation: (id: string, language: ArticleLanguage, expectedVersion: number) => attempt<{ readonly version: number }>(api(translationUrl(id, language, 'withdraw'), { method: 'POST', body: { expectedVersion } })),
    /** «Sigue al día»: what changed in the original leaves this language as it is. */
    confirmTranslation: (id: string, language: ArticleLanguage, expectedVersion: number, original: number) =>
      attempt<{ readonly version: number }>(api(translationUrl(id, language, 'confirm'), { method: 'POST', body: { expectedVersion, original } })),
    /** How many people completed it. */
    completedBy: async (id: string): Promise<number> => ((await api(`${urlOf(id)}/completions?limit=1`)) as CompleterList).total,
    /** Who may be in charge of an article of the product. */
    authors: async (productId: string): Promise<ArticlePerson[]> => ((await api(`/api/knowledge/products/${encodeURIComponent(productId)}/authors`)) as KnowledgeAuthorList).items,
    uploadImage: (productId: string, file: File) => uploadArticleImage(api, productId, file),
    /** The versions of one, each with an address it is read at for a while. */
    watchVideo: async (productId: string, videoId: string): Promise<ArticleVideo> => (await api(articleVideoUrl(productId, videoId))) as ArticleVideo,
    /** ADR-0170 §1: a video for the articles of the product goes straight to where the installation keeps them: it is announced, each version asks where it goes, and at the end the API looks at what arrived. */
    startVideo: (productId: string, video: StartArticleVideoRequest) => attempt<{ readonly id: string }>(api(`/api/knowledge/products/${encodeURIComponent(productId)}/videos`, { method: 'POST', body: video })),
    videoAddress: (productId: string, videoId: string, quality: ArticleVideoVersionQuality) => attempt<TemporaryAddress>(api(`${articleVideoUrl(productId, videoId)}/uploads`, { method: 'POST', body: { quality } })),
    completeVideo: (productId: string, videoId: string) => attempt(api(`${articleVideoUrl(productId, videoId)}/completion`, { method: 'POST' })),
    /** ADR-0179 §5: subtitles never change: the ones with a line corrected are others. */
    addCaptions: (productId: string, videoId: string, cues: readonly CaptionCue[]) => attempt<ArticleCaptionsHead>(api(`${articleVideoUrl(productId, videoId)}/captions`, { method: 'POST', body: { cues } })),
    readCaptions: async (productId: string, videoId: string, captionsId: string): Promise<CaptionCue[]> =>
      ((await api(articleCaptionsUrl(productId, videoId, captionsId))) as ArticleCaptions).cues,
    /** ADR-0179 §7: the subtitles a service writes for a video, or `null` when none are on their way nor waiting. */
    captionGeneration: async (productId: string, videoId: string): Promise<CaptionGeneration | null> => ((await api(captionGenerationUrl(productId, videoId))) as VideoCaptionGeneration).generation,
    generateCaptions: (productId: string, videoId: string, language: ArticleLanguage) => attempt<CaptionGeneration>(api(captionGenerationUrl(productId, videoId), { method: 'POST', body: { language } })),
    discardCaptionGeneration: (productId: string, videoId: string) => attempt(api(captionGenerationUrl(productId, videoId), { method: 'DELETE' })),
    /** Who else is editing. A failure says nobody: the notice is a courtesy, never a reason to stop writing. */
    announce: async (id: string, language?: ArticleLanguage): Promise<ArticleEditors['others']> => {
      try {
        // ADR-0172 §4: without a language it is the original; who writes another one is not in the way.
        return ((await api(`${urlOf(id)}/editing${language === undefined ? '' : `?language=${language}`}`, { method: 'PUT' })) as ArticleEditors).others;
      } catch {
        return [];
      }
    },
    leave: async (id: string): Promise<void> => {
      await attempt(api(`${urlOf(id)}/editing`, { method: 'DELETE' })); // whoever closes the page is forgotten in a minute anyway
    },
  };
}
export type ArticleActions = ReturnType<typeof articleActions>;

/** DESIGN.md, «An editor of Dojo»: what of an article is in sight (what is written, what the customer reads, its details where they have no room at the side), and the tabs beside it. */
export type ArticleEditorView = 'write' | 'read' | 'details';
export type ArticleTab = 'details' | 'exam' | 'activity';
