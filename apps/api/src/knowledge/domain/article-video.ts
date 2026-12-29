import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { newArticleFile } from './article-file.js';
import type { ArticleFile } from './article-file.js';
import { InvalidArticleVideoError } from './article-video.errors.js';

/** ADR-0170 §1: half an hour. */
export const MAX_ARTICLE_VIDEO_SECONDS = 30 * 60;
/** Not in ADR-0170: what one version may weigh. Half an hour of the heaviest one is some 1.2 GB. */
export const MAX_ARTICLE_VIDEO_BYTES = 2 * 1024 ** 3;

/** The versions a video is kept in, from the heaviest to the lightest. */
export const ARTICLE_VIDEO_QUALITIES = ['1080p', '720p', '480p'] as const;
export type ArticleVideoQuality = (typeof ARTICLE_VIDEO_QUALITIES)[number];

/** The most the longer and the shorter side of a version measure. The original is never enlarged, so they may measure less. */
const SIDES: Readonly<Record<ArticleVideoQuality, readonly [longer: number, shorter: number]>> = { '1080p': [1920, 1080], '720p': [1280, 720], '480p': [854, 480] };

export interface ArticleVideoVersion {
  readonly quality: ArticleVideoQuality;
  readonly width: number;
  readonly height: number;
  /** In bytes. */
  readonly size: number;
}

export interface ArticleVideo extends ArticleFile {
  /** ADR-0179 §6: the video whose picture it has, when it is that one heard in another language. `null` for a video of its own. */
  readonly pictureOf: string | null;
  /** In whole seconds. */
  readonly duration: number;
  /** From the heaviest to the lightest, each quality once at most. */
  readonly versions: readonly ArticleVideoVersion[];
  /** Since when every version is known to have arrived as it was announced. Until then no article names it and nobody watches it. */
  readonly readyAt: Date | null;
}

const invalid = (...of: ConstructorParameters<typeof InvalidArticleVideoError>): Result<never, InvalidArticleVideoError> => Err(new InvalidArticleVideoError(...of));
const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 1;
const fits = ({ quality, width, height }: ArticleVideoVersion): boolean => Math.max(width, height) <= SIDES[quality][0] && Math.min(width, height) <= SIDES[quality][1];

const measures = ({ quality, width, height }: ArticleVideoVersion): string => `${quality} ${String(width)}x${String(height)}`;
/** Whether both have the same versions, whatever each weighs. */
const looksLike = (picture: ArticleVideo, versions: readonly ArticleVideoVersion[]): boolean => versions.map(measures).join() === picture.versions.map(measures).join();

/**
 * ADR-0170 §1: a video as the browser that converted it announces it, before its versions are sent. `picture`: the video it is the sound of another language for (ADR-0179 §6); only the sound
 * changes, so it lasts the same, in the same versions.
 */
export function newArticleVideo(input: Pick<ArticleVideo, 'productId' | 'duration' | 'versions'>, ctx: DomainContext, picture?: ArticleVideo): Result<ArticleVideo, InvalidArticleVideoError> {
  const { productId, duration, versions } = input;
  if (!isCount(duration)) return invalid('duration', 'INVALID');
  if (duration > MAX_ARTICLE_VIDEO_SECONDS) return invalid('duration', 'TOO_LONG');
  if (versions.length === 0 || new Set(versions.map(({ quality }) => quality)).size < versions.length) return invalid('versions', 'INVALID');
  if (!versions.every((version) => [version.width, version.height, version.size].every(isCount) && fits(version))) return invalid('versions', 'INVALID');
  if (versions.some(({ size }) => size > MAX_ARTICLE_VIDEO_BYTES)) return invalid('versions', 'TOO_LARGE');
  const ordered = ARTICLE_VIDEO_QUALITIES.flatMap((quality) => versions.filter((version) => version.quality === quality).map((version) => ({ ...version })));
  if (picture !== undefined && picture.duration !== duration) return invalid('duration', 'INVALID');
  if (picture !== undefined && !looksLike(picture, ordered)) return invalid('versions', 'INVALID');
  return Ok({ ...newArticleFile(productId, ctx), pictureOf: picture?.id ?? null, duration, versions: ordered, readyAt: null });
}
