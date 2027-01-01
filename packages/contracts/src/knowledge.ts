import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { publicPageHeaderSchema } from './public-pages.js';
import { reportPeriodQuerySchema } from './satisfaction-survey-metrics.js';
import { topicSchema } from './topics.js';
import { hexColor } from './widget-appearance.js';

const id = z.uuid();
const instant = z.iso.datetime();

/**
 * The academy («Dojo» in the panel, `knowledge` everywhere else: ADR-0170 §8). What an agent may do with the articles of a product, each including the one before: `READER` reads what
 * is published, `AUTHOR` writes drafts, `EDITOR` publishes and archives, `ADMIN` administers the product in both applications.
 */
export const knowledgeAccessSchema = z.enum(['READER', 'AUTHOR', 'EDITOR', 'ADMIN']);

/** `academyName`: «Nombre de la academia» (§8); `null` while the product gave it none, and then it gives no certificate (§7). */
export const knowledgeProductSchema = z
  .object({ id: z.uuid(), name: z.string(), active: z.boolean(), access: knowledgeAccessSchema, academyName: z.string().nullable() })
  .meta({ id: 'KnowledgeProduct' });
export type KnowledgeProduct = z.infer<typeof knowledgeProductSchema>;

/** `GET /v1/knowledge/products`: the products the caller opens in Dojo, by name. As many as their roles, so there is no page. `videos`: this installation keeps videos, so an article may have one. `captionGenerator`: it has a service that writes their subtitles (ADR-0179 §7). */
export const knowledgeProductListSchema = z.object({ items: z.array(knowledgeProductSchema), videos: z.boolean(), captionGenerator: z.boolean() }).meta({ id: 'KnowledgeProductList' });
export type KnowledgeProductList = z.infer<typeof knowledgeProductListSchema>;

/** ADR-0170 §1: `DRAFT` was never shown to a customer, `PUBLISHED` is what they read, `ARCHIVED` is kept and shown to nobody. */
export const articleStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
/** The languages an article is written in: those of the widget. */
export const articleLanguageSchema = z.enum(['es', 'en']);

/** Bounds of an article that the editor shows. `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_ARTICLE_TITLE = 120;
export const MAX_ARTICLE_SUMMARY = 300;
/** The transcript of a video of half an hour fits (ADR-0170 §1). */
export const MAX_ARTICLE_TEXT = 50_000;
export const MAX_ARTICLE_TOPICS = 20;
/** One image as it is uploaded; the API stores a lighter copy of it. */
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ARTICLE_IMAGES = 50;
/** The screen an article explains (ADR-0189): its name, which goes on a button, and its address. */
export const MAX_SCREEN_NAME = 40;
export const MAX_SCREEN_URL = 500;
/** Half an hour (ADR-0170 §1). */
export const MAX_ARTICLE_VIDEO_SECONDS = 1800;
/** One version of a video. */
export const MAX_ARTICLE_VIDEO_BYTES = 2 * 1024 ** 3;
/** The subtitles of a video (ADR-0179 §5): their lines, the characters of one, and those of all of them. */
export const MAX_CAPTION_CUES = 1200;
export const MAX_CAPTION_CUE_TEXT = 500;
export const MAX_CAPTIONS_TEXT = 40_000;

/**
 * What an author writes (ADR-0170 §1). The wire takes a coarse length: the domain counts characters and names the field it refuses. `text` is markdown of the articles' subset
 * (`article-markdown`), whose images are ids of `POST /v1/knowledge/products/:productId/images`. A draft needs a title only; publishing needs the rest. `video` (ADR-0179 §1): the one that is shown
 * above the text, an id of `.../videos`, with an image of the product as its cover if it has one; `null` takes it away, and left out it stays as it was. `captions` (§5): the subtitles of that video
 * in this language, an id of `.../videos/:videoId/captions`, in the same way; those of another video are kept and shown to nobody. `screen` (ADR-0189): the screen of the product that it explains,
 * with its name in this language and an `https` address, in the same way too. STRICT.
 */
export const articleContentRequestSchema = z.strictObject({
  title: z.string().max(4 * MAX_ARTICLE_TITLE),
  summary: z.string().max(4 * MAX_ARTICLE_SUMMARY),
  text: z.string().max(2 * MAX_ARTICLE_TEXT),
  topicIds: z.array(id).max(MAX_ARTICLE_TOPICS),
  language: articleLanguageSchema,
  video: z.strictObject({ id, coverId: id.nullable() }).meta({ id: 'ChosenArticleVideo' }).nullable().optional(),
  captions: id.nullable().optional(),
  screen: z.strictObject({ name: z.string().max(4 * MAX_SCREEN_NAME), url: z.string().max(4 * MAX_SCREEN_URL) }).meta({ id: 'WrittenArticleScreen' }).nullable().optional(),
});

/** `POST /v1/knowledge/articles`: a new draft of a product. */
export const createArticleRequestSchema = articleContentRequestSchema.extend({ productId: id }).meta({ id: 'CreateArticleRequest' });
export type CreateArticleRequest = z.infer<typeof createArticleRequestSchema>;

const expectedVersion = z.int().min(1);
/** `PUT /v1/knowledge/articles/:id/draft`. `expectedVersion` is the version the caller read: the article changed since is a 409 `CONCURRENT_MODIFICATION`, and nothing is written. */
export const saveArticleDraftRequestSchema = articleContentRequestSchema.extend({ expectedVersion }).meta({ id: 'SaveArticleDraftRequest' });
export type SaveArticleDraftRequest = z.infer<typeof saveArticleDraftRequestSchema>;

/** `POST /v1/knowledge/articles/:id/archive`, `restore`, `discard-draft` and `renew`. */
export const changeArticleRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeArticleRequest' });
export type ChangeArticleRequest = z.infer<typeof changeArticleRequestSchema>;

/** `POST /v1/knowledge/articles/:id/publish`. `changeMatters` (ADR-0170 §5): whoever had completed the article is told that it changed since. */
export const publishArticleRequestSchema = z.strictObject({ expectedVersion, changeMatters: z.boolean().optional() }).meta({ id: 'PublishArticleRequest' });
export type PublishArticleRequest = z.infer<typeof publishArticleRequestSchema>;

/** `PUT /v1/knowledge/articles/:id/review` (ADR-0170 §3): the person in charge, one of `GET /v1/knowledge/products/:productId/authors`, and the day of the review, `null` while it is not published. */
export const changeArticleReviewRequestSchema = z.strictObject({ expectedVersion, ownerId: id, reviewOn: z.iso.date().nullable() }).meta({ id: 'ChangeArticleReviewRequest' });
export type ChangeArticleReviewRequest = z.infer<typeof changeArticleReviewRequestSchema>;

/**
 * ADR-0172 §4: `PUT /v1/knowledge/articles/:id/translations/:language/draft`, what an author writes of the article in another language than its original one; the topics and the video are the article's. The
 * same bounds and rules. `audio` (ADR-0179 §6): that video heard in this language, the id of one that was sent as its `pictureOf`; `null` takes it away, and left out it stays as it was. `expectedVersion` is refused only when that translation changed since: the original may be written at the same time. STRICT.
 */
export const saveArticleTranslationRequestSchema = articleContentRequestSchema.pick({ title: true, summary: true, text: true, captions: true, screen: true }).extend({ audio: id.nullable().optional(), expectedVersion }).meta({ id: 'SaveArticleTranslationRequest' });
export type SaveArticleTranslationRequest = z.infer<typeof saveArticleTranslationRequestSchema>;

/** `POST .../translations/:language/confirm`, «Sigue al día». `original`: the number of the publication of the original the caller had in front, so one that came after is not taken as read. */
export const confirmArticleTranslationRequestSchema = z.strictObject({ expectedVersion, original: z.int().min(1) }).meta({ id: 'ConfirmArticleTranslationRequest' });
export type ConfirmArticleTranslationRequest = z.infer<typeof confirmArticleTranslationRequestSchema>;

/** `POST .../translations/:language/publish`. `original`: as in `confirm`. `changeMatters`: whoever had completed the article in this language is told that it changed since (ADR-0172 §5). */
export const publishArticleTranslationRequestSchema = confirmArticleTranslationRequestSchema.extend({ changeMatters: z.boolean().optional() }).meta({ id: 'PublishArticleTranslationRequest' });
export type PublishArticleTranslationRequest = z.infer<typeof publishArticleTranslationRequestSchema>;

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

/** ADR-0172 §4: a translation of an article in the list. `outdated`, «Por actualizar»: the original was published again since. Whoever only reads is told of the published ones only, with neither. */
export const articleTranslationItemSchema = z.object({ language: articleLanguageSchema, hasDraft: z.boolean(), published: z.boolean(), outdated: z.boolean() }).meta({ id: 'ArticleTranslationItem' });
export type ArticleTranslationItem = z.infer<typeof articleTranslationItemSchema>;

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
    /** ADR-0178 §1: how long what is published takes, in whole minutes and in its original language; `null` while nothing is. */
    minutes: z.int().min(1).nullable(),
    updatedAt: instant,
    updatedBy: articlePersonSchema.nullable(),
    /** `null` for whoever only reads. */
    review: articleReviewSchema.nullable(),
    /** The languages it is written in besides `language`. */
    translations: z.array(articleTranslationItemSchema),
  })
  .meta({ id: 'ArticleListItem' });
export type ArticleListItem = z.infer<typeof articleListItemSchema>;
/** The articles of a product, the last changed first. A product keeps at most 1000, so there are no pages. */
export const articleListSchema = z.object({ items: z.array(articleListItemSchema) }).meta({ id: 'ArticleList' });
export type ArticleList = z.infer<typeof articleListSchema>;

