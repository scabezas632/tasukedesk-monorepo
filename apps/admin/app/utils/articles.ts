import type {
  Article,
  ArticleContent,
  ArticleEditors,
  ArticleListItem,
  ArticlePerson,
  ArticleReview,
  ArticleVersionList,
  ArticleVideoVersionQuality,
  CompleterList,
  KnowledgeAuthorList,
  LearningPathList,
  PublishedArticle,
  StartArticleVideoRequest,
  TemporaryAddress,
  Topic,
} from '@tasuke/sdk';
import type { ConfigState } from '../components/ui/UiStateTag.vue';
import { problemCode, problemField, problemQuestion, problemReason } from './problem';
import { nameMatches, topicSubtree } from './topic-tree';

/** The articles of Dojo (ADR-0170 §1, §9): what a form holds and checks, what the list shows, and the calls through the BFF. The API judges the rest. */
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
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const ARTICLE_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

/** ADR-0170 §8: whether a reply may link that page as the academy of the product: a whole `https` address, with no user or password. */
export function isAcademyUrl(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, username, password } = new URL(text);
  return protocol === 'https:' && username === '' && password === '';
}

/** The mark of each state (DESIGN.md, the Word-And-Mark State Rule): published is on, a draft is off, an archived one is out of use. */
export const ARTICLE_STATE_MARK: Readonly<Record<ArticleStatus, ConfigState>> = { PUBLISHED: 'on', DRAFT: 'off', ARCHIVED: 'unavailable' };

/** What an agent writes of an article; what the API adds when it is read (how long its videos last) is not. */
type WrittenArticle = Omit<ArticleContent, 'videos'>;
export type ArticleForm = { -readonly [K in keyof WrittenArticle]: WrittenArticle[K] };
export type ArticleFormField = keyof ArticleForm;
export const ARTICLE_FORM_FIELDS: readonly ArticleFormField[] = ['title', 'summary', 'text', 'topicIds', 'language'];

export const emptyArticleForm = (language: string): ArticleForm => ({ title: '', summary: '', text: '', topicIds: [], language: language.startsWith('en') ? 'en' : 'es' });
/** What is written of an article: its draft, or what is published when there are no changes. */
export const writtenContent = (article: Pick<Article, 'draft' | 'published'>): ArticleContent | undefined => article.draft ?? article.published?.content;
export const articleForm = ({ title, summary, text, topicIds, language }: WrittenArticle): ArticleForm => ({ title, summary, text, topicIds: [...topicIds], language });

const sameTopics = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
export const sameArticleForm = (a: ArticleForm, b: ArticleForm): boolean => a.title === b.title && a.summary === b.summary && a.text === b.text && a.language === b.language && sameTopics(a.topicIds, b.topicIds);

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

