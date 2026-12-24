import { finished } from 'node:stream/promises';
import { mongo } from 'mongoose';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleImageContent, ArticleImageStore } from '../../application/ports/article-images.js';

/** The GridFS bucket of the images of the articles: `article_images.files` and `article_images.chunks` in each organization's database, beside the `article_images` rows. */
export const ARTICLE_IMAGES_BUCKET = 'article_images';

type Bucket = InstanceType<typeof mongo.GridFSBucket>;
type FileId = InstanceType<typeof mongo.ObjectId>;

/**
 * The images of the articles in GridFS (ADR-0170 §1), in the database where the organization lives, so its backup carries them. One file per image, its `_id` and its name the id of the
 * image, with the organization in its metadata: every read and delete filters on it too, as the tenant chokepoint does for the collections (GridFS needs the raw database: a listed exception).
 */
export class GridFsArticleImageStore implements ArticleImageStore {
  constructor(private readonly models: TenantModels) {}

  async put(tenantId: TenantId, imageId: string, bytes: Uint8Array): Promise<void> {
    const id = canonicalUuid(imageId);
    if (id === undefined) throw new TypeError('An article image id must be a UUID');
    const bucket = await this.bucketOf(tenantId);
    await remove(bucket, tenantId, id); // what an earlier write of the same image left
    const upload = bucket.openUploadStreamWithId(toBinary(id) as unknown as FileId, id, { metadata: { tenantId: toBinary(tenantId) } }); // typed as ObjectIds, but any BSON value goes
    try {
      upload.end(Buffer.from(bytes));
      await finished(upload);
    } catch (error) {
      await upload.abort().catch(() => undefined);
      throw error;
    }
  }

  async open(tenantId: TenantId, imageId: string): Promise<Option<ArticleImageContent>> {
    const id = canonicalUuid(imageId);
    if (id === undefined) return None;
    const bucket = await this.bucketOf(tenantId);
    const file = await bucket.find(filterOf(tenantId, id)).limit(1).next();
    return file === null ? None : Some({ size: file.length, content: bucket.openDownloadStream(file._id) });
  }

  async delete(tenantId: TenantId, imageId: string): Promise<void> {
    const id = canonicalUuid(imageId);
    if (id !== undefined) await remove(await this.bucketOf(tenantId), tenantId, id);
  }

  private async bucketOf(tenantId: TenantId): Promise<Bucket> {
    const { db } = await this.models.connectionAt(await this.models.locationOf(tenantId));
    if (db === undefined) throw new Error('MongoDB is not connected');
    return new mongo.GridFSBucket(db, { bucketName: ARTICLE_IMAGES_BUCKET });
  }
}

const filterOf = (tenantId: TenantId, id: string): Record<string, unknown> => ({ _id: toBinary(id), 'metadata.tenantId': toBinary(tenantId) });

/** Deletes the image if the organization has it: a file of another organization is never touched. */
async function remove(bucket: Bucket, tenantId: TenantId, id: string): Promise<void> {
  const file = await bucket.find(filterOf(tenantId, id)).limit(1).next();
  if (file === null) return;
  try {
    await bucket.delete(file._id);
  } catch (error) {
    if (!(error instanceof mongo.MongoRuntimeError && /FileNotFound|File not found/i.test(error.message))) throw error; // deleted meanwhile: what was asked
  }
}
