import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { WIDGET_LOGO_CONTENT_TYPE } from '../../application/ports/widget-logos.js';
import type { WidgetLogoImage, WidgetLogoStore } from '../../application/ports/widget-logos.js';
import { isStoredWidgetLogoRef, newWidgetLogoRef } from './widget-logo-ref.js';

export interface S3WidgetLogoStoreOptions {
  readonly bucket: string;
  /** The folder of this installation in the bucket (the attachments' `ATTACHMENT_S3_PREFIX`), without slashes at either end; empty for the root. */
  readonly prefix: string;
  /** SSE-KMS with this key; without one, SSE-S3 (`AES256`). */
  readonly kmsKeyId?: string;
}

const isForbidden = (error: unknown): error is S3ServiceException => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 403;

/** A missing object: 404, or 403 for a role without `s3:ListBucket` (SP-10), as for the attachments and the avatars. */
const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || isForbidden(error));

/**
 * The widget logos in the attachments' S3 bucket (ADR-0107 §21), in a space of their own: `<prefix>/<organization>/widget-logos/<reference>`, so the attachments'
 * retention and lifecycle rules (which name their own keys) never reach them. Ids and a hash only in a key, encrypted at rest like the attachments, served through
 * the API, never presigned.
 */
export class S3WidgetLogoStore implements WidgetLogoStore {
  constructor(
    private readonly client: S3Client,
    private readonly options: S3WidgetLogoStoreOptions,
    private readonly logger: AppLogger = new NestAppLogger(S3WidgetLogoStore.name),
  ) {}

  async put(tenantId: TenantId, logo: WidgetLogoImage): Promise<WidgetLogoRef> {
    const ref = newWidgetLogoRef(logo.bytes);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: this.objectKeyOf(tenantId, ref),
        Body: logo.bytes,
        ContentLength: logo.bytes.length,
        ContentType: logo.contentType,
        ChecksumSHA256: createHash('sha256').update(logo.bytes).digest('base64'),
        ...(this.options.kmsKeyId === undefined ? { ServerSideEncryption: 'AES256' } : { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: this.options.kmsKeyId }),
      }),
    );
    return ref;
  }

  async open(tenantId: TenantId, ref: WidgetLogoRef): Promise<Option<WidgetLogoImage>> {
    if (!isStoredWidgetLogoRef(ref)) return None;
    try {
      const { Body, ContentType } = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: this.objectKeyOf(tenantId, ref) }));
      if (Body === undefined) return None;
      if (ContentType !== WIDGET_LOGO_CONTENT_TYPE) throw new Error('A widget logo has an unexpected type');
      return Some({ bytes: await Body.transformToByteArray(), contentType: WIDGET_LOGO_CONTENT_TYPE });
    } catch (error) {
      if (!isMissingOrHidden(error)) throw error;
      // A 403 is a hidden missing object or a policy that denies the read (a key policy, KMS): S3 does not tell them apart, so it stays None and is made visible.
      if (isForbidden(error)) this.logger.warn('widget_logo_read_forbidden', { code: error.name });
      return None;
    }
  }

  async delete(tenantId: TenantId, ref: WidgetLogoRef): Promise<void> {
    if (!isStoredWidgetLogoRef(ref)) return;
    // S3 answers 204 for a missing object too.
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: this.objectKeyOf(tenantId, ref) }));
  }

  private objectKeyOf(tenantId: TenantId, ref: WidgetLogoRef): string {
    return [this.options.prefix, tenantId, 'widget-logos', ref].filter((segment) => segment !== '').join('/');
  }
}