/** A reason of the API (`REQUIRED`, `TOO_LONG`), found here first so that the agent need not wait for it. */
export type ArticleFormErrors = Partial<Record<ArticleFormField, 'REQUIRED' | 'TOO_LONG'>>;
const length = (text: string): number => [...text.trim()].length;
/** A draft needs a title; publishing needs a summary, a text and, where the product has topics to choose, one of them. */
export function articleFormErrors(form: ArticleForm, options: { readonly publishing: boolean; readonly hasTopics: boolean }): ArticleFormErrors {
  const errors: ArticleFormErrors = {};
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

/** What the list is asked to show: `CURRENT` is everything but the archived ones, and `REVIEW` the published ones whose review is near or passed. */
export const ARTICLE_STATES = ['CURRENT', 'DRAFT', 'PUBLISHED', 'REVIEW', 'ARCHIVED'] as const;
export type ArticleStateFilter = (typeof ARTICLE_STATES)[number];
export interface ArticleFilters {
  readonly query: string;
  readonly state: ArticleStateFilter;
  /** A topic takes its subtopics with it; empty for any. */
  readonly topicId: string;
  /** The person in charge, by id; `NO_OWNER` for the articles of nobody, empty for any. */
  readonly ownerId: string;
}
export const NO_OWNER = 'NONE';
export const EVERY_ARTICLE: ArticleFilters = { query: '', state: 'CURRENT', topicId: '', ownerId: '' };
const inState = (article: ArticleListItem, state: ArticleStateFilter): boolean => {
  if (state === 'CURRENT') return article.status !== 'ARCHIVED';
  return state === 'REVIEW' ? needsReview(article.review) : article.status === state;
};
const ofOwner = ({ review }: ArticleListItem, ownerId: string): boolean => ownerId === '' || (review !== null && (ownerId === NO_OWNER ? review.owner === null : review.owner?.agentId === ownerId));

/** Everybody in charge of an article of the list, by name. */
export const articleOwners = (articles: readonly ArticleListItem[]): ArticlePerson[] =>
  [...new Map(articles.flatMap(({ review }) => (review?.owner ? [[review.owner.agentId, review.owner] as const] : []))).values()].sort((a, b) => a.displayName.localeCompare(b.displayName));

/** The articles asked for, in the order of the API; those to review, the most overdue first. */
export function shownArticles(articles: readonly ArticleListItem[], topics: readonly Topic[], filters: ArticleFilters): ArticleListItem[] {
  const wanted = filters.topicId === '' ? undefined : new Set(topicSubtree(topics, filters.topicId));
  const shown = articles.filter(
    (article) =>
      inState(article, filters.state) &&
      ofOwner(article, filters.ownerId) &&
      nameMatches(article.title, filters.query) &&
      (wanted === undefined || article.topicIds.some((id) => wanted.has(id))),
  );
  return filters.state === 'REVIEW' ? shown.sort((a, b) => (a.review?.on ?? '').localeCompare(b.review?.on ?? '')) : shown;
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

/** What changes the state of an article, publishing it apart: that has its own mark. */
export type ArticleChange = 'archive' | 'restore' | 'discard-draft';
export type KnowledgeApi = (url: string, options?: { method: string; body?: unknown }) => Promise<unknown>;
const urlOf = (id: string): string => `/api/knowledge/articles/${encodeURIComponent(id)}`;

/** The articles through the BFF; a refusal of a change is an answer, never a rejection. The reads reject, as every read of the panel does. */
export function articleActions(api: KnowledgeApi) {
  const attempt = <T extends object>(call: Promise<unknown>): Promise<ArticleOutcome<T>> => attemptChange(call, ARTICLE_FORM_FIELDS);
  return {
    read: async (id: string): Promise<Article> => (await api(urlOf(id))) as Article,
    versions: async (id: string): Promise<ArticleVersionList['items']> => ((await api(`${urlOf(id)}/versions`)) as ArticleVersionList).items,
    version: async (id: string, number: number): Promise<PublishedArticle> => (await api(`${urlOf(id)}/versions/${number}`)) as PublishedArticle,
    create: (productId: string, form: ArticleForm) => attempt<{ readonly id: string; readonly version: number }>(api('/api/knowledge/articles', { method: 'POST', body: { productId, ...form } })),
    saveDraft: (id: string, expectedVersion: number, form: ArticleForm) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/draft`, { method: 'PUT', body: { ...form, expectedVersion } })),
    /** ADR-0170 §5: `changeMatters` tells whoever had completed it that it changed since. */
    publish: (id: string, expectedVersion: number, changeMatters: boolean) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/publish`, { method: 'POST', body: { expectedVersion, ...(changeMatters ? { changeMatters } : {}) } })),
    change: (id: string, change: ArticleChange, expectedVersion: number) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/${change}`, { method: 'POST', body: { expectedVersion } })),
    /** ADR-0170 §3, «Sigue vigente»: six months more for what the customers read. */
    renew: (id: string, expectedVersion: number) => attempt<{ readonly version: number }>(api(`${urlOf(id)}/renew`, { method: 'POST', body: { expectedVersion } })),
    changeReview: (id: string, expectedVersion: number, review: { readonly ownerId: string; readonly reviewOn: string | null }) =>
      attempt<{ readonly version: number }>(api(`${urlOf(id)}/review`, { method: 'PUT', body: { ...review, expectedVersion } })),
    /** How many people completed it. */
    completedBy: async (id: string): Promise<number> => ((await api(`${urlOf(id)}/completions?limit=1`)) as CompleterList).total,
    /** The titles of the learning paths of its product it is in, archived ones apart. */
    pathsOf: async (productId: string, id: string): Promise<string[]> => {
      const { items } = (await api(`/api/knowledge/learning-paths?productId=${encodeURIComponent(productId)}`)) as LearningPathList;
      return items.filter(({ status, articleIds }) => status === 'PUBLISHED' && articleIds.includes(id)).map(({ title }) => title);
    },
    /** Who may be in charge of an article of the product. */
    authors: async (productId: string): Promise<ArticlePerson[]> => ((await api(`/api/knowledge/products/${encodeURIComponent(productId)}/authors`)) as KnowledgeAuthorList).items,
    /** An image for the articles of the product; what the API would refuse by its size or type is refused before it travels. */
    uploadImage: async (productId: string, file: File): Promise<ArticleOutcome<{ readonly id: string }>> => {
      if (!ARTICLE_IMAGE_TYPES.includes(file.type)) return { ok: false, code: 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' };
      if (file.size > MAX_ARTICLE_IMAGE_BYTES) return { ok: false, code: 'ARTICLE_IMAGE_TOO_LARGE' };
      const body = new FormData();
      body.append('file', file, 'image'); // the name of the file stays here: the API has no use for it
      return attempt(api(`/api/knowledge/products/${encodeURIComponent(productId)}/images`, { method: 'POST', body }));
    },
    /** ADR-0170 §1: a video for the articles of the product goes straight to where the installation keeps them: it is announced, each version asks where it goes, and at the end the API looks at what arrived. */
    startVideo: (productId: string, video: StartArticleVideoRequest) => attempt<{ readonly id: string }>(api(`/api/knowledge/products/${encodeURIComponent(productId)}/videos`, { method: 'POST', body: video })),
    videoAddress: (productId: string, videoId: string, quality: ArticleVideoVersionQuality) => attempt<TemporaryAddress>(api(`${articleVideoUrl(productId, videoId)}/uploads`, { method: 'POST', body: { quality } })),
    completeVideo: (productId: string, videoId: string) => attempt(api(`${articleVideoUrl(productId, videoId)}/completion`, { method: 'POST' })),
    /** Who else is editing. A failure says nobody: the notice is a courtesy, never a reason to stop writing. */
    announce: async (id: string): Promise<ArticleEditors['others']> => {
      try {
        return ((await api(`${urlOf(id)}/editing`, { method: 'PUT' })) as ArticleEditors).others;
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
