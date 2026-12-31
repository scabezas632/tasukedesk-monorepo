import type { ArticleMarkdownRejection } from '@tasuke/contracts/article-markdown';
import { DomainError } from '../../shared/kernel/domain-error.js';

/** The input of an article the API names when it refuses it (ADR-0170 §1). */
export type ArticleField = 'productId' | 'title' | 'summary' | 'text' | 'topicIds' | 'language' | 'video' | 'captions' | 'audio' | 'screen.name' | 'screen.url' | 'ownerId' | 'reviewOn';

/** Why: missing, too long, not of the allowed form and, for the text, the rule of the markdown subset it breaks (ADR-0170 §1), too many images, or an image, a video or subtitles the product does not have. */
export type ArticleFieldReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID' | 'TOO_MANY_IMAGES' | 'IMAGE_NOT_FOUND' | 'VIDEO_NOT_FOUND' | 'CAPTIONS_NOT_FOUND' | 'AUDIO_NOT_FOUND' | ArticleMarkdownRejection;

/** ADR-0170 §1: an article breaks a rule of its content. Names the field and a fixed reason, never what was written. */
export class InvalidArticleError extends DomainError {
  readonly code = 'INVALID_ARTICLE';
  constructor(
    readonly field: ArticleField,
    readonly reason: ArticleFieldReason,
  ) {
    super(`Invalid article: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** No such article, or one the caller may not see (a 404 either way: whoever only reads never learns that a draft exists, ADR-0170 §2). */
export class ArticleNotFoundError extends DomainError {
  readonly code = 'ARTICLE_NOT_FOUND';
  constructor() {
    super('No such article');
  }
}

/** ADR-0170 §9: the caller has no role in Dojo that lets them do this in the product. */
export class ArticleNotAllowedError extends DomainError {
  readonly code = 'ARTICLE_NOT_ALLOWED';
  constructor() {
    super('The actor cannot do this with the articles of the product');
  }
}

/** No such section in the academy the caller reads, or one with nothing to read now (ADR-0170 §8). */
export class AcademySectionNotFoundError extends DomainError {
  readonly code = 'ACADEMY_SECTION_NOT_FOUND';
  constructor() {
    super('No such section of the academy');
  }
}

/** What of the settings can be written wrong. */
export type KnowledgeSettingsField = 'academyName' | 'academyUrl' | 'certificate.title.es' | 'certificate.title.en' | 'certificate.signature.name' | 'certificate.signature.role';

/** ADR-0170 §8: what a product decides of its academy breaks a rule. Names the field and a fixed reason, never what was written. */
export class InvalidKnowledgeSettingsError extends DomainError {
  readonly code = 'INVALID_KNOWLEDGE_SETTINGS';
  constructor(
    readonly field: KnowledgeSettingsField,
    readonly reason: 'TOO_LONG' | 'INVALID' | 'REQUIRED',
  ) {
    super(`Invalid settings: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** An archived article is neither edited nor published: it is restored first. */
export class ArticleArchivedError extends DomainError {
  readonly code = 'ARTICLE_ARCHIVED';
  constructor() {
    super('The article is archived');
  }
}

export class ArticleNotArchivedError extends DomainError {
  readonly code = 'ARTICLE_NOT_ARCHIVED';
  constructor() {
    super('The article is not archived');
  }
}

/** ADR-0170 §3: only what the customers read is reviewed. */
export class ArticleNotPublishedError extends DomainError {
  readonly code = 'ARTICLE_NOT_PUBLISHED';
  constructor() {
    super('The article is not published');
  }
}

/** There is no draft to publish, or none to discard: the article is as the customers read it, or was never published. */
export class ArticleWithoutChangesError extends DomainError {
  readonly code = 'ARTICLE_WITHOUT_CHANGES';
  constructor() {
    super('The article has no draft for this');
  }
}

/** The product already keeps the most articles it may (`MAX_ARTICLES`). */
export class ArticleLimitReachedError extends DomainError {
  readonly code = 'ARTICLE_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`The product already keeps ${limit} articles`);
  }
}
