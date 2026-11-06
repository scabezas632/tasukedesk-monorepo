import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AgentAvatarKey, AgentAvatarStore, NormalizedAvatar } from '../../application/ports/agent-avatars.js';
import { avatarObjectNameOf } from './avatar-object-name.js';
import { AVATAR_SIZES } from '../../domain/agent-avatar.js';
import type { AvatarSize } from '../../domain/agent-avatar.js';

export interface S3AgentAvatarStoreOptions {
  readonly bucket: string;
  /** The folder of this installation in the bucket (the attachments' `ATTACHMENT_S3_PREFIX`), without slashes at either end; empty for the root. */
  readonly prefix: string;
  /** SSE-KMS with this key; without one, SSE-S3 (`AES256`). */
  readonly kmsKeyId?: string;
}

/** A missing object: 404, or 403 for a role without `s3:ListBucket` (SP-10), as for the attachments. */
const isMissingOrHidden = (error: unknown): boolean =>
  error instanceof S3ServiceException && (error.name === 'NoSuchKey' || error.name === 'NotFound' || error.$metadata.httpStatusCode === 404 || error.$metadata.httpStatusCode === 403);

/**
 * The agents' images in the attachments' S3 bucket (ADR-0102 §2.4), in a space of their own: `<prefix>/<organization>/avatars/<agent id>/<version>-<size>`, one
 * object per variant, so the attachments' retention and lifecycle rules (which name their own keys) never reach them. Ids only in a key, never a name; encrypted at
 * rest like the attachments; served through the API, never presigned (§2.5).
 */
export class S3AgentAvatarStore implements AgentAvatarStore {
  constructor(
    private readonly client: S3Client,
    private readonly options: S3AgentAvatarStoreOptions,
  ) {}

  async put(key: AgentAvatarKey, avatar: NormalizedAvatar): Promise<void> {
    for (const size of AVATAR_SIZES) await this.putObject(this.objectKeyOf(key, size), size === 64 ? avatar.webp64 : avatar.webp256);
  }

  async open(key: AgentAvatarKey, size: AvatarSize): Promise<Option<Uint8Array>> {
    try {
      const { Body } = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: this.objectKeyOf(key, size) }));
      return Body === undefined ? None : Some(await Body.transformToByteArray());
    } catch (error) {
      if (isMissingOrHidden(error)) return None;
      throw error;
    }
  }

  async delete(key: AgentAvatarKey): Promise<void> {
    // S3 answers 204 for a missing object too.
    for (const size of AVATAR_SIZES) await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: this.objectKeyOf(key, size) }));
  }

  private async putObject(objectKey: string, bytes: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: objectKey,
        Body: bytes,
        ContentLength: bytes.length,
        ContentType: 'image/webp',
        ChecksumSHA256: createHash('sha256').update(bytes).digest('base64'),
        ...(this.options.kmsKeyId === undefined ? { ServerSideEncryption: 'AES256' } : { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: this.options.kmsKeyId }),
      }),
    );
  }

  /** The key of one variant. The agent id is canonicalized: a value that is not an id never reaches a key (it would be a path of somebody's choosing). */
  private objectKeyOf(key: AgentAvatarKey, size: AvatarSize): string {
    const agentId = canonicalUuid(key.agentId);
    if (agentId === undefined) throw new TypeError('An avatar key is an agent id and a positive version');
    return [this.options.prefix, key.tenantId, 'avatars', agentId, avatarObjectNameOf(key, size)].filter((segment) => segment !== '').join('/');
  }
}
