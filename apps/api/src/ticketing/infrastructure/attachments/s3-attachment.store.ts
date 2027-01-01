import { createHash, randomUUID } from 'node:crypto';
import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3ServiceException, UploadPartCommand } from '@aws-sdk/client-s3';
import type { CompletedPart, S3Client } from '@aws-sdk/client-s3';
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
  /** How much of a content is in memory at once: a longer one goes up in parts of this size. S3 takes none under 5 MB, except the last. */
  readonly partBytes?: number;
}

/** More than any attachment (ADR-0162), so that each of them is still one request: only the file with the data of a person is longer (ADR-0191 §3). */
const PART_BYTES = 40 * 1024 * 1024;

/** What S3 answers for a missing object: 404 `NoSuchKey`, or 403 when the role may not list the bucket (SP-10: the pilot's role has no `s3:ListBucket`). */
const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || error.$metadata.httpStatusCode === 403);

const isDenied = (error: unknown): boolean => error instanceof S3ServiceException && (error.name === 'AccessDenied' || error.$metadata.httpStatusCode === 403);

/**
 * The attachments in an S3 bucket (P10, ADR-0049 §1): one object per attachment under `<prefix>/<organization>/<attachment id>`, never a file name, encrypted at
 * rest (SSE-KMS with the configured key, else SSE-S3). The client comes from the default credential chain, so the IRSA role of the pod signs every call.
 *
 * - `put` reads an attachment whole, so the request carries its length and its SHA-256 (S3 checks it). A content longer than `partBytes` goes up in parts, each with its own,
 *   and nobody sees it until the last one is there. One that breaks halfway is aborted; for a role that may not (`s3:AbortMultipartUpload`), the lifecycle of the bucket takes
 *   away what it left.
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
    const parts = inParts(content, this.options.partBytes ?? PART_BYTES);
    try {
      return await this.putRead(objectKey, parts, contentType);
    } finally {
      await parts.return().catch(() => undefined); // what was being read, which may be another content, is closed though the bucket broke first
    }
  }

  private async putRead(objectKey: string, parts: AsyncGenerator<Buffer, void>, contentType: string): Promise<StoredAttachmentContent> {
    const first = await parts.next();
    const bytes = first.done === true ? Buffer.alloc(0) : first.value;
    const second = await parts.next();
    if (second.done !== true) return this.putInParts(objectKey, contentType, bytes, second.value, parts);
    const digest = createHash('sha256').update(bytes).digest();
    const described = { ...this.describe(objectKey, contentType), Body: bytes, ContentLength: bytes.length, ChecksumSHA256: digest.toString('base64') };
    await this.client.send(new PutObjectCommand(described));
    return { size: bytes.length, sha256: digest.toString('hex') };
  }

  private describe(objectKey: string, contentType: string) {
    const { bucket, kmsKeyId } = this.options;
    return { Bucket: bucket, Key: objectKey, ContentType: contentType, ...(kmsKeyId === undefined ? { ServerSideEncryption: 'AES256' as const } : { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: kmsKeyId }) };
  }

  /** One part after the other: at most two are in memory. */
  private async putInParts(objectKey: string, contentType: string, first: Buffer, second: Buffer, rest: AsyncIterator<Buffer>): Promise<StoredAttachmentContent> {
    const { UploadId } = await this.client.send(new CreateMultipartUploadCommand({ ...this.describe(objectKey, contentType), ChecksumAlgorithm: 'SHA256' }));
    const upload = { Bucket: this.options.bucket, Key: objectKey, UploadId };
    const whole = createHash('sha256');
    const done: CompletedPart[] = [];
    let size = 0;
    const send = async (bytes: Buffer): Promise<void> => {
      whole.update(bytes);
      size += bytes.length;
      const part = { PartNumber: done.length + 1, ChecksumSHA256: createHash('sha256').update(bytes).digest('base64') };
      const { ETag } = await this.client.send(new UploadPartCommand({ ...upload, ...part, Body: bytes, ContentLength: bytes.length }));
      done.push({ ...part, ETag });
    };
    try {
      await send(first);
      await send(second);
      for (let next = await rest.next(); next.done !== true; next = await rest.next()) await send(next.value);
      await this.client.send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts: done } }));
    } catch (error) {
      await this.client.send(new AbortMultipartUploadCommand(upload)).catch(() => undefined); // why it broke is what has to be known
      throw error;
    }
    return { size, sha256: whole.digest('hex') };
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

/** The same bytes in buffers of `size`, the last one with what is left. None for an empty content. */
async function* inParts(content: ByteSource, size: number): AsyncGenerator<Buffer, void> {
  let held: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of content) {
    let from = 0;
    while (from < chunk.length) {
      const piece = chunk.subarray(from, from + size - length);
      held.push(piece);
      length += piece.length;
      from += piece.length;
      if (length === size) {
        yield Buffer.concat(held);
        [held, length] = [[], 0];
      }
    }
  }
  if (length > 0) yield Buffer.concat(held);
}
