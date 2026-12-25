import { DomainError } from '../../shared/kernel/domain-error.js';

export type ArticleVideoField = 'duration' | 'versions';
export type ArticleVideoFieldReason = 'TOO_LONG' | 'TOO_LARGE' | 'INVALID';

/** ADR-0170 §1: what was announced of a video breaks a rule. */
export class InvalidArticleVideoError extends DomainError {
  readonly code = 'INVALID_ARTICLE_VIDEO';
  constructor(
    readonly field: ArticleVideoField,
    readonly reason: ArticleVideoFieldReason,
  ) {
    super(`Invalid article video: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** ADR-0170 §1: this installation keeps no videos. */
export class ArticleVideosNotConfiguredError extends DomainError {
  readonly code = 'ARTICLE_VIDEOS_NOT_CONFIGURED';
  constructor() {
    super('This installation has no store for the videos of the articles');
  }
}

/** What arrived of a video is not what was announced, or did not arrive: nobody can watch it yet. */
export class ArticleVideoIncompleteError extends DomainError {
  readonly code = 'ARTICLE_VIDEO_INCOMPLETE';
  constructor() {
    super('The video did not arrive whole');
  }
}

/**
 * No such video, or one the caller may not watch: a 404 either way. As with the images, whoever only reads is told the same of a video only a draft names and of one that never existed, so a
 * video never tells them that somebody is writing (ADR-0170 §2).
 */
export class ArticleVideoNotFoundError extends DomainError {
  readonly code = 'ARTICLE_VIDEO_NOT_FOUND';
  constructor() {
    super('No such article video');
  }
}
