import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import type { ArticleImageContent, ArticleImageStore } from '../../application/ports/article-images.js';

export interface S3ArticleImageStoreOptions {
  readonly bucket: string;
  /** The folder of this installation in the bucket (`ATTACHMENT_S3_PREFIX`), without slashes at either end; empty for the root. */
  readonly prefix: string;
  /** SSE-KMS with this key; without one, SSE-S3 (`AES256`). */
  readonly kmsKeyId?: string;
}

const isForbidden = (error: unknown): error is S3ServiceException => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 403;

/** A missing object: 404, or 403 for a role without `s3:ListBucket` (SP-10), as for the attachments and the logos. */
const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || isForbidden(error));

/**
 * The images of the articles in the S3 bucket of the installation (ADR-0170 §1), in a folder of their own: `<prefix>/<organization>/article-images/<image>`. Ids only in a key, encrypted at
 * rest like every other file, served through the API and never presigned. An image was written again before it is stored, so it is small enough to send whole, with its SHA-256.
 */
export class S3ArticleImageStore implements ArticleImageStore {
  constructor(
    private readonly client: S3Client,
    private readonly options: S3ArticleImageStoreOptions,
    private readonly logger: AppLogger = new NestAppLogger(S3ArticleImageStore.name),
  ) {}

  async put(tenantId: TenantId, imageId: string, bytes: Uint8Array): Promise<void> {
    const key = this.keyOf(tenantId, imageId);
    if (key === undefined) throw new TypeError('An article image id must be a UUID');
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: bytes,
        ContentLength: bytes.length,
        ContentType: ARTICLE_IMAGE_CONTENT_TYPE,
        ChecksumSHA256: createHash('sha256').update(bytes).digest('base64'),
        ...(this.options.kmsKeyId === undefined ? { ServerSideEncryption: 'AES256' } : { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: this.options.kmsKeyId }),
      }),
    );
  }

  async open(tenantId: TenantId, imageId: string): Promise<Option<ArticleImageContent>> {
    const key = this.keyOf(tenantId, imageId);
    if (key === undefined) return None;
    try {
      const { Body, ContentLength } = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
      if (Body === undefined || ContentLength === undefined) throw new Error('An article image came back without its content');
      return Some({ size: ContentLength, content: Body as unknown as AsyncIterable<Uint8Array> }); // in Node the body is a Readable
    } catch (error) {
      if (!isMissingOrHidden(error)) throw error;
      // S3 does not tell a hidden missing object from a policy that denies the read (a key policy, KMS): it stays None and is made visible.
      if (isForbidden(error)) this.logger.warn('article_image_read_forbidden', { code: error.name });
      return None;
    }
  }

  async delete(tenantId: TenantId, imageId: string): Promise<void> {
    const key = this.keyOf(tenantId, imageId);
    if (key === undefined) return;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key })); // S3 answers 204 for a missing object too
  }

  private keyOf(tenantId: TenantId, imageId: string): string | undefined {
    const id = canonicalUuid(imageId);
    return id === undefined ? undefined : [this.options.prefix, tenantId, 'article-images', id].filter((segment) => segment !== '').join('/');
  }
}
