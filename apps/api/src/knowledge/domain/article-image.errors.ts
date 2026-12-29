import { DomainError } from '../../shared/kernel/domain-error.js';

/** Over `MAX_ARTICLE_IMAGE_BYTES`. */
export class ArticleImageTooLargeError extends DomainError {
  readonly code = 'ARTICLE_IMAGE_TOO_LARGE';
  constructor() {
    super('The image is too large');
  }
}

/** Not a PNG, a JPEG, a WebP nor a GIF by its bytes: neither its name nor its declared type count. */
export class UnsupportedArticleImageTypeError extends DomainError {
  readonly code = 'UNSUPPORTED_ARTICLE_IMAGE_TYPE';
  constructor() {
    super('The image is not a PNG, a JPEG, a WebP or a GIF');
  }
}

/** Nothing was sent or it does not decode; it is a PNG that moves; or it has more pixels than are decoded, those of all its frames together, whatever it weighs. */
export type ArticleImageRefusal = 'UNREADABLE' | 'ANIMATED' | 'TOO_MANY_PIXELS';

export class InvalidArticleImageError extends DomainError {
  readonly code = 'INVALID_ARTICLE_IMAGE';
  constructor(readonly reason: ArticleImageRefusal) {
    super(`Invalid article image (${reason})`, { problemField: { field: 'file', reason } });
  }
}

/**
 * No such image, or one the caller may not see: a 404 either way. Whoever only reads is told the same of an image only a draft names, one no article names and one that never existed, so
 * an image never tells them that somebody is writing (ADR-0170 §2).
 */
export class ArticleImageNotFoundError extends DomainError {
  readonly code = 'ARTICLE_IMAGE_NOT_FOUND';
  constructor() {
    super('No such article image');
  }
}
