import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ArticleImageTooLargeError, InvalidArticleImageError, UnsupportedArticleImageTypeError } from '../../domain/article-image.errors.js';

/** The one type the images of the articles are kept and served in. */
export const ARTICLE_IMAGE_CONTENT_TYPE = 'image/webp';

export interface NormalizedArticleImage {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export type ArticleImageUploadRefusal = ArticleImageTooLargeError | UnsupportedArticleImageTypeError | InvalidArticleImageError;

/** Turns what somebody uploaded into the image that is kept: upright, at most 2000 px on its longer side, WebP, without the metadata of the original. */
export interface ArticleImageNormalizer {
  normalize(bytes: Uint8Array): Promise<Result<NormalizedArticleImage, ArticleImageUploadRefusal>>;
}

export interface ArticleImageContent {
  readonly size: number;
  /** Read it to its end or close it: a store may hold a connection open for it. */
  readonly content: AsyncIterable<Uint8Array>;
}

/**
 * The bytes of the images of the articles (ADR-0170 §1), in a space of the academy's own, by organization and image. No name ever reaches it: keys are ids. Writes never join a unit of
 * work, so the row of an image is written before its bytes and deleted after them.
 */
export interface ArticleImageStore {
  /** Writing an id twice replaces the content. */
  put(tenantId: TenantId, imageId: string, bytes: Uint8Array): Promise<void>;
  /** `None` when the store has nothing of the organization under the id. */
  open(tenantId: TenantId, imageId: string): Promise<Option<ArticleImageContent>>;
  /** Deleting what is not there is fine. */
  delete(tenantId: TenantId, imageId: string): Promise<void>;
}
