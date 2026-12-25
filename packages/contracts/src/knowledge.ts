import { z } from 'zod';
import { reportPeriodQuerySchema } from './satisfaction-survey-metrics.js';
import { topicSchema } from './topics.js';

const id = z.uuid();
const instant = z.iso.datetime();

/**
 * The academy («Dojo» in the panel, `knowledge` everywhere else: ADR-0170 §8). What an agent may do with the articles of a product, each including the one before: `READER` reads what
 * is published, `AUTHOR` writes drafts, `EDITOR` publishes and archives, `ADMIN` administers the product in both applications.
 */
export const knowledgeAccessSchema = z.enum(['READER', 'AUTHOR', 'EDITOR', 'ADMIN']);

export const knowledgeProductSchema = z
  .object({ id: z.uuid(), name: z.string(), active: z.boolean(), access: knowledgeAccessSchema })
  .meta({ id: 'KnowledgeProduct' });
export type KnowledgeProduct = z.infer<typeof knowledgeProductSchema>;

/** `GET /v1/knowledge/products`: the products the caller opens in Dojo, by name. As many as their roles, so there is no page. */
export const knowledgeProductListSchema = z.object({ items: z.array(knowledgeProductSchema) }).meta({ id: 'KnowledgeProductList' });
export type KnowledgeProductList = z.infer<typeof knowledgeProductListSchema>;

/** ADR-0170 §1: `DRAFT` was never shown to a customer, `PUBLISHED` is what they read, `ARCHIVED` is kept and shown to nobody. */
export const articleStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
/** The languages an article is written in: those of the widget. */
export const articleLanguageSchema = z.enum(['es', 'en']);

/** Bounds of an article that the editor shows. `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_ARTICLE_TITLE = 120;
export const MAX_ARTICLE_SUMMARY = 300;
export const MAX_ARTICLE_TEXT = 25_000;
export const MAX_ARTICLE_TOPICS = 20;
/** One image as it is uploaded; the API stores a lighter copy of it. */
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ARTICLE_IMAGES = 50;

/**
 * What an author writes (ADR-0170 §1). The wire takes a coarse length: the domain counts characters and names the field it refuses. `text` is markdown of the articles' subset
 * (`article-markdown`), whose images are ids of `POST /v1/knowledge/products/:productId/images`. A draft needs a title only; publishing needs the rest. STRICT.
 */
export const articleContentRequestSchema = z.strictObject({
  title: z.string().max(4 * MAX_ARTICLE_TITLE),
  summary: z.string().max(4 * MAX_ARTICLE_SUMMARY),
  text: z.string().max(2 * MAX_ARTICLE_TEXT),
  topicIds: z.array(id).max(MAX_ARTICLE_TOPICS),
  language: articleLanguageSchema,
});

/** `POST /v1/knowledge/articles`: a new draft of a product. */
export const createArticleRequestSchema = articleContentRequestSchema.extend({ productId: id }).meta({ id: 'CreateArticleRequest' });
export type CreateArticleRequest = z.infer<typeof createArticleRequestSchema>;

const expectedVersion = z.int().min(1);
/** `PUT /v1/knowledge/articles/:id/draft`. `expectedVersion` is the version the caller read: the article changed since is a 409 `CONCURRENT_MODIFICATION`, and nothing is written. */
export const saveArticleDraftRequestSchema = articleContentRequestSchema.extend({ expectedVersion }).meta({ id: 'SaveArticleDraftRequest' });
export type SaveArticleDraftRequest = z.infer<typeof saveArticleDraftRequestSchema>;

/** `POST /v1/knowledge/articles/:id/publish`, `archive`, `restore`, `discard-draft` and `renew`. */
export const changeArticleRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeArticleRequest' });
export type ChangeArticleRequest = z.infer<typeof changeArticleRequestSchema>;

/** `PUT /v1/knowledge/articles/:id/review` (ADR-0170 §3): the person in charge, one of `GET /v1/knowledge/products/:productId/authors`, and the day of the review, `null` while it is not published. */
export const changeArticleReviewRequestSchema = z.strictObject({ expectedVersion, ownerId: id, reviewOn: z.iso.date().nullable() }).meta({ id: 'ChangeArticleReviewRequest' });
export type ChangeArticleReviewRequest = z.infer<typeof changeArticleReviewRequestSchema>;