/** A video an article shows, before anybody asks to watch it: `duration` in seconds. */
const articleVideoLengthSchema = z.object({ id, duration: z.int().positive() }).meta({ id: 'ArticleVideoLength' });
/** The video of an article (ADR-0179 §1), the same in every language. `coverId`: the image to show until somebody plays it, read as those of the text are. */
const shownArticleVideoSchema = articleVideoLengthSchema.extend({ coverId: id.nullable() }).meta({ id: 'ShownArticleVideo' });
export type ShownArticleVideo = z.infer<typeof shownArticleVideoSchema>;
/** Some subtitles, before anybody reads them (ADR-0179 §5): of which video, and how many `lines` they have. While it is not the one the article shows, no customer is offered them. */
export const articleCaptionsHeadSchema = z.object({ id, videoId: id, lines: z.int().positive() }).meta({ id: 'ArticleCaptionsHead' });
export type ArticleCaptionsHead = z.infer<typeof articleCaptionsHeadSchema>;
/** The video of an article heard in another language (ADR-0179 §6): a video like any other, `id`, with the picture of `videoId`. While that is not the one the article shows, no customer is offered it. */
export const articleAudioHeadSchema = z.object({ id, videoId: id }).meta({ id: 'ArticleAudioHead' });
export type ArticleAudioHead = z.infer<typeof articleAudioHeadSchema>;

/** ADR-0189: the screen of the product that an article explains, as the language of the article names it. The academy opens it in another tab. */
export const articleScreenSchema = z.object({ name: z.string(), url: z.string() }).meta({ id: 'ArticleScreen' });
export type ArticleScreen = z.infer<typeof articleScreenSchema>;

/** `audio`: only in a version of a translation; the original is heard as its video is. */
export const articleContentSchema = z
  .object({ title: z.string(), summary: z.string(), text: z.string(), topicIds: z.array(id), language: articleLanguageSchema, video: shownArticleVideoSchema.nullable(), videos: z.array(articleVideoLengthSchema), captions: articleCaptionsHeadSchema.nullable(), audio: articleAudioHeadSchema.nullable(), screen: articleScreenSchema.nullable() })
  .meta({ id: 'ArticleContent' });
export type ArticleContent = z.infer<typeof articleContentSchema>;

/** A content as it was published; `number` counts the publications of the article from 1. */
export const publishedArticleSchema = z.object({ number: z.int().min(1), content: articleContentSchema, publishedAt: instant, publishedBy: articlePersonSchema.nullable() }).meta({ id: 'PublishedArticle' });
export type PublishedArticle = z.infer<typeof publishedArticleSchema>;

/** What an article says in another language than its original one. Its video is the original's; its subtitles, the sound of that video and the screen it names are its own. */
export const articleTranslationContentSchema = z.object({ title: z.string(), summary: z.string(), text: z.string(), videos: z.array(articleVideoLengthSchema), captions: articleCaptionsHeadSchema.nullable(), audio: articleAudioHeadSchema.nullable(), screen: articleScreenSchema.nullable() }).meta({ id: 'ArticleTranslationContent' });
export type ArticleTranslationContent = z.infer<typeof articleTranslationContentSchema>;

/** ADR-0172 §1: the article in another language, with its own draft and publication; one of the two is always there. `outdated`: as in the list. */
export const articleTranslationSchema = z
  .object({
    language: articleLanguageSchema,
    draft: articleTranslationContentSchema.nullable(),
    published: z.object({ number: z.int().min(1), content: articleTranslationContentSchema, publishedAt: instant, publishedBy: articlePersonSchema.nullable() }).meta({ id: 'PublishedArticleTranslation' }).nullable(),
    outdated: z.boolean(),
  })
  .meta({ id: 'ArticleTranslation' });
export type ArticleTranslation = z.infer<typeof articleTranslationSchema>;

/** Where the customers find what is published of an article: in the widget's suggestions, in the academy of the product and in these published courses, by title. */
export const articlePlacesSchema = z
  .object({ widget: z.boolean(), academy: z.boolean(), courses: z.array(z.object({ id, title: z.string() }).meta({ id: 'ArticlePlaceCourse' })) })
  .meta({ id: 'ArticlePlaces' });
export type ArticlePlaces = z.infer<typeof articlePlacesSchema>;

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
    /** `null` for whoever only reads, and while the article is not published. */
    places: articlePlacesSchema.nullable(),
    /** What it says in other languages; `draft` and `published` are of the original one. */
    translations: z.array(articleTranslationSchema),
  })
  .meta({ id: 'Article' });
export type Article = z.infer<typeof articleSchema>;

/** `GET /v1/knowledge/articles/:id/versions`: what was published, in every language, the last one first, without the texts. */
export const articleVersionListSchema = z
  .object({ items: z.array(z.object({ number: z.int().min(1), language: articleLanguageSchema, title: z.string(), publishedAt: instant, publishedBy: articlePersonSchema.nullable() }).meta({ id: 'ArticleVersionListItem' })) })
  .meta({ id: 'ArticleVersionList' });
export type ArticleVersionList = z.infer<typeof articleVersionListSchema>;

/**
 * ADR-0172 §2: `PUT /v1/knowledge/articles/:id/editing`, where `language` is the one the caller writes in, and every read under `/v1/me` that tells of an article, where it is the one the customer
 * reads in. Left out, the original; what is not published in it comes in the original too, and says so in its `language`. Not strict: those addresses took no parameters and answered whatever else they carried.
 */
export const articleLanguageQuerySchema = z.object({ language: articleLanguageSchema.optional() });
export type ArticleLanguageQuery = z.infer<typeof articleLanguageQuerySchema>;

/** `PUT /v1/knowledge/articles/:id/editing`: who else has that language of the article open to edit it now. A notice, never a lock. */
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

/**
 * ADR-0170 §1: the versions a video is kept in, by the most each one measures. The original is never enlarged, so the `1080p` of a smaller one may measure 900: `width` and `height` say it.
 */
export const articleVideoQualitySchema = z.enum(['1080p', '720p', '480p']);
const videoVersion = { quality: articleVideoQualitySchema, width: z.int().positive(), height: z.int().positive(), size: z.int().positive() };

/**
 * `POST /v1/knowledge/products/:productId/videos`: a video whose versions the browser has ready, each an MP4 of `size` bytes. `duration`, in seconds, is that of all of them. Nothing is sent
 * here: each version goes straight to where the videos are kept, with the address of `POST .../videos/:videoId/uploads`. `pictureOf` (ADR-0179 §6): the video this one is the sound of another
 * language for; it lasts the same and has the same versions, whatever each weighs. STRICT.
 */
export const startArticleVideoRequestSchema = z.strictObject({ duration: z.int().positive(), versions: z.array(z.strictObject(videoVersion)).min(1).max(3), pictureOf: id.optional() }).meta({ id: 'StartArticleVideoRequest' });
export type StartArticleVideoRequest = z.infer<typeof startArticleVideoRequestSchema>;
export const articleVideoStartedSchema = z.object({ id }).meta({ id: 'ArticleVideoStarted' });
export type ArticleVideoStarted = z.infer<typeof articleVideoStartedSchema>;
/** `POST .../videos/:videoId/uploads`: where to send one of its versions. Asked right before sending it: an address does not last. STRICT. */
export const uploadArticleVideoRequestSchema = z.strictObject({ quality: articleVideoQualitySchema }).meta({ id: 'UploadArticleVideoRequest' });
export type UploadArticleVideoRequest = z.infer<typeof uploadArticleVideoRequestSchema>;

/**
 * An address that does one thing, by itself, until `expiresAt`: whoever has it needs no session, so it is for the browser that asked and nobody keeps it. It is followed as it is, with its
 * method and its headers, whatever service it belongs to.
 */
export const temporaryAddressSchema = z.object({ method: z.enum(['GET', 'PUT']), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant }).meta({ id: 'TemporaryAddress' });
export type TemporaryAddress = z.infer<typeof temporaryAddressSchema>;

/**
 * A video ready to be watched: `GET /v1/knowledge/products/:productId/videos/:videoId` and, for a customer, `GET /v1/me/articles/:id/videos/:videoId`. The versions go from the heaviest to the
 * lightest, each with the address a player opens, which needs no header. Once one expires, ask again.
 */
export const articleVideoSchema = z.object({ id, duration: z.int().positive(), versions: z.array(z.object({ ...videoVersion, address: temporaryAddressSchema }).meta({ id: 'ArticleVideoVersion' })).min(1) }).meta({ id: 'ArticleVideo' });
export type ArticleVideo = z.infer<typeof articleVideoSchema>;

/** One line of some subtitles, read from `start` until `end`, in milliseconds of the video. `text` is only text, with its line breaks: nothing in it is markup. */
const captionCueSchema = z.object({ start: z.int().min(0), end: z.int().positive(), text: z.string() }).meta({ id: 'CaptionCue' });
export type CaptionCue = z.infer<typeof captionCueSchema>;
/**
 * ADR-0179 §5: `POST /v1/knowledge/products/:productId/videos/:videoId/captions`, the subtitles of a video in one language, whole. They never change: a corrected line makes others. The wire takes
 * coarse bounds: the domain says which rule they break. STRICT.
 */
export const addArticleCaptionsRequestSchema = z
  .strictObject({ cues: z.array(z.strictObject({ start: z.int(), end: z.int(), text: z.string().max(4 * MAX_CAPTION_CUE_TEXT) }).meta({ id: 'CaptionCueRequest' })).max(4 * MAX_CAPTION_CUES) })
  .meta({ id: 'AddArticleCaptionsRequest' });
export type AddArticleCaptionsRequest = z.infer<typeof addArticleCaptionsRequestSchema>;
/** What some subtitles say, in the order of the video: `GET .../videos/:videoId/captions/:captionsId` and, for a customer, `GET /v1/me/articles/:id/captions/:captionsId`. */
export const articleCaptionsSchema = z.object({ cues: z.array(captionCueSchema).min(1) }).meta({ id: 'ArticleCaptions' });
export type ArticleCaptions = z.infer<typeof articleCaptionsSchema>;

/** ADR-0179 §7: `POST /v1/knowledge/products/:productId/videos/:videoId/caption-generation`. `language`: the one that is spoken in the video; nothing is translated. STRICT. */
export const generateArticleCaptionsRequestSchema = z.strictObject({ language: articleLanguageSchema }).meta({ id: 'GenerateArticleCaptionsRequest' });
export type GenerateArticleCaptionsRequest = z.infer<typeof generateArticleCaptionsRequestSchema>;
/**
 * The subtitles that a service was asked to write for a video. `READY`: `captions` are the ones it wrote, a draft that waits for somebody to review it, and that no article names yet. `FAILED`:
 * `reason` is `NO_SPEECH` when nobody speaks in the video, and `FAILED` for anything else, which asking again may solve.
 */
