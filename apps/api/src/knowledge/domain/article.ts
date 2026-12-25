import { articleImagesOf, articleVideosOf, articleWriteRejectionOf, parseArticleMarkdown } from '@tasuke/contracts/article-markdown';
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
import { ArticleArchivedError, ArticleNotArchivedError, ArticleNotPublishedError, ArticleWithoutChangesError, InvalidArticleError } from './article.errors.js';
import type { ArticleField, ArticleFieldReason } from './article.errors.js';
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
/** The images one text shows, each counted once; and the videos. */
export const MAX_ARTICLE_IMAGES = 50;
export const MAX_ARTICLE_VIDEOS = 10;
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

/** What an author writes. Never in an event, a log or the audit trail. */
export interface ArticleContent {
  readonly title: string;
  readonly summary: string;
  /** Markdown of the subset of the articles (ADR-0170 §1): that of the messages (ADR-0087 §2) with tables, callouts, and images and videos of the product. */
  readonly text: string;
  readonly topicIds: readonly string[];
  readonly language: ArticleLanguage;
}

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
  if (articleImagesOf(parsed.document).length > MAX_ARTICLE_IMAGES) return invalid('text', 'TOO_MANY_IMAGES');
  return articleVideosOf(parsed.document).length > MAX_ARTICLE_VIDEOS ? invalid('text', 'TOO_MANY_VIDEOS') : Ok(raw);
}

/** The files a text shows, by kind. */
export type ArticleFileIds = Readonly<Record<ArticleFileKind, readonly string[]>>;

/** The files a text shows, each once, in reading order. A stored text was checked when it was written, so one that does not parse is a broken store: a fault. */
export function articleFileIdsOf(text: string): ArticleFileIds {
  const parsed = parseArticleMarkdown(text);
  if (!parsed.ok) throw new Error(`A stored article does not parse: ${parsed.reason}`);
  return { image: articleImagesOf(parsed.document), video: articleVideosOf(parsed.document) };
}

/** The content as a draft is stored, or the first rule it breaks. Only the title is needed: a draft may be left half written. */
function parseDraft(content: ArticleContent): Result<ArticleContent, InvalidArticleError> {
  const title = parseLine(content.title, MAX_ARTICLE_TITLE);
  if (title.isErr()) return invalid('title', title.unwrapErr());
  if (title.unwrap() === '') return invalid('title', 'REQUIRED');
  const summary = parseLine(content.summary, MAX_ARTICLE_SUMMARY);
  if (summary.isErr()) return invalid('summary', summary.unwrapErr());
  const text = parseText(content.text);
  if (text.isErr()) return text;
  const topicIds = parseTopicIds(content.topicIds);
  if (topicIds.isErr()) return topicIds;
  if (!ARTICLE_LANGUAGES.includes(content.language)) return invalid('language', 'INVALID');
  return Ok({ title: title.unwrap(), summary: summary.unwrap(), text: text.unwrap(), topicIds: topicIds.unwrap(), language: content.language });
}

const sameContent = (a: ArticleContent, b: ArticleContent): boolean =>
  a.title === b.title && a.summary === b.summary && a.text === b.text && a.language === b.language && a.topicIds.length === b.topicIds.length && a.topicIds.every((id, i) => b.topicIds[i] === id);

const copyContent = (content: ArticleContent): ArticleContent => ({ ...content, topicIds: [...content.topicIds] });
const copyPublished = (published: PublishedArticle): PublishedArticle => ({ ...published, content: copyContent(published.content) });
const copyOf = (state: ArticleSnapshot): ArticleSnapshot => ({
  ...state,
  draft: state.draft === null ? null : copyContent(state.draft),
  published: state.published === null ? null : copyPublished(state.published),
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

  static create(input: { readonly productId: string; readonly content: ArticleContent }, ctx: DomainContext): Result<Article, InvalidArticleError> {
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return invalid('productId', 'INVALID');
    const draft = parseDraft(input.content);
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

  /** The files it is, or would be, published with: those of the draft when there is one. */
  get fileIds(): ArticleFileIds {
    return articleFileIdsOf((this.state.draft ?? this.state.published?.content)?.text ?? '');
  }

  /** Replaces the whole draft. Written back as it is published, there is no draft left. Changes nothing, and records nothing, when it is what was already there. */
  saveDraft(content: ArticleContent, ctx: DomainContext): Result<void, InvalidArticleError | ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    const parsed = parseDraft(content);
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    const { draft, published } = this.state;
    const current = draft ?? published?.content;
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
    if (draft.summary === '') return invalid('summary', 'REQUIRED');
    if (draft.text === '') return invalid('text', 'REQUIRED');
    const number = this.state.lastNumber + 1;
    this.change({ status: ArticleStatus.PUBLISHED, draft: null, published: { number, content: draft, publishedAt: ctx.now, publishedBy: agentOf(ctx) }, lastNumber: number, mattersSince: changeMatters ? number : this.state.mattersSince, reviewOn: reviewDayAfter(ctx.now, REVIEW_MONTHS) }, ctx);
    this.emit(ARTICLE_PUBLISHED, ctx, { number });
    return Ok(undefined);
  }

  /** The customers stop reading it. What it says stays as its draft: the changes that were pending, or what was published. */
  archive(ctx: DomainContext): Result<void, ArticleArchivedError> {
    if (this.state.status === ArticleStatus.ARCHIVED) return Err(new ArticleArchivedError());
    this.change({ status: ArticleStatus.ARCHIVED, draft: this.state.draft ?? this.state.published?.content ?? null, published: null, reviewOn: null }, ctx);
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
    this.state = { ...this.state, reviewOn };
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
    this.state = { ...this.state, ownerId, reviewOn };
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
    this.state = { ...this.state, draft: nextDraft !== null && nextPublished !== null && sameContent(nextDraft, nextPublished.content) ? null : nextDraft, published: nextPublished };
    this.emit(ARTICLE_UPDATED, ctx);
  }

  toSnapshot(): ArticleSnapshot {
    return copyOf({ ...this.state, version: this.version });
  }

  private change(next: Partial<Pick<ArticleSnapshot, 'status' | 'draft' | 'published' | 'lastNumber' | 'mattersSince' | 'reviewOn'>>, ctx: DomainContext): void {
    this.state = { ...this.state, ...next, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
  }

  private emit(type: string, ctx: DomainContext, facts: Readonly<Record<string, number | string | null>> = {}): void {
    this.record(eventOf(type, { type: 'Article', id: this.id, productId: this.state.productId }, { articleId: this.id, productId: this.state.productId, ...facts }, ctx));
  }
}
