import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ARTICLE_VIDEO_CONTENT_TYPE } from '../../application/ports/article-videos.js';
import type { ArticleVideoFile, ArticleVideoStore, TemporaryAddress } from '../../application/ports/article-videos.js';
import { ARTICLE_VIDEO_QUALITIES } from '../../domain/article-video.js';
import { isForbidden, isMissingOrHidden } from '../s3-objects.js';

export interface S3ArticleVideoStoreOptions {
  readonly bucket: string;
  /** The folder of the videos in the bucket (`ARTICLE_VIDEO_S3_PREFIX`), without slashes at either end; empty for the root. */
  readonly prefix: string;
  /** SSE-KMS with this key; without one, what the bucket does by itself. */
  readonly kmsKeyId?: string;
}

/** Where a version is in the bucket. Ids only. */
export function articleVideoKeyOf(prefix: string, { tenantId, videoId, quality }: ArticleVideoFile): string {
  const id = canonicalUuid(videoId);
  if (id === undefined) throw new TypeError('An article video id must be a UUID');
  return [prefix, tenantId, 'article-videos', id, quality].filter((segment) => segment !== '').join('/');
}

/** ADR-0170 §1: how long an address is good for, at most. */
const ADDRESS_SECONDS = 60 * 60;

/** An MP4 says so from its fifth byte on. */
const [START, MP4_MARK] = [12, 'ftyp'];
const isMp4 = (start: Uint8Array): boolean => Buffer.from(start).toString('latin1', 4, 8) === MP4_MARK;

/**
 * The videos of the articles in an S3 bucket, or in a service that speaks the same (ADR-0170 §1): `<prefix>/<organization>/article-videos/<video>/<quality>`. Ids only in a key. The one
 * store of the API that gives temporary addresses (the exception to ADR-0049 §4 and ADR-0072 §3): the bucket stays private, and its CORS rule lets the panel send from the browser.
 *
 * `client` calculates no checksum unless S3 requires one: by default the SDK would sign that of an empty body, and S3 would refuse every upload.
 */
export class S3ArticleVideoStore implements ArticleVideoStore {
  constructor(
    private readonly client: S3Client,
    private readonly options: S3ArticleVideoStoreOptions,
    private readonly clock: Clock,
    private readonly logger: AppLogger = new NestAppLogger(S3ArticleVideoStore.name),
  ) {}

  /** The size, the type and that nothing is there yet are part of the signature: S3 refuses anything else. */
  async uploadAddress(file: ArticleVideoFile, size: number): Promise<TemporaryAddress> {
    const { kmsKeyId } = this.options;
    const command = new PutObjectCommand({
      ...this.objectOf(file),
      ContentType: ARTICLE_VIDEO_CONTENT_TYPE,
      ContentLength: size,
      IfNoneMatch: '*',
      ...(kmsKeyId === undefined ? {} : { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: kmsKeyId }),
    });
    const headers = {
      'content-type': ARTICLE_VIDEO_CONTENT_TYPE,
      'if-none-match': '*',
      ...(kmsKeyId === undefined ? {} : { 'x-amz-server-side-encryption': 'aws:kms', 'x-amz-server-side-encryption-aws-kms-key-id': kmsKeyId }),
    };
    return { method: 'PUT', headers, ...(await this.sign(command)) };
  }

  async watchAddress(file: ArticleVideoFile): Promise<TemporaryAddress> {
    return { method: 'GET', headers: {}, ...(await this.sign(new GetObjectCommand(this.objectOf(file)))) };
  }

  async arrived(file: ArticleVideoFile, size: number): Promise<boolean> {
    try {
      const { Body, ContentRange, ContentType } = await this.client.send(new GetObjectCommand({ ...this.objectOf(file), Range: `bytes=0-${START - 1}` }));
      const start = await Body?.transformToByteArray();
      return ContentRange === `bytes 0-${START - 1}/${size}` && ContentType === ARTICLE_VIDEO_CONTENT_TYPE && start !== undefined && isMp4(start);
    } catch (error) {
      if (!isMissingOrHidden(error)) throw error;
      // S3 does not tell a hidden missing object from a policy that denies the read (a key policy, KMS): it did not arrive, and it is made visible.
      if (isForbidden(error)) this.logger.warn('article_video_read_forbidden', { code: error.name });
      return false;
    }
  }

  async delete(tenantId: TenantId, videoId: string): Promise<void> {
    for (const quality of ARTICLE_VIDEO_QUALITIES) await this.client.send(new DeleteObjectCommand(this.objectOf({ tenantId, videoId, quality }))); // S3 answers 204 for a missing object too
  }

  /** An address ends with the credentials that signed it, and those of a role do not last (IRSA). S3 looks at the time when a request starts, so a long one is never cut. */
  private async sign(command: PutObjectCommand | GetObjectCommand): Promise<Pick<TemporaryAddress, 'url' | 'expiresAt'>> {
    const signedAt = Math.floor(this.clock.now().getTime() / 1000);
    const { expiration } = await this.client.config.credentials();
    const expiresIn = Math.min(ADDRESS_SECONDS, expiration === undefined ? Infinity : Math.max(1, Math.floor(expiration.getTime() / 1000) - signedAt));
    const url = await getSignedUrl(this.client, command, { expiresIn, signingDate: new Date(signedAt * 1000), signableHeaders: new Set(['host', 'content-type', 'content-length']), unhoistableHeaders: new Set(['if-none-match']) });
    return { url, expiresAt: new Date((signedAt + expiresIn) * 1000) };
  }

  private objectOf(file: ArticleVideoFile): { readonly Bucket: string; readonly Key: string } {
    return { Bucket: this.options.bucket, Key: articleVideoKeyOf(this.options.prefix, file) };
  }
}