export const captionGenerationSchema = z
  .object({ status: z.enum(['WRITING', 'READY', 'FAILED']), language: articleLanguageSchema, captions: articleCaptionsHeadSchema.nullable(), reason: z.enum(['NO_SPEECH', 'FAILED']).nullable() })
  .meta({ id: 'CaptionGeneration' });
export type CaptionGeneration = z.infer<typeof captionGenerationSchema>;
/** `GET` of the same address: `null` while there are none on their way nor waiting. */
export const videoCaptionGenerationSchema = z.object({ generation: captionGenerationSchema.nullable() }).meta({ id: 'VideoCaptionGeneration' });
export type VideoCaptionGeneration = z.infer<typeof videoCaptionGenerationSchema>;

/** `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_ACADEMY_NAME = 80;
export const MAX_ACADEMY_URL = 500;
export const MAX_CERTIFICATE_TITLE = 40;
export const MAX_SIGNATURE_NAME = 80;
export const MAX_SIGNATURE_ROLE = 80;

/** ADR-0170 §7: the frame of the sheet of a certificate: a double line with concave corners, a single plain one, or none, and then a strip at the top. */
export const certificateFrameSchema = z.enum(['classic', 'plain', 'none']).meta({ id: 'CertificateFrame' });
export type CertificateFrame = z.infer<typeof certificateFrameSchema>;

const design = {
  /** As on the public pages (ADR-0163): a band in the header colour, the logo centred, or the name of the academy alone. */
  header: publicPageHeaderSchema,
  frame: certificateFrameSchema,
  medal: z.boolean(),
  /** What the sheet is headed with, in each language; never blank. */
  title: z.object({ es: z.string(), en: z.string() }).meta({ id: 'CertificateTitle' }),
};
/** ADR-0170 §7: how the certificates of a product look, all of them, also the ones issued before. The logo and the colours are those of the brand of the product. */
export const certificateDesignSchema = z.object(design).meta({ id: 'CertificateDesign' });
export type CertificateDesign = z.infer<typeof certificateDesignSchema>;
/**
 * ADR-0170 §7: what the sheet of a certificate takes from the brand of its product. The paper is white on a dark page too, so these are its logo and its colours for a light one. `logo`: its absolute
 * public URL; `null` without one. `header` and `headerInk`: the band, and what is written on it. `accent`: the title, the frame and the medal; it reads on white, as `ink` and `soft` do.
 */
export const certificateBrandSchema = z
  .object({ logo: z.string().nullable(), header: hexColor, headerInk: hexColor, accent: hexColor, ink: hexColor, soft: hexColor })
  .meta({ id: 'CertificateBrand' });
export type CertificateBrand = z.infer<typeof certificateBrandSchema>;
const look = { design: certificateDesignSchema, brand: certificateBrandSchema };
/** How the certificates of a product look now. */
export const certificateLookSchema = z.object(look).meta({ id: 'CertificateLook' });
export type CertificateLook = z.infer<typeof certificateLookSchema>;
/** Who signs a certificate; `role` is `''` without one. A certificate keeps the one it was issued with. */
export const certificateSignatureSchema = z.object({ name: z.string(), role: z.string() }).meta({ id: 'CertificateSignature' });
export type CertificateSignature = z.infer<typeof certificateSignatureSchema>;
/** The design in force, with who signs the certificates issued from now on; `null` without a signature. */
export const certificateSettingsSchema = z.object({ ...design, signature: certificateSignatureSchema.nullable() }).meta({ id: 'CertificateSettings' });
export type CertificateSettings = z.infer<typeof certificateSettingsSchema>;
/**
 * `GET /v1/knowledge/products/:productId/settings` (ADR-0170 §4, §8): what a product decided of its academy. `suggestsArticles`: its widget offers articles before a ticket. `academyName`: what
 * the customers see over it; `null` while it has no name of its own. `academyUrl`: the page of the product where it is; `null` while nobody said it, and then a reply links an article only with a `portal`.
 * `sharesCertificates` (§7): each person may make theirs public. `certificateAddress`: where the public ones are; `forCustomers`: that address is the one the installation keeps for its customers,
 * and not its own. A link that was already shared cannot be corrected, so it is decided first (§8). `showsCompanyProgress` (§10): whoever a token of the product marks with `companyScope` sees
 * what the people of their company completed and passed, at `GET /v1/me/company-progress/people`. `certificate` (§7): the design in force: while nobody customised it, the classic frame with its
 * medal, the default titles, no signature and the header of the public pages of the product. `certificateBrand`: what they take from the brand, which is changed there. `portal` (ADR-0176 §1): the
 * one that is on for its customers, its own or `ofGroup`, where a reply links the articles while there is no `academyUrl`; `null` without one.
 */
export const knowledgeSettingsSchema = z
  .object({
    suggestsArticles: z.boolean(),
    academyName: z.string().nullable(),
    academyUrl: z.string().nullable(),
    sharesCertificates: z.boolean(),
    showsCompanyProgress: z.boolean(),
    certificate: certificateSettingsSchema,
    certificateBrand: certificateBrandSchema,
    certificateAddress: z.object({ url: z.string(), forCustomers: z.boolean() }).meta({ id: 'CertificateAddress' }),
    portal: z.object({ url: z.string(), ofGroup: z.boolean() }).meta({ id: 'AcademyPortalInUse' }).nullable(),
  })
  .meta({ id: 'KnowledgeSettings' });
export type KnowledgeSettings = z.infer<typeof knowledgeSettingsSchema>;

/**
 * `PATCH` of them: only the ones sent change. A name or an address left blank is none. The address is an `https` one. `certificate` replaces the whole design: a title left blank is the default
 * one, and a signature with neither name nor role is none; a role needs a name. STRICT.
 */
export const changeKnowledgeSettingsRequestSchema = z
  .strictObject({
    suggestsArticles: z.boolean().optional(),
    academyName: z.string().max(4 * MAX_ACADEMY_NAME).nullable().optional(),
    academyUrl: z.string().max(4 * MAX_ACADEMY_URL).nullable().optional(),
    sharesCertificates: z.boolean().optional(),
    showsCompanyProgress: z.boolean().optional(),
    certificate: z
      .strictObject({
        header: publicPageHeaderSchema,
        frame: certificateFrameSchema,
        medal: z.boolean(),
        title: z.strictObject({ es: z.string().max(4 * MAX_CERTIFICATE_TITLE), en: z.string().max(4 * MAX_CERTIFICATE_TITLE) }),
        signature: z.strictObject({ name: z.string().max(4 * MAX_SIGNATURE_NAME), role: z.string().max(4 * MAX_SIGNATURE_ROLE) }).nullable(),
      })
      .optional(),
  })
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

/** What a customer sees of an article that is offered in a request they are writing, before opening it. */
export const offeredArticleSchema = z.object({ id, title: z.string(), summary: z.string(), language: articleLanguageSchema }).meta({ id: 'OfferedArticle' });
export type OfferedArticle = z.infer<typeof offeredArticleSchema>;
/** At most three, the best first, and none while the product has the suggestions off. */
export const offeredArticleListSchema = z.object({ items: z.array(offeredArticleSchema) }).meta({ id: 'OfferedArticleList' });
export type OfferedArticleList = z.infer<typeof offeredArticleListSchema>;

/** The most articles a request is offered at once. `apps/api/test/knowledge-contract-limits.spec.ts` ties it to the domain's. */
export const MAX_SUGGESTED_ARTICLES = 3;
/** `POST /v1/me/article-suggestions/shown` (ADR-0170 §4): the articles the widget showed for the request being written, each once however often they are suggested again. Only a count is kept. STRICT. */
export const shownArticlesRequestSchema = z.strictObject({ articleIds: z.array(id).min(1).max(MAX_SUGGESTED_ARTICLES), aliasId }).meta({ id: 'ShownArticlesRequest' });
export type ShownArticlesRequest = z.infer<typeof shownArticlesRequestSchema>;

/** ADR-0170 §5: when the customer completed an article. `updated`: it changed since in something that matters. */
export const articleCompletionSchema = z.object({ completedAt: instant, updated: z.boolean() }).meta({ id: 'ArticleCompletion' });
export type ArticleCompletion = z.infer<typeof articleCompletionSchema>;
/** `null` while they did not complete it. */
const completion = articleCompletionSchema.nullable();

