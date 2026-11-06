import { finished } from 'node:stream/promises';
import { mongo } from 'mongoose';
import type { Connection } from 'mongoose';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AgentAvatarKey, AgentAvatarStore, NormalizedAvatar } from '../../application/ports/agent-avatars.js';
import { avatarObjectNameOf } from './avatar-object-name.js';
import { AVATAR_SIZES } from '../../domain/agent-avatar.js';
import type { AvatarSize } from '../../domain/agent-avatar.js';

/** The GridFS bucket of the agents' images (ADR-0102 §2.4): `agent_avatars.files` and `agent_avatars.chunks` in each organization's database. */
export const AGENT_AVATARS_BUCKET = 'agent_avatars';

type Bucket = InstanceType<typeof mongo.GridFSBucket>;

/**
 * The agents' images in GridFS (ADR-0102 §2.4), in the database where the organization lives, in a bucket of their own (never the attachments' one, nor their
 * retention). One file per variant, named `<agent id>/<version>.<storage id>-<size>` (ids only), with the organization, the agent, the version and the size in its metadata;
 * every read and delete filters on the organization too, as the tenant chokepoint does for the collections (GridFS needs the raw database: a listed exception).
 */
export class GridFsAgentAvatarStore implements AgentAvatarStore {
  constructor(private readonly models: TenantModels) {}

  async put(key: AgentAvatarKey, avatar: NormalizedAvatar): Promise<void> {
    const agentId = agentIdOf(key);
    const bucket = await this.bucketOf(key);
    for (const size of AVATAR_SIZES) {
      await this.remove(bucket, key, agentId, size); // a re-run unit of work writes the same key again
      const upload = bucket.openUploadStream(fileNameOf(agentId, key, size), {
        metadata: { tenantId: toBinary(key.tenantId), agentId: toBinary(agentId), version: key.version, ...(key.storageId === undefined ? {} : { storageId: key.storageId }), size, contentType: 'image/webp' },
      });
      try {
        upload.end(Buffer.from(size === 64 ? avatar.webp64 : avatar.webp256));
        await finished(upload);
      } catch (error) {
        await upload.abort().catch(() => undefined);
        throw error;
      }
    }
  }

  async open(key: AgentAvatarKey, size: AvatarSize): Promise<Option<Uint8Array>> {
    const agentId = canonicalUuid(key.agentId);
    if (agentId === undefined) return None;
    const bucket = await this.bucketOf(key);
    const file = await bucket.find(filterOf(key, agentId, size)).sort({ uploadDate: -1 }).limit(1).next();
    if (file === null) return None;
    const parts: Buffer[] = [];
    for await (const part of bucket.openDownloadStream(file._id)) parts.push(part as Buffer);
    return Some(new Uint8Array(Buffer.concat(parts)));
  }

  async delete(key: AgentAvatarKey): Promise<void> {
    const agentId = canonicalUuid(key.agentId);
    if (agentId === undefined) return;
    const bucket = await this.bucketOf(key);
    for (const size of AVATAR_SIZES) await this.remove(bucket, key, agentId, size);
  }

  private async bucketOf(key: AgentAvatarKey): Promise<Bucket> {
    return bucketIn(await this.models.connectionAt(await this.models.locationOf(key.tenantId)));
  }

  /** Deletes the files of one variant of this organization; a file deleted meanwhile is what was asked. */
  private async remove(bucket: Bucket, key: AgentAvatarKey, agentId: string, size: AvatarSize): Promise<void> {
    for (const file of await bucket.find(filterOf(key, agentId, size)).toArray()) {
      try {
        await bucket.delete(file._id);
      } catch (error) {
        if (!(error instanceof mongo.MongoRuntimeError && /FileNotFound|File not found/i.test(error.message))) throw error;
      }
    }
  }
}

function agentIdOf(key: AgentAvatarKey): string {
  const agentId = canonicalUuid(key.agentId);
  if (agentId === undefined) throw new TypeError('An avatar key is an agent id and a positive version');
  avatarObjectNameOf(key, 64); // refuses a version or a storage id that cannot name bytes
  return agentId;
}

const fileNameOf = (agentId: string, key: AgentAvatarKey, size: AvatarSize): string => `${agentId}/${avatarObjectNameOf(key, size)}`;

const filterOf = (key: AgentAvatarKey, agentId: string, size: AvatarSize): Record<string, unknown> => ({
  filename: fileNameOf(agentId, key, size),
  'metadata.tenantId': toBinary(key.tenantId),
});

function bucketIn(connection: Connection): Bucket {
  const db = connection.db;
  if (db === undefined) throw new Error('MongoDB is not connected');
  return new mongo.GridFSBucket(db, { bucketName: AGENT_AVATARS_BUCKET });
}