/** The version the article is left with: what the next change names. */
export const articleSavedSchema = z.object({ version: z.int() }).meta({ id: 'ArticleSaved' });
export type ArticleSaved = z.infer<typeof articleSavedSchema>;
export const articleCreatedSchema = z.object({ id, version: z.int() }).meta({ id: 'ArticleCreated' });
export type ArticleCreated = z.infer<typeof articleCreatedSchema>;

/** Somebody of the team, by name; never an e-mail. */
export const articlePersonSchema = z.object({ agentId: id, displayName: z.string() }).meta({ id: 'ArticlePerson' });
export type ArticlePerson = z.infer<typeof articlePersonSchema>;

/**
 * ADR-0170 §3: until when an article is taken as valid. `owner` is `null` when nobody of the team who writes in the product now is in charge. `on` (a day, in UTC) and `state` are there while the
 * customers read it: `DUE` from two weeks before that day, `OVERDUE` once it passed, when it is no longer suggested.
 */
export const articleReviewSchema = z.object({ owner: articlePersonSchema.nullable(), on: z.iso.date().nullable(), state: z.enum(['CURRENT', 'DUE', 'OVERDUE']).nullable() }).meta({ id: 'ArticleReview' });
export type ArticleReview = z.infer<typeof articleReviewSchema>;

export const listArticlesQuerySchema = z.strictObject({ productId: id });
export type ListArticlesQuery = z.infer<typeof listArticlesQuerySchema>;

/** One row of `GET /v1/knowledge/articles`. The title, the topics and the language are the draft's when the caller writes and there is one, else those of what is published. */
export const articleListItemSchema = z
  .object({
    id,
    status: articleStatusSchema,
    title: z.string(),
    topicIds: z.array(id),
    language: articleLanguageSchema,
    /** There are changes the customers do not read. Always `false` for whoever only reads. */
    hasDraft: z.boolean(),
    publishedAt: instant.nullable(),
    updatedAt: instant,
    updatedBy: articlePersonSchema.nullable(),
    /** `null` for whoever only reads. */
    review: articleReviewSchema.nullable(),
  })
  .meta({ id: 'ArticleListItem' });
export type ArticleListItem = z.infer<typeof articleListItemSchema>;
/** The articles of a product, the last changed first. A product keeps at most 1000, so there are no pages. */
export const articleListSchema = z.object({ items: z.array(articleListItemSchema) }).meta({ id: 'ArticleList' });
export type ArticleList = z.infer<typeof articleListSchema>;

export const articleContentSchema = z.object({ title: z.string(), summary: z.string(), text: z.string(), topicIds: z.array(id), language: articleLanguageSchema }).meta({ id: 'ArticleContent' });
export type ArticleContent = z.infer<typeof articleContentSchema>;

/** A content as it was published; `number` counts the publications of the article from 1. */
export const publishedArticleSchema = z.object({ number: z.int().min(1), content: articleContentSchema, publishedAt: instant, publishedBy: articlePersonSchema.nullable() }).meta({ id: 'PublishedArticle' });
export type PublishedArticle = z.infer<typeof publishedArticleSchema>;

/** `GET /v1/knowledge/articles/:id`. `draft` is `null` when there are no changes pending, and always for whoever only reads, whose `version` is the number of the publication: it does not move when somebody saves a draft. `published` is there while the customers read it. */
export const articleSchema = z
  .object({
    id,
    productId: id,
    version: z.int(),
    status: articleStatusSchema,
    draft: articleContentSchema.nullable(),
    published: publishedArticleSchema.nullable(),
    updatedAt: instant,
    updatedBy: articlePersonSchema.nullable(),
    /** `null` for whoever only reads. */
    review: articleReviewSchema.nullable(),
  })
  .meta({ id: 'Article' });
export type Article = z.infer<typeof articleSchema>;

/** `GET /v1/knowledge/articles/:id/versions`: what was published, the last one first, without the texts. */
export const articleVersionListSchema = z
  .object({ items: z.array(z.object({ number: z.int().min(1), title: z.string(), publishedAt: instant, publishedBy: articlePersonSchema.nullable() }).meta({ id: 'ArticleVersionListItem' })) })
  .meta({ id: 'ArticleVersionList' });
export type ArticleVersionList = z.infer<typeof articleVersionListSchema>;