/** ADR-0178 §1: how long something takes, in whole minutes: the words of its articles at a calm pace and their videos, without the exam. It is worked out from what the customer reads now. */
const minutes = z.int().min(1);
/** ADR-0178 §2: who a course is for, in one line and in the language of its title. It only informs. `null` when it does not say it in that language. */
const audience = z.string().nullable();
/** ADR-0182 §3, ADR-0184: the drawings of the gallery, which `@tasuke/sdk` draws and puts in categories. More may come. */
export const courseDrawingSchema = z
  .enum([
    'TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION',
    'CONSTRUCTION_CRANE', 'CONSTRUCTION_HARD_HAT', 'CONSTRUCTION_BRICKS', 'CONSTRUCTION_BLUEPRINT', 'CONSTRUCTION_EXCAVATOR', 'CONSTRUCTION_MIXER', 'CONSTRUCTION_TOOLS',
    'CONSTRUCTION_BUILDING', 'CONSTRUCTION_SCAFFOLD', 'CONSTRUCTION_CONE', 'CONSTRUCTION_TAPE', 'CONSTRUCTION_PAINT',
    'HEALTH_HEART', 'HEALTH_FIRST_AID', 'HEALTH_STETHOSCOPE', 'HEALTH_MEDICINE', 'HEALTH_VACCINE', 'HEALTH_TOOTH', 'HEALTH_HOSPITAL', 'HEALTH_AMBULANCE', 'HEALTH_MICROSCOPE',
    'HEALTH_THERMOMETER', 'HEALTH_RECORD', 'HEALTH_NUTRITION',
    'EDUCATION_GRADUATION', 'EDUCATION_BOOKS', 'EDUCATION_BLACKBOARD', 'EDUCATION_PENCIL', 'EDUCATION_BACKPACK', 'EDUCATION_GLOBE', 'EDUCATION_IDEA', 'EDUCATION_SCIENCE',
    'EDUCATION_DIPLOMA', 'EDUCATION_NOTEBOOK', 'EDUCATION_SCHOOL', 'EDUCATION_ART',
    'TRANSPORT_TRUCK', 'TRANSPORT_BUS', 'TRANSPORT_TRAIN', 'TRANSPORT_AIRPLANE', 'TRANSPORT_SHIP', 'TRANSPORT_CAR', 'TRANSPORT_BICYCLE', 'TRANSPORT_TRAFFIC_LIGHT',
    'TRANSPORT_ROUTE', 'TRANSPORT_CONTAINERS', 'TRANSPORT_ROAD', 'TRANSPORT_FUEL',
    'COMMERCE_SHOP', 'COMMERCE_BAG', 'COMMERCE_PRICE_TAG', 'COMMERCE_CASH_REGISTER', 'COMMERCE_GIFT', 'COMMERCE_BARCODE', 'COMMERCE_SHELF', 'COMMERCE_MEGAPHONE', 'COMMERCE_PARCEL',
    'COMMERCE_SUPPORT', 'COMMERCE_RATING', 'COMMERCE_ONLINE_STORE',
    'INDUSTRY_FACTORY', 'INDUSTRY_ROBOT_ARM', 'INDUSTRY_CONVEYOR', 'INDUSTRY_GAUGE', 'INDUSTRY_PIPES', 'INDUSTRY_WAREHOUSE', 'INDUSTRY_FORKLIFT', 'INDUSTRY_PROTECTION',
    'INDUSTRY_BARRELS', 'INDUSTRY_POWER', 'INDUSTRY_QUALITY', 'INDUSTRY_FASTENERS',
    'TECHNOLOGY_LAPTOP', 'TECHNOLOGY_SERVER', 'TECHNOLOGY_CLOUD', 'TECHNOLOGY_CODE', 'TECHNOLOGY_CHIP', 'TECHNOLOGY_NETWORK', 'TECHNOLOGY_DATABASE', 'TECHNOLOGY_ROBOT',
    'TECHNOLOGY_PASSWORD', 'TECHNOLOGY_PRINTER', 'TECHNOLOGY_APPS', 'TECHNOLOGY_CAMERA',
    'FINANCE_COINS', 'FINANCE_CARD', 'FINANCE_WALLET', 'FINANCE_SAFE', 'FINANCE_BANK', 'FINANCE_SAVINGS', 'FINANCE_GROWTH', 'FINANCE_BUDGET', 'FINANCE_BILLS', 'FINANCE_CONTRACT',
    'FINANCE_EXCHANGE', 'FINANCE_BALANCE',
  ])
  .meta({ id: 'CourseDrawing' });
export type CourseDrawing = z.infer<typeof courseDrawingSchema>;
/** ADR-0184: which of its two sets of colours a drawing is in. */
export const courseDrawingVariantSchema = z.enum(['FIRST', 'SECOND']).meta({ id: 'CourseDrawingVariant' });
export type CourseDrawingVariant = z.infer<typeof courseDrawingVariantSchema>;
/** ADR-0182 §2: the image of a course, the same in every language and only an ornament: a drawing of the gallery, or one that was uploaded as those of the articles of its product. A drawing sent without `variant` is in the first; the API always says it. */
export const courseImageSchema = z
  .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('DRAWING'), drawing: courseDrawingSchema, variant: courseDrawingVariantSchema.optional() }), z.strictObject({ kind: z.literal('UPLOADED'), imageId: id })])
  .meta({ id: 'CourseImage' });
export type CourseImage = z.infer<typeof courseImageSchema>;
/** `null` while nobody chose one: the course then has the drawing that `automaticDrawing` of `@tasuke/sdk` says. */
const courseImage = courseImageSchema.nullable();

/** What a customer sees of an article in the academy and in its search, before opening it. `hasVideo`: a video tells it, above its text (ADR-0186). */
export const academyArticleSchema = offeredArticleSchema.extend({ minutes, hasVideo: z.boolean(), completion }).meta({ id: 'AcademyArticle' });
export type AcademyArticle = z.infer<typeof academyArticleSchema>;
/** A piece of what is quoted of an article, in plain text and in order. `found`: it is a word that was looked for. */
export const excerptPieceSchema = z.object({ text: z.string(), found: z.boolean() }).meta({ id: 'ExcerptPiece' });
export type ExcerptPiece = z.infer<typeof excerptPieceSchema>;
const excerpt = z.array(excerptPieceSchema);
/** When a video says what was looked for (ADR-0187): the whole seconds from its start, and what it says then. */
export const spokenMomentSchema = z.object({ seconds: z.int().min(0), excerpt }).meta({ id: 'SpokenMoment' });
/** Which step of a course an article is, counting from 1 what the customer can read of it now. */
export const courseStepSchema = z.object({ courseId: id, title: z.string(), number: z.int().min(1) }).meta({ id: 'CourseStep' });
/**
 * An article that the search of the academy found. `excerpt`: its summary, or the piece of its text that says what the summary does not, cut when it is long. `moment`: when its video says what
 * neither its title nor its summary do; `null` when it does not. `topic`: the name it is found under in the academy; `null` when nothing leads to it. `step`: its place in the course the customer
 * goes on with, or else in another; `null` in none.
 */
export const foundArticleSchema = academyArticleSchema.extend({ excerpt, moment: spokenMomentSchema.nullable(), topic: z.string().nullable(), step: courseStepSchema.nullable() }).meta({ id: 'FoundArticle' });
export type FoundArticle = z.infer<typeof foundArticleSchema>;

const wholeFromOne = z.int().min(1);
/** ADR-0170 §6: an exam before the customer opens it, at `GET /v1/me/exams/:id` under the id of its article or its course. `passMark`: which part of it has to be right, in percent. `passedAt`: when they passed it, for good. */
export const offeredExamSchema = z.object({ questionCount: wholeFromOne, passMark: wholeFromOne.max(100), passedAt: instant.nullable() }).meta({ id: 'OfferedExam' });
export type OfferedExam = z.infer<typeof offeredExamSchema>;
/** `null` while it asks for none. */
const exam = offeredExamSchema.nullable();

/** ADR-0170 §7: whether completing it gives the customer a certificate, at `/v1/me/certificates/:id` under the id of the article or the course. */
const givesCertificate = z.boolean();

/** `language`: the one the title and the description of a course come in, the original when it does not say them in that of the customer (ADR-0172 §5). How far the customer is in a course: it counts the articles they read now, `articleCount`. `exam`: the one it ends with. `finishedAt` is for good, also when an article or an exam is added later. */
const walked = { completedCount: z.int().min(0), finishedAt: instant.nullable(), exam, givesCertificate };
const articleCount = wholeFromOne;
export const academyCourseSummarySchema = z.object({ id, title: z.string(), description: z.string(), audience, image: courseImage, language: articleLanguageSchema, articleCount, minutes, ...walked }).meta({ id: 'AcademyCourseSummary' });
export type AcademyCourseSummary = z.infer<typeof academyCourseSummarySchema>;
/** A course that the search of the academy found (ADR-0187). `marked`: its title and its description, whole, with what was looked for told apart. */
export const foundCourseSchema = academyCourseSummarySchema.extend({ marked: z.object({ title: excerpt, description: excerpt }) }).meta({ id: 'FoundCourse' });
export type FoundCourse = z.infer<typeof foundCourseSchema>;
/** `items`: at most twenty articles, the best first. `courses`: at most three, the best first too. */
export const foundArticleListSchema = z.object({ items: z.array(foundArticleSchema), courses: z.array(foundCourseSchema) }).meta({ id: 'FoundArticleList' });
export type FoundArticleList = z.infer<typeof foundArticleListSchema>;
/** ADR-0177 §3: a path of courses before opening it: how many courses the customer sees in it, how many of them they finished, and the day they finished it, which is for good. */
const walkedPath = { id, title: z.string(), description: z.string(), language: articleLanguageSchema, courseCount: wholeFromOne, minutes, completedCount: z.int().min(0), finishedAt: instant.nullable(), givesCertificate };
/** `courseIds`: those courses, in the order of the path; each one is in `courses` of the academy. */
export const academyLearningPathSummarySchema = z.object({ ...walkedPath, courseIds: z.array(id).min(1) }).meta({ id: 'AcademyLearningPathSummary' });
export type AcademyLearningPathSummary = z.infer<typeof academyLearningPathSummarySchema>;
/** `GET /v1/me/learning-paths/:id`: a path whole, with its courses in its order. `certificateLook`: how the certificate it gives looks; `null` when it gives none. */
export const academyLearningPathSchema = z
  .object({ ...walkedPath, certificateLook: certificateLookSchema.nullable(), courses: z.array(academyCourseSummarySchema).min(1) })
  .meta({ id: 'AcademyLearningPath' });
export type AcademyLearningPath = z.infer<typeof academyLearningPathSchema>;

/** ADR-0177 §2: a section of a course as the customer goes through it: which of `articles` are in it and how many of those they completed. `language`: the one its title comes in. */
const academyCourseSectionSchema = z.object({ title: z.string(), language: articleLanguageSchema, articleIds: z.array(id).min(1), minutes, completedCount: z.int().min(0) }).meta({ id: 'AcademyCourseSection' });

/** `GET /v1/me/courses/:id` (ADR-0170 §5): a course as the customer goes through it. The order of its articles guides them and blocks nothing. `certificateLook` (§7): how the one it gives looks; `null` when it gives none. */
export const academyCourseSchema = z
  .object({ id, title: z.string(), description: z.string(), audience, image: courseImage, language: articleLanguageSchema, minutes, ...walked, certificateLook: certificateLookSchema.nullable(), articles: z.array(academyArticleSchema).min(1), sections: z.array(academyCourseSectionSchema) })
  .meta({ id: 'AcademyCourse' });
