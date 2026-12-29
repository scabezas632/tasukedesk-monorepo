import { DomainError } from '../../shared/kernel/domain-error.js';

/** `REQUIRED`: there is nothing to read. `TOO_MANY` lines, `TOO_LONG` a text, `INVALID` when a line is read. `AFTER_THE_VIDEO`: they go on once it ended, so they are of another one. */
export type ArticleCaptionsRefusal = 'REQUIRED' | 'TOO_MANY' | 'TOO_LONG' | 'INVALID' | 'AFTER_THE_VIDEO';

/** ADR-0179 §5: what was sent as the subtitles of a video breaks a rule. Names a fixed reason, never what they say. */
export class InvalidArticleCaptionsError extends DomainError {
  readonly code = 'INVALID_ARTICLE_CAPTIONS';
  constructor(readonly reason: ArticleCaptionsRefusal) {
    super(`Invalid article captions (${reason})`, { problemField: { field: 'cues', reason } });
  }
}

/** No such subtitles, or some the caller may not read: a 404 either way, as with the videos. */
export class ArticleCaptionsNotFoundError extends DomainError {
  readonly code = 'ARTICLE_CAPTIONS_NOT_FOUND';
  constructor() {
    super('No such article captions');
  }
}

/** ADR-0179 §7: nobody connected a service that writes subtitles to this installation. */
export class CaptionGeneratorNotConfiguredError extends DomainError {
  readonly code = 'CAPTION_GENERATOR_NOT_CONFIGURED';
  constructor() {
    super('This installation has no service that writes subtitles');
  }
}