/** `PUT /v1/knowledge/articles/:id/editing`: who else has the article open to edit it now. A notice, never a lock. */
export const articleEditorsSchema = z.object({ others: z.array(articlePersonSchema) }).meta({ id: 'ArticleEditors' });
export type ArticleEditors = z.infer<typeof articleEditorsSchema>;

/** `GET /v1/knowledge/products/:productId/topics`: every topic of the product, archived ones flagged, for anybody who opens the product in Dojo. */
export const knowledgeTopicListSchema = z.object({ items: z.array(topicSchema) }).meta({ id: 'KnowledgeTopicList' });
export type KnowledgeTopicList = z.infer<typeof knowledgeTopicListSchema>;

/** `GET /v1/knowledge/products/:productId/authors`: who may be in charge of an article of the product, by name: the active people who write in it. For its editors. */
export const knowledgeAuthorListSchema = z.object({ items: z.array(articlePersonSchema) }).meta({ id: 'KnowledgeAuthorList' });
export type KnowledgeAuthorList = z.infer<typeof knowledgeAuthorListSchema>;

/** An image uploaded to a product, ready to be named by the text of its articles (`![words](attachment:<id>)`). Its size in pixels, as it is stored. */
export const articleImageSchema = z.object({ id, width: z.number().int().positive(), height: z.number().int().positive() }).meta({ id: 'ArticleImage' });
export type ArticleImage = z.infer<typeof articleImageSchema>;

/** `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_ACADEMY_NAME = 80;
export const MAX_ACADEMY_URL = 500;
/**
 * `GET /v1/knowledge/products/:productId/settings` (ADR-0170 §4, §8): what a product decided of its academy. `suggestsArticles`: its widget offers articles before a ticket. `academyName`: what
 * the customers see over it; `null` while it has no name of its own. `academyUrl`: the page of the product where it is; `null` while nobody said it, and then no reply links an article.
 */
export const knowledgeSettingsSchema = z.object({ suggestsArticles: z.boolean(), academyName: z.string().nullable(), academyUrl: z.string().nullable() }).meta({ id: 'KnowledgeSettings' });
export type KnowledgeSettings = z.infer<typeof knowledgeSettingsSchema>;

/** `PATCH` of them: only the ones sent change. A name or an address left blank is none. The address is an `https` one. STRICT. */
export const changeKnowledgeSettingsRequestSchema = z
  .strictObject({ suggestsArticles: z.boolean().optional(), academyName: z.string().max(4 * MAX_ACADEMY_NAME).nullable().optional(), academyUrl: z.string().max(4 * MAX_ACADEMY_URL).nullable().optional() })
  .meta({ id: 'ChangeKnowledgeSettingsRequest' });
export type ChangeKnowledgeSettingsRequest = z.infer<typeof changeKnowledgeSettingsRequestSchema>;

/** The most a widget sends of what the customer has written. It cuts what is longer: a request is never refused for being long. */
export const MAX_SUGGESTION_TEXT = 4000;
/** A group's widget (ADR-0116 §9) names the alias the customer chose, as in `GET /v1/me/form`; a product's widget names none. */
const aliasId = z.string().min(1).max(100).optional();

/**
 * `POST /v1/me/article-suggestions` (ADR-0170 §4): what a request that is being written says so far, to be offered articles before it is sent. A POST that changes nothing: `text` is what the
 * customer has not sent, so it travels in the body only, and is neither kept nor logged. `language`: that of the form. STRICT.
 */
export const suggestArticlesRequestSchema = z
  .strictObject({ topicId: id.optional(), text: z.string().max(MAX_SUGGESTION_TEXT).optional(), language: articleLanguageSchema.optional(), aliasId })
  .meta({ id: 'SuggestArticlesRequest' });
export type SuggestArticlesRequest = z.infer<typeof suggestArticlesRequestSchema>;

/** What a customer sees of an article before opening it: in a request they are writing, in the academy and in its search. */
export const offeredArticleSchema = z.object({ id, title: z.string(), summary: z.string(), language: articleLanguageSchema }).meta({ id: 'OfferedArticle' });
export type OfferedArticle = z.infer<typeof offeredArticleSchema>;
/** For a request, at most three and none while the product has the suggestions off; for a search, at most twenty. The best first. */
export const offeredArticleListSchema = z.object({ items: z.array(offeredArticleSchema) }).meta({ id: 'OfferedArticleList' });
export type OfferedArticleList = z.infer<typeof offeredArticleListSchema>;