export type AcademyCourse = z.infer<typeof academyCourseSchema>;

/**
 * `GET /v1/me/academy` (ADR-0170 §2, §5, §8): what a customer finds when they open the academy. `name`: the one its product gave it; `null` while it has none, and for a group, which has
 * several. `courses`: those the customer is in the middle of first, and the ones they finished last. `current`: the first of them that is not finished, whole, which is the one they go on with;
 * `null` when none is left. `learningPaths`: the paths of courses (ADR-0177 §3), the ones in the middle first and the finished ones last. Its sections are the topics of the product that nothing contains, by name, and at the end, under the id `other` and without a `label`, what no topic leads to; for a
 * group, the aliases it offers, in its order. A course or a section with nothing to read is not there. `certificateCount`: how many `GET /v1/me/certificates` has. `companyProgress`: whether
 * `GET /v1/me/company-progress/people` answers this customer.
 */
export const academySchema = z
  .object({
    name: z.string().nullable(),
    courses: z.array(academyCourseSummarySchema),
    current: academyCourseSchema.nullable(),
    learningPaths: z.array(academyLearningPathSummarySchema),
    sections: z.array(z.object({ id: z.string(), label: z.string().nullable(), articleCount, first: z.array(academyArticleSchema.pick({ id: true, title: true, language: true, hasVideo: true }).meta({ id: 'NamedArticle' })) }).meta({ id: 'AcademySectionSummary' })),
    certificateCount: z.int().min(0),
    companyProgress: z.boolean(),
  })
  .meta({ id: 'Academy' });
export type Academy = z.infer<typeof academySchema>;

/** `GET /v1/me/academy/sections/:id`: a section whole. `articles`: those directly in it. `topics`: the ones inside it, each after the one that contains it; `depth` is 1 for those directly in the section. */
export const academySectionSchema = z
  .object({
    id: z.string(),
    label: z.string().nullable(),
    articles: z.array(academyArticleSchema),
    topics: z.array(z.object({ id, name: z.string(), depth: z.int().min(1), articles: z.array(academyArticleSchema) }).meta({ id: 'AcademyTopic' })),
  })
  .meta({ id: 'AcademySection' });
export type AcademySection = z.infer<typeof academySectionSchema>;

/** The most a customer may write in the search of the academy. */
export const MAX_ACADEMY_SEARCH = 200;
/** `POST /v1/me/article-search` (ADR-0170 §8, §11). A POST that changes nothing: what a customer looks for travels in the body only, and is neither kept nor logged. `language`: the one they read in, though it is looked for in every one (ADR-0172 §7). STRICT. */
export const searchArticlesRequestSchema = z.strictObject({ q: z.string().min(1).max(MAX_ACADEMY_SEARCH), language: articleLanguageSchema.optional() }).meta({ id: 'SearchArticlesRequest' });
export type SearchArticlesRequest = z.infer<typeof searchArticlesRequestSchema>;

/**
 * `POST /v1/knowledge/products/:productId/article-links` (ADR-0170 §4, §8), «Insertar artículo»: what whoever answers a ticket may link. A POST that changes nothing. `q`: what they look for;
 * left blank, what the product publishes. `topicId`: that of the ticket, whose articles go first. STRICT.
 */
export const articleLinksRequestSchema = z.strictObject({ q: z.string().max(MAX_ACADEMY_SEARCH), topicId: id.nullable() }).meta({ id: 'ArticleLinksRequest' });
export type ArticleLinksRequest = z.infer<typeof articleLinksRequestSchema>;

/**
 * `url` opens it in the academy of the product, for each customer in their language. `matchesTopic`: it is about the topic asked for, or about one that contains it. `language`: the original one,
 * that of `title` and `summary`; `translations`: what it is called in the others it is published in (ADR-0172 §7).
 */
export const articleLinkSchema = z
  .object({
    id,
    title: z.string(),
    summary: z.string(),
    language: articleLanguageSchema,
    translations: z.array(z.object({ language: articleLanguageSchema, title: z.string(), summary: z.string() }).meta({ id: 'ArticleLinkTranslation' })),
    url: z.string(),
    matchesTopic: z.boolean(),
  })
  .meta({ id: 'ArticleLink' });
export type ArticleLink = z.infer<typeof articleLinkSchema>;
/** At most twenty, and none while the product has no page for its academy. */
export const articleLinkListSchema = z.object({ items: z.array(articleLinkSchema) }).meta({ id: 'ArticleLinkList' });
export type ArticleLinkList = z.infer<typeof articleLinkListSchema>;

/**
 * The video of an article as a customer is offered it: with the subtitles it may be watched with, one for each language there is, and the languages it may be heard in besides that of the original
 * (ADR-0179 §6). Each of its `audios` is watched as the video is, by its id.
 */
const customerArticleVideoSchema = shownArticleVideoSchema
  .extend({ captions: z.array(z.object({ language: articleLanguageSchema, id }).meta({ id: 'OfferedCaptions' })), audios: z.array(z.object({ language: articleLanguageSchema, id }).meta({ id: 'OfferedAudio' })) })
  .meta({ id: 'CustomerArticleVideo' });
export type CustomerArticleVideo = z.infer<typeof customerArticleVideoSchema>;

const academyPlaceSchema = z.object({ id: z.string(), label: z.string().nullable() }).meta({ id: 'AcademyPlace' });

/**
 * `GET /v1/me/articles/:id`: what is published of an article, as a customer reads it. `text` is markdown of the articles' subset; its images are at `GET /v1/me/articles/:id/images/:imageId`, and
 * its `video`, shown above the text, at `.../videos/:videoId`, asked for when the customer wants to watch it (`videos` has the same one); its `captions`, at `.../captions/:captionsId`, once they turn them on. `number`: which publication of it this is, the one they
 * complete. `language`: the one it comes in, and `languages`: those it is published in, the original first (ADR-0172 §2, §3). With an `exam`, passing it is what completes it. `section`: the one of the academy where it is, with the `id` and `label` of `Academy.sections`; `null` when the academy does not offer it there.
 */
export const customerArticleSchema = z
  .object({ id, title: z.string(), summary: z.string(), text: z.string(), language: articleLanguageSchema, languages: z.array(articleLanguageSchema), number: z.int().min(1), minutes, completion, exam, givesCertificate, video: customerArticleVideoSchema.nullable(), videos: z.array(articleVideoLengthSchema), section: academyPlaceSchema.nullable(), screen: articleScreenSchema.nullable() })
  .meta({ id: 'CustomerArticle' });
export type CustomerArticle = z.infer<typeof customerArticleSchema>;

/** `PUT /v1/me/articles/:id/completion` (ADR-0170 §5), «Marcar como leído»: the customer completed this publication of the article (`number`), which completes it in every language; `language`: the one they read in (ADR-0172 §5). 409 `EXAM_REQUIRED` when passing its exam is what completes it. STRICT. */
export const completeArticleRequestSchema = z.strictObject({ number: z.int().min(1), language: articleLanguageSchema.optional() }).meta({ id: 'CompleteArticleRequest' });
export type CompleteArticleRequest = z.infer<typeof completeArticleRequestSchema>;

/** Bounds of an exam that the panel shows (ADR-0170 §6). `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_EXAM_QUESTIONS = 40;
export const MAX_QUESTION_TEXT = 300;
export const MIN_QUESTION_OPTIONS = 2;
export const MAX_QUESTION_OPTIONS = 6;
export const MAX_OPTION_TEXT = 200;
export const MAX_ATTEMPTS_PER_DAY = 10;

/** What an exam is of. */
export const examKindSchema = z.enum(['ARTICLE', 'COURSE']);
/** What a certificate is of (ADR-0177 §3): a path of courses gives one too, though it has no exam. */
export const certificateKindSchema = z.enum(['ARTICLE', 'COURSE', 'PATH']);
/** One right option, one or more, or true or false. */
export const questionKindSchema = z.enum(['ONE', 'SEVERAL', 'TRUE_FALSE']);

/** How an attempt went. `missed`: its questions that are still asked the way they were, each with the article where it is reviewed, while the customer reads it. Never which answer was right. */
export const examResultSchema = z
  .object({
    answeredAt: instant,
    right: z.int().min(0),
    total: wholeFromOne,
    needed: wholeFromOne,
    passed: z.boolean(),
    missed: z.array(z.object({ text: z.string(), article: z.object({ id, title: z.string() }).nullable() }).meta({ id: 'MissedQuestion' })),
  })
  .meta({ id: 'ExamResult' });
export type ExamResult = z.infer<typeof examResultSchema>;

/**
 * `GET /v1/me/exams/:id` (ADR-0170 §6): the exam of an article or of a course, as the customer has it now; also what answers an attempt. `number`: which exam it is, and `attempt`: which of
 * their attempts comes next, both named when they answer it. `needed`: how many right answers pass it. `questions`: without what is right, and none once they passed it (`passedAt`) or while
 * they have no attempt left, until `nextAttemptAt`. `last`: how their last attempt went. `hasCertificate`: they did all it takes for the certificate of this article or course (§7). `language`: the
 * one it asks in, whole; the original when it is not all said in the one asked for, or not in the article (ADR-0172 §6).
 */
export const customerExamSchema = z
  .object({
    id,
    kind: examKindSchema,
    title: z.string(),
    language: articleLanguageSchema,
    number: wholeFromOne,
    questionCount: wholeFromOne,
    needed: wholeFromOne,
    passedAt: instant.nullable(),
    hasCertificate: z.boolean(),
    attempt: wholeFromOne,
    attemptsPerDay: wholeFromOne,
    attemptsLeft: z.int().min(0),
    nextAttemptAt: instant.nullable(),
    questions: z.array(z.object({ id, kind: questionKindSchema, text: z.string(), options: z.array(z.object({ id, text: z.string() }).meta({ id: 'AskedOption' })) }).meta({ id: 'AskedQuestion' })),
    last: examResultSchema.nullable(),
  })
  .meta({ id: 'CustomerExam' });
export type CustomerExam = z.infer<typeof customerExamSchema>;

