import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { mongo } from 'mongoose';
import type { Connection } from 'mongoose';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AttachmentContentKey, AttachmentStore, ByteSource, StoredAttachmentContent } from '../../application/ports/attachment.store.js';
import { AttachmentStoreProbeError } from './attachment-store.probe.js';
import type { AttachmentStoreProbe } from './attachment-store.probe.js';

/** The GridFS bucket of the attachments: `attachment_contents.files` and `attachment_contents.chunks` in each organization's database. */
export const ATTACHMENT_CONTENTS_BUCKET = 'attachment_contents';

type Bucket = InstanceType<typeof mongo.GridFSBucket>;

/** GridFS types its ids as ObjectIds, but takes any BSON value: the attachments keep their UUID. */
const fileIdOf = (id: string): InstanceType<typeof mongo.ObjectId> => toBinary(id) as unknown as InstanceType<typeof mongo.ObjectId>;

/**
 * The attachments in GridFS (ADR-0049 §1): the first store, in the database where the organization lives (ADR-0030 §2), so a `mongodump` of it backs them up
 * with no extra step. One GridFS file per attachment, its `_id` the attachment id (a BSON UUID) and its name the same id, never the person's file name; the
 * organization is stamped in `metadata.tenantId` and every read and delete asks for it, as the tenant chokepoint does for the collections (GridFS needs the
 * raw database, so this file is a listed exception of the chokepoint). GridFS does not join a transaction, which is why an upload is stored as pending first.
 */
export class GridFsAttachmentStore implements AttachmentStore, AttachmentStoreProbe {
  constructor(private readonly models: TenantModels) {}

  async put(key: AttachmentContentKey, content: ByteSource): Promise<StoredAttachmentContent> {
    const attachmentId = canonicalUuid(key.attachmentId);
    if (attachmentId === undefined) throw new TypeError('An attachment id must be a UUID');
    const bucket = await this.bucketOf(key);
    await this.remove(bucket, key, attachmentId); // a retried upload replaces what an earlier attempt left
    return write(bucket, attachmentId, { tenantId: toBinary(key.tenantId) }, content);
  }

  async open(key: AttachmentContentKey): Promise<Option<AsyncIterable<Uint8Array>>> {
    const attachmentId = canonicalUuid(key.attachmentId);
    if (attachmentId === undefined) return None;
    const bucket = await this.bucketOf(key);
    const file = await bucket.find(this.filterOf(key, attachmentId)).limit(1).next();
    return file === null ? None : Some(bucket.openDownloadStream(file._id));
  }

  async delete(key: AttachmentContentKey): Promise<void> {
    const attachmentId = canonicalUuid(key.attachmentId);
    if (attachmentId === undefined) return;
    await this.remove(await this.bucketOf(key), key, attachmentId);
  }

  /** Writes, reads back and deletes a file of its own in the shared database: the database answers and lets the API write there. */
  async probe(): Promise<void> {
    try {
      const bucket = bucketIn(await this.models.connectionAt({ kind: 'SHARED' }));
      const id = randomUUID();
      await write(bucket, id, { probe: true }, [Buffer.from('tasuke readiness probe')]);
      for await (const _ of bucket.openDownloadStream(fileIdOf(id))) void _;
      await bucket.delete(fileIdOf(id));
    } catch (error) {
      throw new AttachmentStoreProbeError('GRIDFS_UNAVAILABLE', 'The attachment store (GridFS) cannot write, read and delete in the database', { cause: error });
    }
  }

  private async bucketOf(key: AttachmentContentKey): Promise<Bucket> {
    return bucketIn(await this.models.connectionAt(await this.models.locationOf(key.tenantId)));
  }

  private filterOf(key: AttachmentContentKey, attachmentId: string): Record<string, unknown> {
    return { _id: toBinary(attachmentId), 'metadata.tenantId': toBinary(key.tenantId) };
  }

  /**
   * Deletes the file of the key: one of another organization with the same id is never touched. Without a file there may still be pieces, of an upload whose process died before
   * it ended: the driver deletes them too, and then says that there was no file.
   */
  private async remove(bucket: Bucket, key: AttachmentContentKey, attachmentId: string): Promise<void> {
    const own = await bucket.find(this.filterOf(key, attachmentId)).limit(1).next();
    if (own === null && (await bucket.find({ _id: fileIdOf(attachmentId) }).limit(1).next()) !== null) return;
    try {
      await bucket.delete(fileIdOf(attachmentId));
    } catch (error) {
      if (!(error instanceof mongo.MongoRuntimeError && /FileNotFound|File not found/i.test(error.message))) throw error; // there is none: what was asked
    }
  }
}

function bucketIn(connection: Connection): Bucket {
  const db = connection.db;
  if (db === undefined) throw new Error('MongoDB is not connected');
  return new mongo.GridFSBucket(db, { bucketName: ATTACHMENT_CONTENTS_BUCKET });
}

/** Streams `content` into a new GridFS file `id`, measuring it; a failure aborts the upload, so no partial file stays. */
async function write(bucket: Bucket, id: string, metadata: Record<string, unknown>, content: ByteSource): Promise<StoredAttachmentContent> {
  const upload = bucket.openUploadStreamWithId(fileIdOf(id), id, { metadata });
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of content) {
      hash.update(chunk);
      size += chunk.length;
      if (!upload.write(chunk)) await once(upload, 'drain');
    }
    upload.end();
    await finished(upload);
  } catch (error) {
    await upload.abort().catch(() => undefined);
    throw error;
  }
  return { size, sha256: hash.digest('hex') };
}