/** The most articles a request is offered at once. `apps/api/test/knowledge-contract-limits.spec.ts` ties it to the domain's. */
export const MAX_SUGGESTED_ARTICLES = 3;
/** `POST /v1/me/article-suggestions/shown` (ADR-0170 §4): the articles the widget showed for the request being written, each once however often they are suggested again. Only a count is kept. STRICT. */
export const shownArticlesRequestSchema = z.strictObject({ articleIds: z.array(id).min(1).max(MAX_SUGGESTED_ARTICLES), aliasId }).meta({ id: 'ShownArticlesRequest' });
export type ShownArticlesRequest = z.infer<typeof shownArticlesRequestSchema>;

const articleCount = z.int().min(1);
/**
 * `GET /v1/me/academy` (ADR-0170 §2, §8): what a customer finds when they open the academy. `name`: the one its product gave it; `null` while it has none, and for a group, which has several.
 * Its sections are the topics of the product that nothing contains, by name, and at the end, under the id `other` and without a `label`, what no topic leads to; for a group, the aliases it
 * offers, in its order. One with nothing to read is not there. `articles`: the first five of each, by title.
 */
export const academySchema = z
  .object({ name: z.string().nullable(), sections: z.array(z.object({ id: z.string(), label: z.string().nullable(), articleCount, articles: z.array(offeredArticleSchema) }).meta({ id: 'AcademySectionSummary' })) })
  .meta({ id: 'Academy' });
export type Academy = z.infer<typeof academySchema>;

/** `GET /v1/me/academy/sections/:id`: a section whole. `articles`: those directly in it. `topics`: the ones inside it, each after the one that contains it; `depth` is 1 for those directly in the section. */
export const academySectionSchema = z
  .object({
    id: z.string(),
    label: z.string().nullable(),
    articles: z.array(offeredArticleSchema),
    topics: z.array(z.object({ id, name: z.string(), depth: z.int().min(1), articles: z.array(offeredArticleSchema) }).meta({ id: 'AcademyTopic' })),
  })
  .meta({ id: 'AcademySection' });
export type AcademySection = z.infer<typeof academySectionSchema>;

/** The most a customer may write in the search of the academy. */
export const MAX_ACADEMY_SEARCH = 200;
/** `POST /v1/me/article-search` (ADR-0170 §8, §11). A POST that changes nothing: what a customer looks for travels in the body only, and is neither kept nor logged. `language`: that of the page. STRICT. */
export const searchArticlesRequestSchema = z.strictObject({ q: z.string().min(1).max(MAX_ACADEMY_SEARCH), language: articleLanguageSchema.optional() }).meta({ id: 'SearchArticlesRequest' });
export type SearchArticlesRequest = z.infer<typeof searchArticlesRequestSchema>;

/**
 * `POST /v1/knowledge/products/:productId/article-links` (ADR-0170 §4, §8), «Insertar artículo»: what whoever answers a ticket may link. A POST that changes nothing. `q`: what they look for;
 * left blank, what the product publishes. `topicId`: that of the ticket, whose articles go first. STRICT.
 */
export const articleLinksRequestSchema = z.strictObject({ q: z.string().max(MAX_ACADEMY_SEARCH), topicId: id.nullable() }).meta({ id: 'ArticleLinksRequest' });
export type ArticleLinksRequest = z.infer<typeof articleLinksRequestSchema>;

/** `url` opens it in the academy of the product. `matchesTopic`: it is about the topic asked for, or about one that contains it. */
export const articleLinkSchema = z.object({ id, title: z.string(), summary: z.string(), url: z.string(), matchesTopic: z.boolean() }).meta({ id: 'ArticleLink' });
export type ArticleLink = z.infer<typeof articleLinkSchema>;
/** At most twenty, and none while the product has no page for its academy. */
export const articleLinkListSchema = z.object({ items: z.array(articleLinkSchema) }).meta({ id: 'ArticleLinkList' });
export type ArticleLinkList = z.infer<typeof articleLinkListSchema>;

/** `GET /v1/me/articles/:id`: what is published of an article, as a customer reads it. `text` is markdown of the articles' subset; its images are at `GET /v1/me/articles/:id/images/:imageId`. */
export const customerArticleSchema = z.object({ id, title: z.string(), summary: z.string(), text: z.string(), language: articleLanguageSchema }).meta({ id: 'CustomerArticle' });
export type CustomerArticle = z.infer<typeof customerArticleSchema>;