/**
 * `POST /v1/me/exams/:id/attempts` (ADR-0170 §6). `chosen`: the ids of the options, or `TRUE` or `FALSE`. It is corrected in the API and forgotten; a question that is left out is missed.
 * `language`: the one they read in, which changes neither what is right nor how many attempts they have (ADR-0172 §6).
 * 409, and no attempt is spent: `EXAM_CHANGED` when `number` or `attempt` is not theirs any more, `EXAM_ALREADY_ANSWERED` when the attempt was sent before, `EXAM_ATTEMPTS_EXHAUSTED`. STRICT.
 */
export const answerExamRequestSchema = z
  .strictObject({
    number: wholeFromOne,
    attempt: wholeFromOne,
    language: articleLanguageSchema.optional(),
    answers: z.array(z.strictObject({ questionId: id, chosen: z.array(z.string().min(1).max(36)).max(MAX_QUESTION_OPTIONS) })).max(MAX_EXAM_QUESTIONS),
  })
  .meta({ id: 'AnswerExamRequest' });
export type AnswerExamRequest = z.infer<typeof answerExamRequestSchema>;

/**
 * ADR-0170 §7: what a certificate says of what the customer did, under the `id` of the article or the course it is of. `examNumber`: which exam they passed, the version of the certificate; `null`
 * when they completed a course that asked for none. `earnedOn`: the day it was where the product is. `annulledAt`: when it was annulled, for good; `null` while it is valid.
 */
const earned = { id, kind: certificateKindSchema, title: z.string(), academyName: z.string(), examNumber: wholeFromOne.nullable(), earnedOn: z.iso.date(), annulledAt: instant.nullable() };
/** What a certificate is drawn with, besides what it says. */
const drawn = {
  ...look,
  signature: certificateSignatureSchema.nullable(),
  publicLink: z.object({ shared: z.boolean(), url: z.string().nullable() }).meta({ id: 'CertificatePublicLink' }).nullable(),
};
/**
 * `name`: the one it was issued with; before it is, what the product calls the person now; `null` without one. `design`, `brand`, `signature` and `publicLink`: as `CustomerCertificate` has them;
 * one that was never opened has the signature it would take, and is not shared.
 */
export const offeredCertificateSchema = z.object({ ...earned, name: z.string().nullable(), ...drawn }).meta({ id: 'OfferedCertificate' });
export type OfferedCertificate = z.infer<typeof offeredCertificateSchema>;
/** `GET /v1/me/certificates`, «Mis certificados»: the last one first. The ones the customer earned are here also before they open them, which is what issues them. */
export const offeredCertificateListSchema = z.object({ items: z.array(offeredCertificateSchema) }).meta({ id: 'OfferedCertificateList' });
export type OfferedCertificateList = z.infer<typeof offeredCertificateListSchema>;
/**
 * `PUT /v1/me/certificates/:id`, `PUT .../name` and `PUT .../public-link`: a certificate as it was issued. `name`: that of the person. `currentName`: what their product calls them now; when it
 * is another one, the certificate can be issued again with it; `null` while it sends none. `design` and `brand`: how its product has its
 * certificates look now. `signature`: the one it was issued with; `null` without one, and once it was annulled. `publicLink`: whether the person made it public, and the address of its page
 * while it answers: `null` when they did and their product keeps them private now. The whole of it is `null` when there is nothing to decide: the product does not offer it, or the certificate
 * was annulled, and it is not public. `qr`: the QR code of `publicLink.url`, its side in modules and the dark ones as an SVG path, with no quiet zone; `null` while there is no address, and
 * once it was annulled.
 */
export const customerCertificateSchema = z
  .object({
    ...earned,
    ...drawn,
    name: z.string(),
    currentName: z.string().nullable(),
    issuedAt: instant,
    qr: z.object({ size: wholeFromOne, path: z.string() }).meta({ id: 'CertificateQr' }).nullable(),
  })
  .meta({ id: 'CustomerCertificate' });
export type CustomerCertificate = z.infer<typeof customerCertificateSchema>;

/** A page of people, at `GET /v1/me/company-progress/people` (ADR-0170 §10). STRICT. */
export const listCompanyPeopleQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListCompanyPeopleQuery = z.infer<typeof listCompanyPeopleQuerySchema>;
/** The same at `GET /v1/me/company-progress/subjects/:id`, whose subject is told of in `language` (ADR-0172 §2). STRICT. */
export const companySubjectQuerySchema = listCompanyPeopleQuerySchema.extend({ language: articleLanguageSchema.optional() });
export type CompanySubjectQuery = z.infer<typeof companySubjectQuerySchema>;
/** `null` when their product sends none that others may read, as an address in its place. */
const personName = z.string().nullable();
/**
 * ADR-0170 §10: somebody who belongs now to the company of the customer and completed or passed something: how many paths of courses, courses and articles they completed, how many exams they passed, and the last day
 * they did any of it. Never their e-mail, a mark, an answer nor an exam they did not pass.
 */
export const companyPersonSummarySchema = z.object({ id, name: personName, courseCount: z.int().min(0), articleCount: z.int().min(0), examCount: z.int().min(0), learningPathCount: z.int().min(0), lastAt: instant }).meta({ id: 'CompanyPersonSummary' });
export type CompanyPersonSummary = z.infer<typeof companyPersonSummarySchema>;
/** By name, and at the end whoever has none to show. `total` counts them all. When whoever a page ended with is no longer there the next one is the first again, so a person may come twice: show them once. */
export const companyPersonListSchema = z.object({ total: z.int().min(0), items: z.array(companyPersonSummarySchema), nextCursor: z.string().nullable() }).meta({ id: 'CompanyPersonList' });
export type CompanyPersonList = z.infer<typeof companyPersonListSchema>;
/** What somebody did of an article, of a course or of a path the customers read now. `completedAt`: when they completed it. `passedAt`: when they passed its exam. One of the two is always there. */
export const accomplishmentSchema = z.object({ id, title: z.string(), completedAt: instant.nullable(), passedAt: instant.nullable() }).meta({ id: 'Accomplishment' });
export type Accomplishment = z.infer<typeof accomplishmentSchema>;
/** `GET /v1/me/company-progress/people/:id`: one of them, with what they did, the last one first. */
export const companyPersonSchema = z.object({ id, name: personName, learningPaths: z.array(accomplishmentSchema), courses: z.array(accomplishmentSchema), articles: z.array(accomplishmentSchema) }).meta({ id: 'CompanyPerson' });
export type CompanyPerson = z.infer<typeof companyPersonSchema>;
/**
 * ADR-0170 §10: an article or a course that somebody of the company completed or passed the exam of: how many people did each, and the last day any of them did. What nobody did is not said, nor who
 * is missing.
 */
export const companySubjectSummarySchema = z.object({ kind: certificateKindSchema, id, title: z.string(), completedCount: z.int().min(0), passedCount: z.int().min(0), lastAt: instant }).meta({ id: 'CompanySubjectSummary' });
export type CompanySubjectSummary = z.infer<typeof companySubjectSummarySchema>;
/** `GET /v1/me/company-progress/subjects`: the paths of courses first, then the courses, then the articles, each kind by title. */
export const companySubjectListSchema = z.object({ items: z.array(companySubjectSummarySchema) }).meta({ id: 'CompanySubjectList' });
export type CompanySubjectList = z.infer<typeof companySubjectListSchema>;
/** Somebody who completed it, passed its exam or both, and when. One of the two days is always there. */
export const subjectPersonSchema = z.object({ id, name: personName, completedAt: instant.nullable(), passedAt: instant.nullable() }).meta({ id: 'SubjectPerson' });
export type SubjectPerson = z.infer<typeof subjectPersonSchema>;
/** `GET /v1/me/company-progress/subjects/:id`: one of them, with a page of who did it, in the order of `CompanyPersonList` and with the same care: a person may come twice. */
export const companySubjectSchema = companySubjectSummarySchema.extend({ items: z.array(subjectPersonSchema), nextCursor: z.string().nullable() }).meta({ id: 'CompanySubject' });
export type CompanySubject = z.infer<typeof companySubjectSchema>;
/** `PUT /v1/me/certificates/:id/public-link`, «Es público»: whether anybody with its link may read it. STRICT. */
export const shareCertificateRequestSchema = z.strictObject({ shared: z.boolean() }).meta({ id: 'ShareCertificateRequest' });
export type ShareCertificateRequest = z.infer<typeof shareCertificateRequestSchema>;
/** `GET /v1/public/certificates/:code`: the page of a certificate, by the code at random of its link. What is no code gets a page too. */
export const certificateCodePathSchema = z.object({ code: z.string().min(1) });

/** Where a customer opened an article: in the request they were writing, which offered it to them, or in the academy. */
export const articlePlaceSchema = z.enum(['REQUEST', 'ACADEMY']);
/** `PUT /v1/me/articles/:id/reading` (ADR-0170 §3, §4): the customer opened an article, or answered «¿Resolvió tu consulta?», in a request, or «¿Te sirvió?», in the academy (`resolved`). `language`: the one they read in; another one is the same reading (ADR-0172 §3). STRICT. */
export const recordArticleReadingRequestSchema = z.strictObject({ place: articlePlaceSchema, resolved: z.boolean().optional(), language: articleLanguageSchema.optional() }).meta({ id: 'RecordArticleReadingRequest' });
export type RecordArticleReadingRequest = z.infer<typeof recordArticleReadingRequestSchema>;

/**
 * What the customer read in the day before a ticket, each article once, as they read it last. `resolved` is their answer to what that `place` asks, and `null` when they gave none. An
 * article that is not `published` any more keeps the title they read, and opens for nobody but who writes in Dojo.
 */
export const ticketArticleReadingSchema = z.object({ articleId: id, title: z.string(), place: articlePlaceSchema, readAt: instant, resolved: z.boolean().nullable(), published: z.boolean() }).meta({ id: 'TicketArticleReading' });
export type TicketArticleReading = z.infer<typeof ticketArticleReadingSchema>;

