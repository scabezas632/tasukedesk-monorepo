import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ARTICLES_COLLECTION = 'articles';
export const ARTICLE_VERSIONS_COLLECTION = 'article_versions';
export const ARTICLE_EDITORS_COLLECTION = 'article_editors';

/** What was written in one language. `text` is Markdown of the subset of the articles, checked when it was written. Never in a log, an event or the audit trail. */
export interface ArticleWordsDoc {
  title: string;
  summary: string;
  text: string;
  /** The images and the videos it shows (`articleFileIdsOf`), derived on every write: what answers who may see one and which ones nobody names, without reading a text. */
  imageIds: Binary[];
  videoIds: Binary[];
  /** ADR-0179 §5: the subtitles of the video in this language. Absent, in one of before there were any: `null`. */
  captionsId?: Binary | null;
  /** §6: the video heard in this language, which `videoIds` has too. Absent in the same way. */
  audioId?: Binary | null;
  /** ADR-0189: the screen that it explains. Absent in the same way. */
  screen?: { name: string; url: string } | null;
}

export interface ArticleContentDoc extends ArticleWordsDoc {
  topicIds: Binary[];
  language: 'es' | 'en';
  /** ADR-0179 §1. Absent, in one of before there was any: `null`. */
  video?: { id: Binary; coverId: Binary | null } | null;
}

export interface PublishedArticleDoc<C extends ArticleWordsDoc = ArticleContentDoc> {
  number: number;
  content: C;
  publishedAt: Date;
  publishedBy: Binary | null;
}

/** ADR-0172 §1: the article in another language. */
export interface ArticleTranslationDoc {
  language: 'es' | 'en';
  draft: ArticleWordsDoc | null;
  published: PublishedArticleDoc<ArticleWordsDoc> | null;
  /** The publication of the original it says. */
  basedOn: number;
  mattersSince: number;
  /** The version of the article its last change made. */
  changedIn: number;
}

/** One article (ADR-0170 §1). A new collection: nothing existing changes shape. */
export interface ArticleDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  draft: ArticleContentDoc | null;
  published: PublishedArticleDoc | null;
  lastNumber: number;
  /** ADR-0170 §5: the last publication with a change that matters to who had completed the article, 0 for none. */
  mattersSince: number;
  /** ADR-0172 §9: absent in an article of before there were translations, which has none and was last changed as a whole. */
  translations?: ArticleTranslationDoc[];
  changedIn?: number;
  /** The version that discarded a whole translation last; absent, or 0, for none. */
  discardedIn?: number;
  /** ADR-0170 §3: the person in charge, and the day of the review (`YYYY-MM-DD`) while it is published. */
  ownerId: Binary | null;
  reviewOn: string | null;
  createdAt: Date;
  createdBy: Binary | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

/** One published version, as it was published. Only added to. */
export interface ArticleVersionDoc extends PublishedArticleDoc {
  tenantId: Binary;
  articleId: Binary;
  productId: Binary;
}

