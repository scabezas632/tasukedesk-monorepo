import type { CaptionCue } from '../../domain/article-captions.js';
import type { ArticleLanguage } from '../../domain/article.js';
import type { ArticleVideoFile } from './article-videos.js';

/** What a service is asked to write. */
export interface CaptionWork {
  /** Names it in the service too. */
  readonly id: string;
  /** The version of the video it listens to, where the installation keeps it. */
  readonly file: ArticleVideoFile;
  /** The one that is spoken: a service writes what it hears, and translates nothing. */
  readonly language: ArticleLanguage;
}

/** `UNKNOWN`: the service has nothing by that name. `WRITTEN` without a line: nobody speaks. */
export type CaptionWorkState = { readonly status: 'UNKNOWN' } | { readonly status: 'WRITING' } | { readonly status: 'WRITTEN'; readonly cues: readonly CaptionCue[] } | { readonly status: 'FAILED' };

/** The service refuses what it was asked, and would again: it lacks a permission or cannot read the video. Any other error may go away by itself. */
export class CaptionGeneratorRefusedError extends Error {
  /** `code`: the one the service gives, for the log. */
  constructor(readonly code: string) {
    super(`The service that writes subtitles refused (${code})`);
    this.name = 'CaptionGeneratorRefusedError';
  }
}

/**
 * ADR-0179 §7: a service that listens to a video and writes its subtitles. Whoever installs connects one; an installation without it offers none. It takes minutes, so it is asked and then
 * looked at, and what it kept of the video is deleted at the end.
 */
export interface CaptionGenerator {
  /** Asked twice for the same work, it does it once. */
  start(work: CaptionWork): Promise<void>;
  read(id: string): Promise<CaptionWorkState>;
  /** Deletes what the service keeps of a work: whether it has nothing left of it. `false` while it is still writing it, which it does not delete. One it does not have is fine. */
  forget(id: string): Promise<boolean>;
}