export const ticketArticleReadingListSchema = z.object({ items: z.array(ticketArticleReadingSchema) }).meta({ id: 'TicketArticleReadingList' });
export type TicketArticleReadingList = z.infer<typeof ticketArticleReadingListSchema>;

/**
 * ADR-0170 §10: the last articles a person opened in a product, for anybody with a role in Desk in it. `completed`: the academy has the article as completed by them in that product.
 */
export const contactArticleReadingSchema = ticketArticleReadingSchema.extend({ productId: id, completed: z.boolean() }).meta({ id: 'ContactArticleReading' });
export type ContactArticleReading = z.infer<typeof contactArticleReadingSchema>;

/** Ten at most in each product, all in one list, the last one first. */
export const contactArticleReadingListSchema = z.object({ items: z.array(contactArticleReadingSchema) }).meta({ id: 'ContactArticleReadingList' });
export type ContactArticleReadingList = z.infer<typeof contactArticleReadingListSchema>;

const tally = z.int().min(0);
/**
 * ADR-0170 §10: how much the academy of a product keeps of a person: what they opened (`readings`) and the `attempts` they made at exams, each forgotten after twelve months; and the articles
 * they `completed`, the exams they `passed` and the `certificates` they were issued, which stay until they are erased.
 */
export const readerDataSchema = z.object({ productId: id, readings: tally, completed: tally, passed: tally, attempts: tally, certificates: tally }).meta({ id: 'ReaderData' });
export type ReaderData = z.infer<typeof readerDataSchema>;

/** A product that keeps nothing of them is not named. */
export const readerDataListSchema = z.object({ items: z.array(readerDataSchema) }).meta({ id: 'ReaderDataList' });
export type ReaderDataList = z.infer<typeof readerDataListSchema>;
/** `opened`: the times somebody opened an article; the same person again within a day is the same time. `resolved` and `unresolved`: what they answered; whoever left without answering is in `opened` alone, and is no yes. */
export const articleAnswerTallySchema = z.object({ opened: tally, resolved: tally, unresolved: tally }).meta({ id: 'ArticleAnswerTally' });
/**
 * ADR-0170 §4: what the indicators count. `shown`: the requests being written it was shown in; `opened`, `resolved` and `unresolved`, in those requests, to «¿Resolvió tu consulta?»;
 * `tickets`: those its readers opened in the day after, each counted once. `academy` is apart, what was opened in the academy and answered to «¿Te sirvió?» (§3).
 */
export const articleTallySchema = z.object({ shown: tally, ...articleAnswerTallySchema.shape, tickets: tally, academy: articleAnswerTallySchema }).meta({ id: 'ArticleTally' });
export type ArticleTally = z.infer<typeof articleTallySchema>;

/** `topicIds`: those the customers find it by now, so none when it is not `published`. */
export const articleIndicatorSchema = z
  .object({
    articleId: id,
    title: z.string(),
    published: z.boolean(),
    topicIds: z.array(id),
    ...articleTallySchema.shape,
    /** `null` while it is not published. */
    reviewOn: z.iso.date().nullable(),
    /**
     * Why it is «por mejorar», in this order, empty when it needs nothing: a third or more of the answers of the period said «No», at least 1 of 10 readings in a request ended in a ticket, or
     * its review day is within 14 days or passed, whatever the period.
     */
    improve: z.array(z.enum(['ANSWERS', 'TICKETS', 'REVIEW_DUE', 'REVIEW_OVERDUE'])),
  })
  .meta({ id: 'ArticleIndicator' });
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

/** Bounds of a course that the panel shows (ADR-0170 §5). `apps/api/test/knowledge-contract-limits.spec.ts` ties them to the domain's. */
export const MAX_COURSE_TITLE = 120;
export const MAX_COURSE_DESCRIPTION = 300;
export const MAX_COURSE_AUDIENCE = 120;
export const MAX_COURSE_ARTICLES = 50;
export const MAX_COURSE_SECTIONS = 20;

/**
 * What an editor puts together (ADR-0170 §5): `articleIds` in the order the customers are guided through them, each once. The wire takes a coarse length: the domain counts characters and names
 * the field it refuses. A draft needs a title only; publishing needs a description and an article the customers read now. `certificate`: whoever finishes it is given one (§7), once the academy
 * has a name. `language`: that of the title and the description, Spanish in a new one, and `translations` what they say in others, all of them: a customer is told of the course in one that is whole
 * (ADR-0172 §5). `audience` (ADR-0178 §2): who it is for, in a line that may be empty, and in each translation too. `sections` (ADR-0177 §2): none, or all of `articleIds` split among them in their order, each with its title in other languages; an empty list takes them away. `image` (ADR-0182 §2):
 * the one it is shown with, `null` for the automatic drawing. Audience, languages, sections and image left out stay as they are, but a course with sections whose `articleIds` change needs them. STRICT.
 */
const writtenCourseSectionSchema = z.strictObject({
  title: z.string().max(4 * MAX_COURSE_TITLE),
  translations: z.array(z.strictObject({ language: articleLanguageSchema, title: z.string().max(4 * MAX_COURSE_TITLE) })).max(articleLanguageSchema.options.length),
  articleIds: z.array(id).max(MAX_COURSE_ARTICLES),
});

const writtenAudience = z.string().max(4 * MAX_COURSE_AUDIENCE).optional();
const courseContentSchema = z.strictObject({
  title: z.string().max(4 * MAX_COURSE_TITLE),
  description: z.string().max(4 * MAX_COURSE_DESCRIPTION),
  audience: writtenAudience,
  articleIds: z.array(id).max(MAX_COURSE_ARTICLES),
  certificate: z.boolean(),
  language: articleLanguageSchema.optional(),
  translations: z.array(z.strictObject({ language: articleLanguageSchema, title: z.string().max(4 * MAX_COURSE_TITLE), description: z.string().max(4 * MAX_COURSE_DESCRIPTION), audience: writtenAudience })).max(articleLanguageSchema.options.length).optional(),
  sections: z.array(writtenCourseSectionSchema).max(MAX_COURSE_SECTIONS).optional(),
  image: courseImage.optional(),
});

/** `POST /v1/knowledge/courses`: a new draft of a product. */
export const createCourseRequestSchema = courseContentSchema.extend({ productId: id }).meta({ id: 'CreateCourseRequest' });
export type CreateCourseRequest = z.infer<typeof createCourseRequestSchema>;
/** `PUT /v1/knowledge/courses/:id`. `expectedVersion` is the version the caller read: the course changed since is a 409 `CONCURRENT_MODIFICATION`, and nothing is written. */
export const saveCourseRequestSchema = courseContentSchema.extend({ expectedVersion }).meta({ id: 'SaveCourseRequest' });
export type SaveCourseRequest = z.infer<typeof saveCourseRequestSchema>;
/** `POST /v1/knowledge/courses/:id/publish`, `archive` and `restore`. */
export const changeCourseRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeCourseRequest' });
export type ChangeCourseRequest = z.infer<typeof changeCourseRequestSchema>;

/** The version the course is left with: what the next change names. */
export const courseSavedSchema = z.object({ version: z.int() }).meta({ id: 'CourseSaved' });
export type CourseSaved = z.infer<typeof courseSavedSchema>;
export const courseCreatedSchema = z.object({ id, version: z.int() }).meta({ id: 'CourseCreated' });
export type CourseCreated = z.infer<typeof courseCreatedSchema>;

export const listCoursesQuerySchema = z.strictObject({ productId: id });
export type ListCoursesQuery = z.infer<typeof listCoursesQuerySchema>;

/** One row of `GET /v1/knowledge/courses`. Its states are those of an article. `finishers`: how many people finished it. `exam`: only while it is on. `languages`: those the customers are told of it in, the one of the title first. `minutes`: what the articles the customers read of it take, in their original language; `null` when they read none. */
export const courseListItemSchema = z
  .object({ id, status: articleStatusSchema, title: z.string(), languages: z.array(articleLanguageSchema), articleIds: z.array(id), minutes: minutes.nullable(), certificate: z.boolean(), image: courseImage, exam: z.object({ questionCount: z.int().min(0) }).nullable(), finishers: tally, updatedAt: instant, updatedBy: articlePersonSchema.nullable() })
  .meta({ id: 'CourseListItem' });
export type CourseListItem = z.infer<typeof courseListItemSchema>;
/** The courses of a product, the last changed first. A product keeps at most 100, so there are no pages. */
export const courseListSchema = z.object({ items: z.array(courseListItemSchema) }).meta({ id: 'CourseList' });
export type CourseList = z.infer<typeof courseListSchema>;

/** `GET /v1/knowledge/courses/:id`. Every article it has is there, the ones the customers do not read now included. */
export const courseSchema = z
  .object({
    id,
    productId: id,
    version: z.int(),
    status: articleStatusSchema,
    title: z.string(),
    description: z.string(),
    audience: z.string(),
    articleIds: z.array(id),
    certificate: z.boolean(),
    language: articleLanguageSchema,
    translations: z.array(z.object({ language: articleLanguageSchema, title: z.string(), description: z.string(), audience: z.string() }).meta({ id: 'CourseTranslation' })),
    sections: z.array(z.object({ title: z.string(), translations: z.array(z.object({ language: articleLanguageSchema, title: z.string() }).meta({ id: 'CourseSectionTranslation' })), articleIds: z.array(id) }).meta({ id: 'CourseSection' })),
    image: courseImage,
    updatedAt: instant,
    updatedBy: articlePersonSchema.nullable(),
  })
  .meta({ id: 'Course' });
export type Course = z.infer<typeof courseSchema>;

/** Bound of a path of courses that the panel shows (ADR-0177 §3); its words have those of a course. */
export const MAX_PATH_COURSES = 20;

/**
 * What an editor puts together (ADR-0177 §3): courses of one product, `courseIds` in the order they are taken, each once. As a course: a draft needs a title only, and publishing a description and
 * a published course. `certificate`: whoever finishes it is given one, apart from those of its courses, once the academy has a name. Languages left out stay as they are. STRICT.
 */