/** Somebody has the article open to edit it, until `until`. */
export interface ArticleEditorDoc {
  tenantId: Binary;
  articleId: Binary;
  productId: Binary;
  agentId: Binary;
  /** The translation they write (ADR-0172 §4). `null`, or absent in a row of before there were any: the original. */
  language?: 'es' | 'en' | null;
  until: Date;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const agent = { type: Schema.Types.UUID, default: null } as const;

const number = { type: Number, required: true } as const;
const ScreenSchema = new Schema({ name: { type: String, required: true }, url: { type: String, required: true } }, { _id: false, id: false });
const words = {
  title: { type: String, required: true },
  summary: { type: String, default: '' }, // a draft may be left half written
  text: { type: String, default: '' },
  imageIds: { type: [{ type: Schema.Types.UUID }], default: [] },
  videoIds: { type: [{ type: Schema.Types.UUID }], default: [] },
  captionsId: { type: Schema.Types.UUID, default: null },
  audioId: { type: Schema.Types.UUID, default: null },
  screen: { type: ScreenSchema, default: null },
};
const VideoSchema = new Schema({ id: { type: Schema.Types.UUID, required: true }, coverId: { type: Schema.Types.UUID, default: null } }, { _id: false, id: false });
const ContentSchema = new Schema<ArticleContentDoc>(
  { ...words, topicIds: { type: [{ type: Schema.Types.UUID }], default: [] }, language: { type: String, required: true }, video: { type: VideoSchema, default: null } },
  { _id: false },
);
const WordsSchema = new Schema<ArticleWordsDoc>(words, { _id: false });
const publication = { number, publishedAt: { type: Date, required: true }, publishedBy: agent } as const;
const published = { ...publication, content: { type: ContentSchema, required: true } } as const;
const TranslationSchema = new Schema<ArticleTranslationDoc>(
  {
    language: { type: String, required: true },
    draft: { type: WordsSchema, default: null },
    published: { type: new Schema<PublishedArticleDoc<ArticleWordsDoc>>({ ...publication, content: { type: WordsSchema, required: true } }, { _id: false }), default: null },
    basedOn: number,
    mattersSince: number,
    changedIn: number,
  },
  { _id: false },
);

export const ArticleSchema = new Schema<ArticleDoc>(
  {
    _id: uuid,
    version: { type: Number, required: true },
    tenantId: uuid,
    productId: uuid,
    status: { type: String, required: true },
    draft: { type: ContentSchema, default: null },
    published: { type: new Schema<PublishedArticleDoc>(published, { _id: false }), default: null },
    lastNumber: number,
    mattersSince: { type: Number, default: 0 },
    translations: { type: [TranslationSchema], required: false },
    changedIn: { type: Number, required: false },
    discardedIn: { type: Number, required: false },
    ownerId: agent,
    reviewOn: { type: String, default: null },
    createdAt: { type: Date, required: true },
    createdBy: agent,
    updatedAt: { type: Date, required: true },
    updatedBy: agent,
  },
  { collection: ARTICLES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). The list of a product, the last changed first; its count; and the articles that name a topic.
ArticleSchema.index({ tenantId: 1, productId: 1, updatedAt: -1, _id: -1 });
// Whether an image, or a video, is shown to the readers of the product: asked for every one they load.
ArticleSchema.index({ tenantId: 1, productId: 1, 'published.content.imageIds': 1 });
ArticleSchema.index({ tenantId: 1, productId: 1, 'published.content.videoIds': 1 });
ArticleSchema.index({ tenantId: 1, productId: 1, 'translations.published.content.imageIds': 1 });
ArticleSchema.index({ tenantId: 1, productId: 1, 'translations.published.content.videoIds': 1 });
// None for the subtitles: only an agent who just reads asks it of them, and a product has a thousand articles at most.

export const ArticleVersionSchema = new Schema<ArticleVersionDoc>({ tenantId: uuid, articleId: uuid, productId: uuid, ...published }, { collection: ARTICLE_VERSIONS_COLLECTION, versionKey: false, timestamps: false, minimize: false });
// Unique: a number is one version. It also serves the list of an article, the last one first.
ArticleVersionSchema.index({ tenantId: 1, articleId: 1, number: -1 }, { unique: true });
// The versions a deleted product takes with it, and those that name an image, a video or subtitles.
ArticleVersionSchema.index({ tenantId: 1, productId: 1, 'content.imageIds': 1 });
ArticleVersionSchema.index({ tenantId: 1, productId: 1, 'content.videoIds': 1 });
ArticleVersionSchema.index({ tenantId: 1, productId: 1, 'content.captionsId': 1 });

export const ArticleEditorSchema = new Schema<ArticleEditorDoc>({ tenantId: uuid, articleId: uuid, productId: uuid, agentId: uuid, language: { type: String, default: null }, until: { type: Date, required: true } }, { collection: ARTICLE_EDITORS_COLLECTION, versionKey: false, timestamps: false });
ArticleEditorSchema.index({ tenantId: 1, articleId: 1, agentId: 1 }, { unique: true });
ArticleEditorSchema.index({ tenantId: 1, productId: 1 });
// Who closed the browser without saying so is forgotten; the read compares `until` itself, since MongoDB removes expired rows about once a minute.
ArticleEditorSchema.index({ until: 1 }, { expireAfterSeconds: 0 });
