import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { InvalidArticleCaptionsError } from './article-captions.errors.js';
import type { ArticleCaptionsRefusal } from './article-captions.errors.js';
import { newArticleFile } from './article-file.js';
import type { ArticleFile } from './article-file.js';
import type { ArticleVideo } from './article-video.js';

// Not in ADR-0179: half an hour of somebody who speaks fast, a line every second and a half, which is also what fits in one request.
export const MAX_CAPTION_CUES = 1200;
export const MAX_CAPTIONS_TEXT = 40_000;
export const MAX_CAPTION_CUE_TEXT = 500;

/** One line, and when it is read: from `start` until `end`, in milliseconds of the video. Its text is only text, whatever it looks like. */
export interface CaptionCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * ADR-0179 §5: the subtitles of ONE video in one language, which the article says. They never change: correcting a line makes others, that the draft names from then on, so what is published
 * stays as it was.
 */
export interface ArticleCaptions extends ArticleFile {
  readonly videoId: string;
  /** In the order of the video. At least one. */
  readonly cues: readonly CaptionCue[];
}

/** What is said of some subtitles before anybody reads them. */
export interface CaptionsHead {
  readonly id: string;
  readonly videoId: string;
  /** How many lines they have. */
  readonly lines: number;
}

const invalid = (reason: ArticleCaptionsRefusal): Result<never, InvalidArticleCaptionsError> => Err(new InvalidArticleCaptionsError(reason));

/** An empty line inside a text would end it in a `.vtt`. */
const textOf = (raw: string): string =>
  raw
    .split(/\r\n|\r|\n/)
    .map((line) => line.replaceAll(/\p{Cc}/gu, '').trim())
    .filter((line) => line !== '')
    .join('\n');

const isTimed = ({ start, end }: CaptionCue): boolean => Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start;

/** The subtitles of a video as somebody uploads or corrects them. A line that says nothing is left out. */
export function newArticleCaptions(video: Pick<ArticleVideo, 'id' | 'productId' | 'duration'>, lines: readonly CaptionCue[], ctx: DomainContext): Result<ArticleCaptions, InvalidArticleCaptionsError> {
  if (!lines.every(isTimed)) return invalid('INVALID');
  const cues = lines.map(({ start, end, text }) => ({ start, end, text: textOf(text) })).filter(({ text }) => text !== '');
  if (cues.length === 0) return invalid('REQUIRED');
  if (cues.length > MAX_CAPTION_CUES) return invalid('TOO_MANY');
  const lengths = cues.map(({ text }) => characterCount(text));
  if (lengths.some((length) => length > MAX_CAPTION_CUE_TEXT) || lengths.reduce((sum, length) => sum + length, 0) > MAX_CAPTIONS_TEXT) return invalid('TOO_LONG');
  // The length of a video is kept in whole seconds: the last one may not be whole.
  if (cues.some(({ start }) => start >= (video.duration + 1) * 1000)) return invalid('AFTER_THE_VIDEO');
  return Ok({ ...newArticleFile(video.productId, ctx), videoId: video.id, cues: cues.sort((a, b) => a.start - b.start) });
}