const learningPathContentSchema = z.strictObject({
  title: z.string().max(4 * MAX_COURSE_TITLE),
  description: z.string().max(4 * MAX_COURSE_DESCRIPTION),
  courseIds: z.array(id).max(MAX_PATH_COURSES),
  certificate: z.boolean(),
  language: articleLanguageSchema.optional(),
  translations: z.array(z.strictObject({ language: articleLanguageSchema, title: z.string().max(4 * MAX_COURSE_TITLE), description: z.string().max(4 * MAX_COURSE_DESCRIPTION) })).max(articleLanguageSchema.options.length).optional(),
});

/** `POST /v1/knowledge/learning-paths`: a new draft of a product. */
export const createLearningPathRequestSchema = learningPathContentSchema.extend({ productId: id }).meta({ id: 'CreateLearningPathRequest' });
export type CreateLearningPathRequest = z.infer<typeof createLearningPathRequestSchema>;
/** `PUT /v1/knowledge/learning-paths/:id`. */
export const saveLearningPathRequestSchema = learningPathContentSchema.extend({ expectedVersion }).meta({ id: 'SaveLearningPathRequest' });
export type SaveLearningPathRequest = z.infer<typeof saveLearningPathRequestSchema>;
/** `POST /v1/knowledge/learning-paths/:id/publish`, `archive` and `restore`. */
export const changeLearningPathRequestSchema = z.strictObject({ expectedVersion }).meta({ id: 'ChangeLearningPathRequest' });
export type ChangeLearningPathRequest = z.infer<typeof changeLearningPathRequestSchema>;

export const learningPathSavedSchema = z.object({ version: z.int() }).meta({ id: 'LearningPathSaved' });
export type LearningPathSaved = z.infer<typeof learningPathSavedSchema>;
export const learningPathCreatedSchema = z.object({ id, version: z.int() }).meta({ id: 'LearningPathCreated' });
export type LearningPathCreated = z.infer<typeof learningPathCreatedSchema>;

export const listLearningPathsQuerySchema = z.strictObject({ productId: id });
export type ListLearningPathsQuery = z.infer<typeof listLearningPathsQuerySchema>;

/** One row of `GET /v1/knowledge/learning-paths`, as that of a course. */
export const learningPathListItemSchema = z
  .object({ id, status: articleStatusSchema, title: z.string(), languages: z.array(articleLanguageSchema), courseIds: z.array(id), certificate: z.boolean(), finishers: tally, updatedAt: instant, updatedBy: articlePersonSchema.nullable() })
  .meta({ id: 'LearningPathListItem' });
export type LearningPathListItem = z.infer<typeof learningPathListItemSchema>;
/** The paths of a product, the last changed first. A product keeps at most 50, so there are no pages. */
export const learningPathListSchema = z.object({ items: z.array(learningPathListItemSchema) }).meta({ id: 'LearningPathList' });
export type LearningPathList = z.infer<typeof learningPathListSchema>;

/** `GET /v1/knowledge/learning-paths/:id`. Every course it has is there, the ones the customers do not see now included. */
export const learningPathSchema = z
  .object({
    id,
    productId: id,
    version: z.int(),
    status: articleStatusSchema,
    title: z.string(),
    description: z.string(),
    courseIds: z.array(id),
    certificate: z.boolean(),
    language: articleLanguageSchema,
    translations: z.array(z.object({ language: articleLanguageSchema, title: z.string(), description: z.string() }).meta({ id: 'LearningPathTranslation' })),
    updatedAt: instant,
    updatedBy: articlePersonSchema.nullable(),
  })
  .meta({ id: 'LearningPath' });
export type LearningPath = z.infer<typeof learningPathSchema>;

export const listCompletersQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListCompletersQuery = z.infer<typeof listCompletersQuerySchema>;

/** ADR-0170 §7: the certificate somebody was issued, for the editors. `annulment`: when it was annulled, for good, and why, which only the team reads; `null` while it is valid. */
export const issuedCertificateSchema = z.object({ id, issuedAt: instant, annulment: z.object({ at: instant, reason: z.string() }).nullable() }).meta({ id: 'IssuedCertificate' });
export type IssuedCertificate = z.infer<typeof issuedCertificateSchema>;
export const MAX_ANNULMENT_REASON = 300;
/** `POST /v1/knowledge/certificates/:id/annulment` (ADR-0170 §7). The wire takes a coarse length: the domain counts characters. STRICT. */
export const annulCertificateRequestSchema = z.strictObject({ reason: z.string().max(4 * MAX_ANNULMENT_REASON) }).meta({ id: 'AnnulCertificateRequest' });
export type AnnulCertificateRequest = z.infer<typeof annulCertificateRequestSchema>;

/** Somebody who completed an article, finished a course or passed an exam (ADR-0170 §9), with their company now; never their e-mail. `certificate`: the one they were issued of it; `null` while they never opened one. */
export const completerSchema = z.object({ contactId: id, name: z.string(), company: z.string().nullable(), completedAt: instant, certificate: issuedCertificateSchema.nullable(), ...frozenMark }).meta({ id: 'Completer' });
export type Completer = z.infer<typeof completerSchema>;
/**
 * `GET /v1/knowledge/articles/:id/completions`, `GET /v1/knowledge/courses/:id/completions` and `GET /v1/knowledge/exams/:kind/:id/passes`: who did, the last one first. `total` counts
 * them all. A page may be shorter than what was asked, also when there is a next one: follow `nextCursor`, never the size of the page.
 */
export const completerListSchema = z.object({ total: tally, items: z.array(completerSchema), nextCursor: z.string().nullable() }).meta({ id: 'CompleterList' });
export type CompleterList = z.infer<typeof completerListSchema>;

/** `right`: whoever chooses it is right. */
const questionOption = { id, text: z.string(), right: z.boolean() };
/** `options`: none in one of true or false, whose right one is `answer`. `reviewArticleId`: the article of the course where whoever misses it reviews it; `null` in the exam of an article, which is that one. */
const question = { id, kind: questionKindSchema, answer: z.boolean().nullable(), reviewArticleId: id.nullable() };

const writtenTranslations = z
  .array(
    z.strictObject({
      language: articleLanguageSchema,
      text: z.string().max(4 * MAX_QUESTION_TEXT),
      options: z.array(z.strictObject({ id, text: z.string().max(4 * MAX_OPTION_TEXT) })).max(MAX_QUESTION_OPTIONS),
      confirmed: z.boolean().optional(),
    }),
  )
  .max(articleLanguageSchema.options.length);
/** `outdated`: the question changed its words since, so nobody is asked it in this language. An option without words yet has an empty `text`. */
const questionTranslation = z
  .object({ language: articleLanguageSchema, text: z.string(), options: z.array(z.object({ id, text: z.string() }).meta({ id: 'ExamOptionTranslation' })), outdated: z.boolean() })
  .meta({ id: 'ExamQuestionTranslation' });

/**
 * `PUT /v1/knowledge/exams/:kind/:id` (ADR-0170 §6, §9): the whole exam of an article or of a course. `enabled`: the customers are asked for it, as it is saved; while it is off it may be half
 * written. `certificate`: whoever passes that of an article is given one (§7), once the academy has a name; that of a course has none of its own. `expectedVersion` is the version the caller read,
 * 0 while nobody wrote it. The ids of the questions and of their options are the caller's, and what keeps its id is the same one. The wire takes a coarse length and any number: the domain names
 * the field, and the question, it refuses. `translations` (ADR-0172 §6): what each question says in other languages than that of its article or course, all of them; left out, they stay as they are. A
 * question that changes its words leaves them to be updated, unless they are corrected in the same request or `confirmed`, «Sigue al día». STRICT.
 */
export const saveExamRequestSchema = z
  .strictObject({
    expectedVersion: z.int().min(0),
    enabled: z.boolean(),
    passMark: z.int(),
    attemptsPerDay: z.int(),
    shuffled: z.boolean(),
    certificate: z.boolean(),
    questions: z
      .array(z.strictObject({ ...question, text: z.string().max(4 * MAX_QUESTION_TEXT), options: z.array(z.strictObject({ ...questionOption, text: z.string().max(4 * MAX_OPTION_TEXT) })).max(MAX_QUESTION_OPTIONS), translations: writtenTranslations.optional() }))
      .max(MAX_EXAM_QUESTIONS),
  })
  .meta({ id: 'SaveExamRequest' });
export type SaveExamRequest = z.infer<typeof saveExamRequestSchema>;
/** The version the exam is left with: what the next change names. */
export const examSavedSchema = z.object({ version: z.int() }).meta({ id: 'ExamSaved' });
export type ExamSaved = z.infer<typeof examSavedSchema>;

/**
 * `GET /v1/knowledge/exams/:kind/:id`: the exam with what is right in it, for its editors. `version` is 0 while nobody wrote it. `articles`: where its questions may be reviewed, those of the
 * course in its order; none for an article. How it goes tells of people, each counted once, in the attempts that are kept (twelve months), and never who: how many took it (`answered`) and
 * `passed`, and of each question how many were `asked` it as it is now and `missed` it. `language`: the original one of its article or course, which its questions are in; a customer is asked it in
 * another one while every question is all said in it, and none is `outdated` (ADR-0172 §6).
 */
export const examSchema = z
  .object({
    id,
    kind: examKindSchema,
    productId: id,
    title: z.string(),
    language: articleLanguageSchema,
    version: z.int().min(0),
    number: wholeFromOne,
    enabled: z.boolean(),
    passMark: wholeFromOne.max(100),
    attemptsPerDay: wholeFromOne,
    shuffled: z.boolean(),
    certificate: z.boolean(),
    questions: z.array(z.object({ ...question, text: z.string(), options: z.array(z.object(questionOption).meta({ id: 'ExamQuestionOption' })), translations: z.array(questionTranslation), asked: tally, missed: tally }).meta({ id: 'ExamQuestion' })),
    articles: z.array(z.object({ id, title: z.string(), published: z.boolean() }).meta({ id: 'ExamArticle' })),
    answered: tally,
    passed: tally,
    updatedAt: instant.nullable(),
    updatedBy: articlePersonSchema.nullable(),
  })
  .meta({ id: 'Exam' });
export type Exam = z.infer<typeof examSchema>;
