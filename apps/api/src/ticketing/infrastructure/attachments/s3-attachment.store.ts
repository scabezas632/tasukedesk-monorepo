import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AttachmentContentKey, AttachmentStore, ByteSource, StoredAttachmentContent } from '../../application/ports/attachment.store.js';
import { AttachmentStoreProbeError } from './attachment-store.probe.js';
import type { AttachmentStoreProbe } from './attachment-store.probe.js';

export interface S3AttachmentStoreOptions {
  readonly bucket: string;
  /** The folder of this installation in the bucket, without slashes at either end; empty for the root. The IAM role reaches `<prefix>/*` only. */
  readonly prefix: string;
  /** SSE-KMS with this key; without one, SSE-S3 (`AES256`). */
  readonly kmsKeyId?: string;
}

/** What S3 answers for a missing object: 404 `NoSuchKey`, or 403 when the role may not list the bucket (SP-10: the pilot's role has no `s3:ListBucket`). */
const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || error.$metadata.httpStatusCode === 403);

const isDenied = (error: unknown): boolean => error instanceof S3ServiceException && (error.name === 'AccessDenied' || error.$metadata.httpStatusCode === 403);

/**
 * The attachments in an S3 bucket (P10, ADR-0049 §1): one object per attachment under `<prefix>/<organization>/<attachment id>`, never a file name, encrypted at
 * rest (SSE-KMS with the configured key, else SSE-S3). The client comes from the default credential chain, so the IRSA role of the pod signs every call.
 *
 * - A file is at most a few megabytes (ADR-0049 §2): `put` reads it whole, so the request carries its length and its SHA-256 (S3 checks it), and no multipart
 *   upload is ever left behind (the role may not abort one; the bucket lifecycle is the backstop).
 * - A missing object answers 403 to a role without `s3:ListBucket`: `open` treats 403 like 404. A role that cannot read at all looks the same, which is why
 *   the readiness probe writes, reads and deletes an object of its own.
 * - Downloads stream through the API; no presigned URL is ever made (ADR-0049 §4).
 */
export class S3AttachmentStore implements AttachmentStore, AttachmentStoreProbe {
  constructor(
    private readonly client: S3Client,
    private readonly options: S3AttachmentStoreOptions,
  ) {}

  async put(key: AttachmentContentKey, content: ByteSource, options: { readonly contentType: string }): Promise<StoredAttachmentContent> {
    const objectKey = this.keyOf(key);
    if (objectKey === undefined) throw new TypeError('An attachment id must be a UUID');
    return this.putObject(objectKey, content, options.contentType);
  }

  async open(key: AttachmentContentKey): Promise<Option<AsyncIterable<Uint8Array>>> {
    const objectKey = this.keyOf(key);
    if (objectKey === undefined) return None;
    try {
      const { Body } = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: objectKey }));
      return Body === undefined ? None : Some(Body as unknown as AsyncIterable<Uint8Array>); // in Node the body is a Readable
    } catch (error) {
      if (isMissingOrHidden(error)) return None;
      throw error;
    }
  }

  async delete(key: AttachmentContentKey): Promise<void> {
    const objectKey = this.keyOf(key);
    if (objectKey === undefined) return;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: objectKey })); // S3 answers 204 for a missing object too
  }

  /** Writes, reads back and deletes an object of its own under `<prefix>/_readiness/`: the three permissions the API needs, each named when it is missing. */
  async probe(): Promise<void> {
    const objectKey = this.join('_readiness', randomUUID());
    const kms = this.options.kmsKeyId === undefined ? '' : ' (and kms:GenerateDataKey on the KMS key)';
    try {
      await this.putObject(objectKey, [Buffer.from('tasuke readiness probe')], 'text/plain');
    } catch (error) {
      throw this.probeFailure(error, 'S3_PUT_OBJECT_DENIED', 's3:PutObject', `The attachment store cannot write to s3://${this.options.bucket}/${this.join('*')}: grant s3:PutObject${kms}`);
    }
    try {
      const { Body } = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: objectKey }));
      if (Body === undefined) throw new Error('The probe object came back without a body');
      for await (const _ of Body as unknown as AsyncIterable<Uint8Array>) void _;
    } catch (error) {
      const decrypt = this.options.kmsKeyId === undefined ? '' : ' (and kms:Decrypt on the KMS key)';
      throw this.probeFailure(error, 'S3_GET_OBJECT_DENIED', 's3:GetObject', `The attachment store cannot read s3://${this.options.bucket}/${this.join('*')}: grant s3:GetObject${decrypt}`);
    }
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: objectKey }));
    } catch (error) {
      throw this.probeFailure(error, 'S3_DELETE_OBJECT_DENIED', 's3:DeleteObject', `The attachment store cannot delete in s3://${this.options.bucket}/${this.join('*')}: grant s3:DeleteObject`);
    }
  }

  private async putObject(objectKey: string, content: ByteSource, contentType: string): Promise<StoredAttachmentContent> {
    const parts: Buffer[] = [];
    for await (const part of content) parts.push(Buffer.from(part));
    const bytes = Buffer.concat(parts);
    const digest = createHash('sha256').update(bytes).digest();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: objectKey,
        Body: bytes,
        ContentLength: bytes.length,
        ContentType: contentType,
        ChecksumSHA256: digest.toString('base64'),
        ...(this.options.kmsKeyId === undefined ? { ServerSideEncryption: 'AES256' } : { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: this.options.kmsKeyId }),
      }),
    );
    return { size: bytes.length, sha256: digest.toString('hex') };
  }

  /** A denial names the missing permission; anything else (no network, a wrong bucket) keeps the error's own classification. */
  private probeFailure(error: unknown, code: string, permission: string, message: string): Error {
    if (isDenied(error)) return new AttachmentStoreProbeError(code, message, { permission });
    return new AttachmentStoreProbeError('S3_UNAVAILABLE', `The attachment store did not answer: s3://${this.options.bucket} is unreachable or misconfigured`, { cause: error });
  }

  private keyOf(key: AttachmentContentKey): string | undefined {
    const attachmentId = canonicalUuid(key.attachmentId);
    return attachmentId === undefined ? undefined : this.join(key.tenantId, attachmentId);
  }

  private join(...segments: string[]): string {
    return [this.options.prefix, ...segments].filter((segment) => segment !== '').join('/');
  }
}