/** Where a customer opened an article: in the request they were writing, which offered it to them, or in the academy. */
export const articlePlaceSchema = z.enum(['REQUEST', 'ACADEMY']);
/** `PUT /v1/me/articles/:id/reading` (ADR-0170 §3, §4): the customer opened an article, or answered «¿Resolvió tu consulta?», in a request, or «¿Te sirvió?», in the academy (`resolved`). STRICT. */
export const recordArticleReadingRequestSchema = z.strictObject({ place: articlePlaceSchema, resolved: z.boolean().optional() }).meta({ id: 'RecordArticleReadingRequest' });
export type RecordArticleReadingRequest = z.infer<typeof recordArticleReadingRequestSchema>;

/**
 * What the customer read in the day before a ticket, each article once, as they read it last. `resolved` is their answer to what that `place` asks, and `null` when they gave none. An
 * article that is not `published` any more keeps the title they read, and opens for nobody but who writes in Dojo.
 */
export const ticketArticleReadingSchema = z.object({ articleId: id, title: z.string(), place: articlePlaceSchema, readAt: instant, resolved: z.boolean().nullable(), published: z.boolean() }).meta({ id: 'TicketArticleReading' });
export type TicketArticleReading = z.infer<typeof ticketArticleReadingSchema>;

export const ticketArticleReadingListSchema = z.object({ items: z.array(ticketArticleReadingSchema) }).meta({ id: 'TicketArticleReadingList' });
export type TicketArticleReadingList = z.infer<typeof ticketArticleReadingListSchema>;

/** ADR-0170 §10: how much the academy of a product keeps of a person. */
export const readerDataSchema = z.object({ productId: id, readings: z.int().min(1) }).meta({ id: 'ReaderData' });
export type ReaderData = z.infer<typeof readerDataSchema>;

export const readerDataListSchema = z.object({ items: z.array(readerDataSchema) }).meta({ id: 'ReaderDataList' });
export type ReaderDataList = z.infer<typeof readerDataListSchema>;

const tally = z.int().min(0);
/** `opened`: the times somebody opened an article; the same person again within a day is the same time. `resolved` and `unresolved`: what they answered; whoever left without answering is in `opened` alone, and is no yes. */
export const articleAnswerTallySchema = z.object({ opened: tally, resolved: tally, unresolved: tally }).meta({ id: 'ArticleAnswerTally' });
/**
 * ADR-0170 §4: what the indicators count. `shown`: the requests being written it was shown in; `opened`, `resolved` and `unresolved`, in those requests, to «¿Resolvió tu consulta?»;
 * `tickets`: those its readers opened in the day after, each counted once. `academy` is apart, what was opened in the academy and answered to «¿Te sirvió?» (§3).
 */
export const articleTallySchema = z.object({ shown: tally, ...articleAnswerTallySchema.shape, tickets: tally, academy: articleAnswerTallySchema }).meta({ id: 'ArticleTally' });
export type ArticleTally = z.infer<typeof articleTallySchema>;

/** `topicIds`: those the customers find it by now, so none when it is not `published`. */
export const articleIndicatorSchema = z.object({ articleId: id, title: z.string(), published: z.boolean(), topicIds: z.array(id), ...articleTallySchema.shape }).meta({ id: 'ArticleIndicator' });
export type ArticleIndicator = z.infer<typeof articleIndicatorSchema>;

/** The query of `GET /v1/knowledge/products/:productId/indicators`: a period, as in the other reports of a product. */
export const articleIndicatorsQuerySchema = reportPeriodQuerySchema;
export type ArticleIndicatorsQuery = z.infer<typeof articleIndicatorsQuerySchema>;

/**
 * How the articles did in the period, the most shown first. Every published article is there, and of the rest those with something to count. In `totals`, a ticket
 * opened after reading several articles counts once. `suggestsArticles`: whether the widget offers them now.
 */
export const articleIndicatorsSchema = z.object({ suggestsArticles: z.boolean(), totals: articleTallySchema, items: z.array(articleIndicatorSchema) }).meta({ id: 'ArticleIndicators' });
export type ArticleIndicators = z.infer<typeof articleIndicatorsSchema>;
