import { articleImagesOf, articleWriteRejectionOf, parseArticleMarkdown } from '@tasuke/contracts/article-markdown';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ArticleFileKind } from './article-file.js';
import { isReviewDay, REVIEW_MONTHS, reviewDayAfter } from './article-review.js';
import type { ReviewDay } from './article-review.js';
import { parseScreen } from './article-screen.js';
import type { ArticleScreen } from './article-screen.js';
import { copyTranslation, sameTranslation } from './article-translation.js';
import type { ArticleTranslation, TranslationContent, TranslationDraft } from './article-translation.js';
import { ArticleArchivedError, ArticleNotArchivedError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from './article.errors.js';
import type { ArticleField, ArticleFieldReason } from './article.errors.js';
import type { CompletableArticle } from './learning-progress.js';
import { parseLine } from './text-line.js';

/** ADR-0170 §1. Customers read an article only while it is `PUBLISHED`. */
export const ArticleStatus = {
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ArticleStatus = (typeof ArticleStatus)[keyof typeof ArticleStatus];

/** The languages Tasuke Desk speaks to a customer in: those of the widget. */
export const ARTICLE_LANGUAGES = ['es', 'en'] as const;
export type ArticleLanguage = (typeof ARTICLE_LANGUAGES)[number];

// Bounds ADR-0170 does not fix: a title fits one line of a suggestion, a summary the two under it, and a text the transcript of half an hour of video, which is pasted in it.
export const MAX_ARTICLE_TITLE = 120;
export const MAX_ARTICLE_SUMMARY = 300;
export const MAX_ARTICLE_TEXT = 50_000;
export const MAX_ARTICLE_TOPICS = 20;
/** The images one text shows, each counted once. */
export const MAX_ARTICLE_IMAGES = 50;
/** The articles one product keeps, archived ones included: so a list needs no pages, and suggesting can read the published ones of the product at once. */
export const MAX_ARTICLES = 1000;

export const ARTICLE_CREATED = 'knowledge.article-created';
export const ARTICLE_UPDATED = 'knowledge.article-updated';
export const ARTICLE_DRAFT_DISCARDED = 'knowledge.article-draft-discarded';
export const ARTICLE_PUBLISHED = 'knowledge.article-published';
export const ARTICLE_ARCHIVED = 'knowledge.article-archived';
export const ARTICLE_RESTORED = 'knowledge.article-restored';
export const ARTICLE_RENEWED = 'knowledge.article-renewed';
export const ARTICLE_REVIEW_CHANGED = 'knowledge.article-review-changed';
// ADR-0172 §4: what happens to one language of it, which each of them names.
export const ARTICLE_TRANSLATION_UPDATED = 'knowledge.article-translation-updated';
export const ARTICLE_TRANSLATION_DRAFT_DISCARDED = 'knowledge.article-translation-draft-discarded';
export const ARTICLE_TRANSLATION_PUBLISHED = 'knowledge.article-translation-published';
export const ARTICLE_TRANSLATION_CONFIRMED = 'knowledge.article-translation-confirmed';
export const ARTICLE_TRANSLATION_WITHDRAWN = 'knowledge.article-translation-withdrawn';

/** ADR-0179 §1, §3: the one video of an article, which is shown above its text, and the image of the product that is its cover, if it has one. */
export interface ShownVideo {
  readonly id: string;
  readonly coverId: string | null;
}

/** What an author writes. Never in an event, a log or the audit trail. */
export interface ArticleContent {
  readonly title: string;
  readonly summary: string;
  /** Markdown of the subset of the articles (ADR-0170 §1): that of the messages (ADR-0087 §2) with tables, callouts, and images of the product. */
  readonly text: string;
  readonly topicIds: readonly string[];
  readonly language: ArticleLanguage;
  /** The same in every language of the article. */
  readonly video: ShownVideo | null;
  /** ADR-0179 §5: the subtitles of its video in the language of this content. They may be of a video it had before, and then nobody is shown them. */
  readonly captionsId: string | null;
  /** ADR-0179 §6: its video heard in the language of this content, which is another video with the same picture. Always `null` in the original, whose sound is that of the video. As with the subtitles, it may be of a video it had before. */
  readonly audioId: string | null;
  /** ADR-0189: the screen of the product that it explains, as this language names it. */
  readonly screen: ArticleScreen | null;
}

/** What is asked to be saved. Without saying anything of the video, of its subtitles or of the screen, they stay as they were. */
export type ArticleDraft = Omit<ArticleContent, 'video' | 'captionsId' | 'audioId' | 'screen'> & {
  readonly video?: ShownVideo | null | undefined;
  readonly captionsId?: string | null | undefined;
  readonly screen?: ArticleScreen | null | undefined;
};

/** A content as the customers read it, or read it once. `number` counts the publications of the article from 1. */
export interface PublishedArticle {
  readonly number: number;
  readonly content: ArticleContent;
  readonly publishedAt: Date;
  readonly publishedBy: string | null;
}

/** ADR-0170 §3: who answers for an article, and the day they look at it again. */
export interface ArticleReview {
  readonly ownerId: string;
  /** `null` while the customers do not read it. */
  readonly reviewOn: ReviewDay | null;
}

export interface ArticleSnapshot {
  id: string;
  version: number;
  productId: string;
  status: ArticleStatus;
  /** What is written and not published: always there while the customers do not read the article, and `null` when what they read has no changes pending. */
  draft: ArticleContent | null;
  /** What the customers read: there if, and only if, the article is `PUBLISHED`. */
  published: PublishedArticle | null;
  /** The number of its last publication, 0 for none: archiving it does not start the count again. */
  lastNumber: number;
  /** ADR-0170 §5: its last publication with a change that matters to who had completed it, 0 for none. Whoever completed an earlier one is told that it changed since. */
  mattersSince: number;
  /** ADR-0172 §1: what it says in other languages. `draft`, `published` and `mattersSince` are of the original one. */
  translations: readonly ArticleTranslation[];
  /** The version that the last change of anything but a translation made. */
  changedIn: number;
  /** The version that the last discard of a whole translation made, 0 for none: whoever was writing it does not bring it back without knowing (ADR-0172 §4). */
  discardedIn: number;
  /** ADR-0170 §3: the person in charge, whoever wrote it first unless an editor names another. They may have left since: who reads it asks whether they still write in the product. */
  ownerId: string | null;
  /** There if, and only if, the article is `PUBLISHED`. */
  reviewOn: ReviewDay | null;
  createdAt: Date;
  createdBy: string | null;
  /** The last time a person changed the article, and who. */
  updatedAt: Date;
  updatedBy: string | null;
}

const invalid = (field: ArticleField, reason: ArticleFieldReason): Result<never, InvalidArticleError> => Err(new InvalidArticleError(field, reason));

function parseTopicIds(raw: readonly string[]): Result<string[], InvalidArticleError> {
  const topicIds: string[] = [];
  for (const value of raw) {
    const topicId = canonicalUuid(value);
    if (topicId === undefined) return invalid('topicIds', 'INVALID');
    if (!topicIds.includes(topicId)) topicIds.push(topicId);
  }
  return topicIds.length > MAX_ARTICLE_TOPICS ? invalid('topicIds', 'TOO_LONG') : Ok(topicIds);
}

function parseText(raw: string): Result<string, InvalidArticleError> {
  if (raw.trim() === '') return Ok('');
  if (characterCount(raw) > MAX_ARTICLE_TEXT) return invalid('text', 'TOO_LONG');
  const parsed = parseArticleMarkdown(raw);
  if (!parsed.ok) return invalid('text', parsed.reason);
  const rejection = articleWriteRejectionOf(parsed.document);
  if (rejection !== undefined) return invalid('text', rejection);
  return articleImagesOf(parsed.document).length > MAX_ARTICLE_IMAGES ? invalid('text', 'TOO_MANY_IMAGES') : Ok(raw);
}

function parseVideo(raw: ShownVideo | null): Result<ShownVideo | null, InvalidArticleError> {
  if (raw === null) return Ok(null);
  const [id, coverId] = [canonicalUuid(raw.id), raw.coverId === null ? null : canonicalUuid(raw.coverId)];
  return id === undefined || coverId === undefined ? invalid('video', 'INVALID') : Ok({ id, coverId });
}

/** The files a content shows, by kind. */
export type ArticleFileIds = Readonly<Record<ArticleFileKind, readonly string[]>>;

/** The files a content shows, each once: the images of its text in reading order and the cover of its video, that video as each language hears it, and its subtitles. A stored text was checked when it was written, so one that does not parse is a broken store: a fault. */
export function articleFileIdsOf({ text, video = null, captionsId = null, audioId = null }: Pick<ArticleContent, 'text'> & Partial<Pick<ArticleContent, 'video' | 'captionsId' | 'audioId'>>): ArticleFileIds {
  const parsed = parseArticleMarkdown(text);
  if (!parsed.ok) throw new Error(`A stored article does not parse: ${parsed.reason}`);
  const images = articleImagesOf(parsed.document);
  return {
    image: [...new Set([...images, ...(video === null || video.coverId === null ? [] : [video.coverId])])],
    video: [...new Set([video?.id, audioId].flatMap((id) => id ?? []))],
    captions: captionsId === null ? [] : [captionsId],
  };
}

/** The id of a file that belongs to one language: what is asked for, or the one there was `before` when nothing is said of it. `undefined`: that is no id. */
const parseFileId = (asked: string | null | undefined, before: string | null | undefined): string | null | undefined => (asked === undefined ? (before ?? null) : asked === null ? null : canonicalUuid(asked));

/** What is written in one language as a draft is stored, or the first rule it breaks. Only the title is needed: a draft may be left half written. `before`: what that language said. */
function parseWords(content: TranslationDraft, before: Pick<TranslationContent, 'captionsId' | 'audioId' | 'screen'> | null | undefined): Result<TranslationContent, InvalidArticleError> {
  const title = parseLine(content.title, MAX_ARTICLE_TITLE);
  if (title.isErr()) return invalid('title', title.unwrapErr());
  if (title.unwrap() === '') return invalid('title', 'REQUIRED');
  const summary = parseLine(content.summary, MAX_ARTICLE_SUMMARY);
  if (summary.isErr()) return invalid('summary', summary.unwrapErr());
  const text = parseText(content.text);
  if (text.isErr()) return text;
  const captionsId = parseFileId(content.captionsId, before?.captionsId);
  if (captionsId === undefined) return invalid('captions', 'INVALID');
  const audioId = parseFileId(content.audioId, before?.audioId);
  if (audioId === undefined) return invalid('audio', 'INVALID');
  const screen = content.screen === undefined ? Ok(before?.screen ?? null) : parseScreen(content.screen);
  if (screen.isErr()) return screen;
  return Ok({ title: title.unwrap(), summary: summary.unwrap(), text: text.unwrap(), captionsId, audioId, screen: screen.unwrap() });
}

/** The whole of a draft of the original. `before`: what it said. */
function parseDraft(content: ArticleDraft, before: ArticleContent | null): Result<ArticleContent, InvalidArticleError> {
  const words = parseWords(content, before);
  if (words.isErr()) return words;
  const topicIds = parseTopicIds(content.topicIds);
  if (topicIds.isErr()) return topicIds;
  if (!ARTICLE_LANGUAGES.includes(content.language)) return invalid('language', 'INVALID');
  const video = content.video === undefined ? Ok(before?.video ?? null) : parseVideo(content.video);
  if (video.isErr()) return video;
  return Ok({ ...words.unwrap(), topicIds: topicIds.unwrap(), language: content.language, video: video.unwrap() });
}

/** What the customers read is never half written: the first thing a draft lacks for it (ADR-0170 §1). */
function parseWhole({ summary, text }: TranslationContent): Result<void, InvalidArticleError> {
  if (summary === '') return invalid('summary', 'REQUIRED');
  return text === '' ? invalid('text', 'REQUIRED') : Ok(undefined);
}

const sameContent = (a: ArticleContent, b: ArticleContent): boolean =>
  sameTranslation(a, b) && a.video?.id === b.video?.id && a.video?.coverId === b.video?.coverId && a.language === b.language && a.topicIds.length === b.topicIds.length && a.topicIds.every((id, i) => b.topicIds[i] === id);

const copyContent = (content: ArticleContent): ArticleContent => ({ ...content, topicIds: [...content.topicIds], video: content.video === null ? null : { ...content.video } });
const copyPublished = (published: PublishedArticle): PublishedArticle => ({ ...published, content: copyContent(published.content) });
const copyOf = (state: ArticleSnapshot): ArticleSnapshot => ({
  ...state,
  draft: state.draft === null ? null : copyContent(state.draft),
  published: state.published === null ? null : copyPublished(state.published),
  translations: state.translations.map(copyTranslation),
});

const withoutTopic = (content: ArticleContent, topicId: string): ArticleContent => ({ ...content, topicIds: content.topicIds.filter((id) => id !== topicId) });

const agentOf = (ctx: DomainContext): string | null => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null);

/**
 * ADR-0170 §1: an article of ONE product. It is written as a draft, and the customers read what an editor published; editing a published article makes a draft beside it, so they go on
 * reading the published one until the new one replaces it. The use cases keep every published version (`ArticleVersionRepository`) and decide who may do what.
 */
export class Article extends AggregateRoot<string> {
  private constructor(private state: ArticleSnapshot) {
    super(state.id, state.version);
  }

  static create(input: { readonly productId: string; readonly content: ArticleDraft }, ctx: DomainContext): Result<Article, InvalidArticleError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const draft = parseDraft(input.content, null);
    if (draft.isErr()) return draft;
    const agentId = agentOf(ctx);
    const article = new Article({
      id: ctx.nextId(),
      version: 0,
      productId,
      status: ArticleStatus.DRAFT,
      draft: draft.unwrap(),
      published: null,
      lastNumber: 0,
      mattersSince: 0,
      translations: [],
      changedIn: 1,
      discardedIn: 0,
      ownerId: agentId,
      reviewOn: null,
      createdAt: ctx.now,
      createdBy: agentId,
      updatedAt: ctx.now,
      updatedBy: agentId,
    });
    article.emit(ARTICLE_CREATED, ctx);
    return Ok(article);
  }

  static fromSnapshot(snapshot: ArticleSnapshot): Article {
    return new Article(copyOf(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get isPublished(): boolean {
    return this.state.status === ArticleStatus.PUBLISHED;
  }

  /** What the customers read now, if they read anything. */
  get published(): PublishedArticle | null {
    return this.state.published === null ? null : copyPublished(this.state.published);
  }

  /** The person in charge as it is stored. */
  get ownerId(): string | null {
    return this.state.ownerId;
  }

  /** The topics it is, or would be, published with: those of the draft when there is one. */
  get topicIds(): readonly string[] {
    return [...(this.state.draft ?? this.state.published?.content)?.topicIds ?? []];
  }

  /** The video it is, or would be, published with, as with the topics. */
  get video(): ShownVideo | null {
    const video = (this.state.draft ?? this.state.published?.content)?.video ?? null;
    return video === null ? null : { ...video };
  }

  /** The language it is written in first: that of the draft when there is one. The others are translations of it (ADR-0172 §1). */
  get language(): ArticleLanguage {
    return (this.state.draft ?? this.state.published?.content)?.language ?? ARTICLE_LANGUAGES[0];
  }

  /** The languages the customers read it in, the original first. */
  get publishedLanguages(): readonly ArticleLanguage[] {
    const { published, translations } = this.state;
    return published === null ? [] : [published.content.language, ...translations.flatMap((translation) => (translation.published === null ? [] : [translation.language]))];
  }

  /** ADR-0172 §5: what tells whether it changed for whoever completed it, in each language the customers read. */
  get completable(): CompletableArticle {
    const { id, mattersSince, translations } = this.state;
    return { id, mattersSince, translations: translations.filter(({ published }) => published !== null).map((translation) => ({ language: translation.language, mattersSince: translation.mattersSince })) };
  }

  /** ADR-0172 §2: what a customer who reads in this language is shown, if anything: the article in it while it is published, else the original. The video is the original's (ADR-0179 §1). */
  publishedIn(language?: ArticleLanguage): PublishedArticle | null {
    const original = this.published;
    const translated = original === null || language === undefined ? undefined : this.translationIn(language)?.published;
    return original === null || translated === undefined || translated === null ? original : { ...translated, content: { ...translated.content, topicIds: original.content.topicIds, video: original.content.video, language: language as ArticleLanguage } };
  }

  /** What it says in another language, if somebody began it. */
  translationIn(language: ArticleLanguage): ArticleTranslation | undefined {
    const found = this.state.translations.find((translation) => translation.language === language);
    return found === undefined ? undefined : copyTranslation(found);
  }

  /** The files it is, or would be, published with in a language, the original one unless it is said: those of the draft when there is one. */
  fileIdsIn(language?: ArticleLanguage): ArticleFileIds {
    const { draft, published } = language === undefined ? this.state : (this.translationIn(language) ?? { draft: null, published: null });
    return articleFileIdsOf(draft ?? published?.content ?? { text: '' });
  }

  /**
   * Whether what the caller wants to change was changed after the version they read (ADR-0172 §4): that translation, or without one all the rest of the article. So two people may write at
   * once, each in a language. A version that was never there is one nobody read.
   */
  changedSince(version: number, language?: ArticleLanguage): boolean {
    const changedIn = language === undefined ? this.state.changedIn : (this.translationIn(language)?.changedIn ?? this.state.discardedIn);
    return version > this.version || changedIn > version;
  }

  /** Replaces the whole draft. Written back as it is published, there is no draft left. Changes nothing, and records nothing, when it is what was already there. */
  saveDraft(content: ArticleDraft, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const { draft, published, translations } = this.state;
    const current = draft ?? published?.content;
    const parsed = parseDraft(content, current ?? null);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    if (translations.length > 0 && next.language !== current?.language) return invalid('language', 'INVALID'); // ADR-0172 §1: what is a translation now would have none to be of
    if (current !== undefined && sameContent(next, current)) return Ok(undefined);
    this.change({ draft: published !== null && sameContent(next, published.content) ? null : next }, ctx);
    this.emit(ARTICLE_UPDATED, ctx);
    return Ok(undefined);
  }

  /** Back to what the customers read. An article that was never published has nothing to go back to. */
  discardDraft(ctx: DomainContext): Result<void, ArticleWithoutChangesError> {
    if (this.state.draft === null || this.state.published === null) return Err(new ArticleWithoutChangesError());
    this.change({ draft: null }, ctx);
    this.emit(ARTICLE_DRAFT_DISCARDED, ctx);
    return Ok(undefined);
  }

  /**
   * The draft becomes what the customers read, as the next version, to be reviewed in six months (ADR-0170 §3). It needs a summary and a text (ADR-0170 §1); whether it needs a topic depends
   * on the product's tree. `changeMatters`: whoever publishes says that who had completed it should read it again (ADR-0170 §5).
   */
  publish(ctx: DomainContext, { changeMatters = false }: { readonly changeMatters?: boolean | undefined } = {}): Result<void, InvalidArticleError | ArticleArchivedError | ArticleWithoutChangesError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const { draft } = this.state;
    if (draft === null) return Err(new ArticleWithoutChangesError());
    const whole = parseWhole(draft);
    if (whole.isErr()) return whole;
    const number = this.state.lastNumber + 1;
    this.change({ status: ArticleStatus.PUBLISHED, draft: null, published: { number, content: draft, publishedAt: ctx.now, publishedBy: agentOf(ctx) }, lastNumber: number, mattersSince: changeMatters ? number : this.state.mattersSince, reviewOn: reviewDayAfter(ctx.now, REVIEW_MONTHS) }, ctx);
    this.emit(ARTICLE_PUBLISHED, ctx, { number });
    return Ok(undefined);
  }

  /** The customers stop reading it, in every language. What it says stays as its draft: the changes that were pending, or what was published. */
  archive(ctx: DomainContext): Result<void, ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    this.change({ status: ArticleStatus.ARCHIVED, draft: this.state.draft ?? this.state.published?.content ?? null, published: null, translations: this.state.translations.map((translation) => this.withdrawn(translation)), reviewOn: null }, ctx);
    this.emit(ARTICLE_ARCHIVED, ctx);
    return Ok(undefined);
  }

  /** It comes back as a draft, never straight to the customers: somebody reads it again before publishing it. */
  restore(ctx: DomainContext): Result<void, ArticleNotArchivedError> {
    if (this.state.status !== ArticleStatus.ARCHIVED) return Err(new ArticleNotArchivedError());
    this.change({ status: ArticleStatus.DRAFT }, ctx);
    this.emit(ARTICLE_RESTORED, ctx);
    return Ok(undefined);
  }

  /** ADR-0170 §3, «still valid»: what the customers read stays as it is, to be reviewed again in six months. Nobody wrote anything, so who changed the article last, and when, stay. */
  renew(ctx: DomainContext): Result<void, ArticleNotPublishedError> {
    if (this.state.status !== ArticleStatus.PUBLISHED) return Err(new ArticleNotPublishedError());
    const reviewOn = reviewDayAfter(ctx.now, REVIEW_MONTHS);
    if (reviewOn === this.state.reviewOn) return Ok(undefined);
    this.state = { ...this.state, reviewOn, changedIn: this.version + 1 };
    this.emit(ARTICLE_RENEWED, ctx, { reviewOn });
    return Ok(undefined);
  }

  /** ADR-0170 §3: another person in charge, another day. Whether that person writes in the product is the use case's to ask. */
  changeReview(review: ArticleReview, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const ownerId = canonicalUuid(review.ownerId);
    if (ownerId === undefined) return invalid('ownerId', 'INVALID');
    const { reviewOn } = review;
    if (this.state.status !== ArticleStatus.PUBLISHED) {
      if (reviewOn !== null) return invalid('reviewOn', 'INVALID');
    } else if (reviewOn === null) return invalid('reviewOn', 'REQUIRED');
    else if (reviewOn !== this.state.reviewOn && !isReviewDay(reviewOn, ctx.now)) return invalid('reviewOn', 'INVALID'); // a day that passed stays while only the person changes
    if (ownerId === this.state.ownerId && reviewOn === this.state.reviewOn) return Ok(undefined);
    this.state = { ...this.state, ownerId, reviewOn, changedIn: this.version + 1 };
    this.emit(ARTICLE_REVIEW_CHANGED, ctx, { ownerId, reviewOn });
    return Ok(undefined);
  }

  /**
   * ADR-0115 §2, ADR-0170 §1: a deleted topic leaves the draft and what is published; a draft that then says what is published is none. Nobody wrote anything, so who changed the
   * article last, and when, stay.
   */
  forgetTopic(topicId: string, ctx: DomainContext): void {
    const id = canonicalUuid(topicId);
    const { draft, published } = this.state;
    if (id === undefined || ![draft, published?.content].some((content) => content?.topicIds.includes(id))) return;
    const nextPublished = published === null ? null : { ...published, content: withoutTopic(published.content, id) };
    const nextDraft = draft === null ? null : withoutTopic(draft, id);
    this.state = { ...this.state, draft: nextDraft !== null && nextPublished !== null && sameContent(nextDraft, nextPublished.content) ? null : nextDraft, published: nextPublished, changedIn: this.version + 1 };
    this.emit(ARTICLE_UPDATED, ctx);
  }

  /** ADR-0172 §4: replaces the whole draft of a translation, or begins it, also before the original is published. As `saveDraft`: what is already there changes nothing. */
  saveTranslation(language: ArticleLanguage, content: TranslationDraft, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const originals = [this.state.draft?.language, this.state.published?.content.language];
    if (!ARTICLE_LANGUAGES.includes(language) || originals.includes(language)) return invalid('language', 'INVALID');
    const { draft = null, published = null, basedOn = 0, mattersSince = 0 } = this.translationIn(language) ?? {};
    const current = draft ?? published?.content;
    const parsed = parseWords(content, current);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    if (current !== undefined && sameTranslation(next, current)) return Ok(undefined);
    this.changeTranslation({ language, draft: published !== null && sameTranslation(next, published.content) ? null : next, published, basedOn, mattersSince }, ctx);
    this.emit(ARTICLE_TRANSLATION_UPDATED, ctx, { language });
    return Ok(undefined);
  }

  /** Back to what the customers read in that language; one they never read is taken away whole. */
  discardTranslation(language: ArticleLanguage, ctx: DomainContext): Result<void, ArticleArchivedError | ArticleWithoutChangesError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const translation = this.translationIn(language);
    if (translation === undefined || translation.draft === null) return Err(new ArticleWithoutChangesError());
    this.changeTranslation({ ...translation, draft: null }, ctx);
    this.emit(ARTICLE_TRANSLATION_DRAFT_DISCARDED, ctx, { language });
    return Ok(undefined);
  }

  /**
   * ADR-0172 §4: the draft of a translation becomes what the customers read in that language, once they read the original. `original`: the publication of the original that whoever publishes it
   * had in front, so one that came after leaves it «Por actualizar». Who had completed the article is asked nothing for it, and its review stays when it was.
   */
  publishTranslation(
    language: ArticleLanguage,
    { original, changeMatters = false }: { readonly original: number; readonly changeMatters?: boolean | undefined },
    ctx: DomainContext,
  ): Result<void, InvalidArticleError | ArticleNotPublishedError | ArticleWithoutChangesError> {
    if (this.state.published === null) return Err(new ArticleNotPublishedError());
    const translation = this.translationIn(language);
    if (translation === undefined || translation.draft === null) return Err(new ArticleWithoutChangesError());
    const whole = parseWhole(translation.draft);
    if (whole.isErr()) return whole;
    const number = this.state.lastNumber + 1;
    this.changeTranslation(
      {
        language,
        draft: null,
        published: { number, content: translation.draft, publishedAt: ctx.now, publishedBy: agentOf(ctx) },
        basedOn: Math.min(original, this.state.published.number),
        mattersSince: changeMatters ? number : translation.mattersSince,
      },
      ctx,
    );
    this.state = { ...this.state, lastNumber: number };
    this.emit(ARTICLE_TRANSLATION_PUBLISHED, ctx, { language, number });
    return Ok(undefined);
  }

  /** ADR-0172 §4, «Sigue al día»: what changed in the original changes nothing in this language. Nothing is published and nobody wrote anything. */
  confirmTranslation(language: ArticleLanguage, { original }: { readonly original: number }, ctx: DomainContext): Result<void, ArticleNotPublishedError> {
    const translation = this.translationIn(language);
    if (this.state.published === null || translation === undefined || translation.published === null) return Err(new ArticleNotPublishedError());
    const basedOn = Math.min(original, this.state.published.number);
    if (basedOn <= translation.basedOn) return Ok(undefined);
    this.setTranslation({ ...translation, basedOn });
    this.emit(ARTICLE_TRANSLATION_CONFIRMED, ctx, { language });
    return Ok(undefined);
  }

  /** ADR-0172 §1: the customers stop reading that language and read the original. What it says stays as its draft. */
  withdrawTranslation(language: ArticleLanguage, ctx: DomainContext): Result<void, ArticleNotPublishedError> {
    const translation = this.translationIn(language);
    if (translation === undefined || translation.published === null) return Err(new ArticleNotPublishedError());
    this.changeTranslation(this.withdrawn(translation), ctx);
    this.emit(ARTICLE_TRANSLATION_WITHDRAWN, ctx, { language });
    return Ok(undefined);
  }

  toSnapshot(): ArticleSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private change(next: Partial<Pick<ArticleSnapshot, 'status' | 'draft' | 'published' | 'lastNumber' | 'mattersSince' | 'reviewOn' | 'translations'>>, ctx: DomainContext): void {
    this.state = { ...this.state, ...next, changedIn: this.version + 1, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
  }

  private withdrawn(translation: ArticleTranslation): ArticleTranslation {
    return { ...translation, draft: translation.draft ?? translation.published?.content ?? null, published: null, changedIn: this.version + 1 };
  }

  private changeTranslation(next: Omit<ArticleTranslation, 'changedIn'>, ctx: DomainContext): void {
    this.setTranslation(next);
    this.state = { ...this.state, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
  }

  /** One that says nothing, neither written nor published, is none. */
  private setTranslation(next: Omit<ArticleTranslation, 'changedIn'>): void {
    const others = this.state.translations.filter(({ language }) => language !== next.language);
    const changedIn = this.version + 1;
    this.state = next.draft === null && next.published === null ? { ...this.state, translations: others, discardedIn: changedIn } : { ...this.state, translations: [...others, { ...next, changedIn }] };
  }

  private emit(type: string, ctx: DomainContext, facts: Readonly<Record<string, number | string | null>> = {}): void {
    this.record(eventOf(type, { type: 'Article', id: this.id, productId: this.state.productId }, { articleId: this.id, productId: this.state.productId, ...facts }, ctx));
  }
}
