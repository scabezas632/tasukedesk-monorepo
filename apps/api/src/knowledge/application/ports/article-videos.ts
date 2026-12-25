import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ArticleVideoQuality } from '../../domain/article-video.js';

/** The one type the videos of the articles are kept and served in. */
export const ARTICLE_VIDEO_CONTENT_TYPE = 'video/mp4';

/** An address of the store that whoever has it uses without any other credential, until it expires. It is given to who may use it, and never kept, logged nor put in an event. */
export interface TemporaryAddress {
  readonly method: 'GET' | 'PUT';
  readonly url: string;
  /** What the request must carry, as it is here: the address says so too. */
  readonly headers: Readonly<Record<string, string>>;
  readonly expiresAt: Date;
}

/** One version of a video. */
export interface ArticleVideoFile {
  readonly tenantId: TenantId;
  readonly videoId: string;
  readonly quality: ArticleVideoQuality;
}

/**
 * The files of the videos of the articles (ADR-0170 §1), configured apart from the rest: it gives addresses, not files, so a video never goes through the API. No name ever reaches it: keys
 * are ids. An installation without one keeps no videos.
 */
export interface ArticleVideoStore {
  /** Where to send a version that is not there yet, once, and only with `size` bytes and the type of a video. */
  uploadAddress(file: ArticleVideoFile, size: number): Promise<TemporaryAddress>;
  /** Where to read a version, whole or by parts. For an hour at most. */
  watchAddress(file: ArticleVideoFile): Promise<TemporaryAddress>;
  /** Whether what is there is a video of exactly `size` bytes. */
  arrived(file: ArticleVideoFile, size: number): Promise<boolean>;
  /** Every version of the video. Deleting what is not there is fine. */
  delete(tenantId: TenantId, videoId: string): Promise<void>;
}
