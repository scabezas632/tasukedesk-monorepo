import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleImage } from '../../domain/article-image.js';
import type { ArticleImageRepository } from '../../domain/article-image.repository.js';
import type { ArticleImageDoc } from './article-image.schema.js';

const imageOf = (doc: ArticleImageDoc): ArticleImage => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  width: doc.width,
  height: doc.height,
  size: doc.size,
  createdAt: doc.createdAt,
  createdBy: doc.createdBy === null ? null : fromBinary(doc.createdBy),
  usedAt: doc.usedAt,
  removedAt: doc.removedAt,
});

/** `article_images` (ADR-0170 §1) behind the tenant chokepoint. */
export class MongoArticleImageRepository implements ArticleImageRepository {
  constructor(private readonly images: TenantScopedCollection<ArticleImageDoc>) {}

  add({ id, productId, createdBy, ...image }: ArticleImage): Promise<void> {
    return this.images.create([{ _id: toBinary(id), productId: toBinary(productId), createdBy: createdBy === null ? null : toBinary(createdBy), ...image }]);
  }

  async find(productId: string, id: string): Promise<Option<ArticleImage>> {
    const [product, image] = [canonicalUuid(productId), canonicalUuid(id)];
    if (product === undefined || image === undefined) return None;
    const doc = await this.images.findOne({ _id: toBinary(image), productId: toBinary(product), removedAt: null });
    return doc === null ? None : Some(imageOf(doc));
  }

  async use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]> {
    const product = canonicalUuid(productId);
    const asked = ids.map(canonicalUuid).filter((id) => id !== undefined);
    if (product === undefined || asked.length === 0) return ids;
    const theirs = { _id: { $in: asked.map(toBinary) }, productId: toBinary(product), removedAt: null };
    await this.images.updateMany(theirs, { $max: { usedAt: at } });
    const found = new Set((await this.images.find(theirs, { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id)));
    return ids.filter((id) => !found.has(canonicalUuid(id) ?? ''));
  }

  async unusedSince(before: Date, limit: number): Promise<readonly ArticleImage[]> {
    return (await this.images.find({ removedAt: null, usedAt: { $lt: before } }, { sort: { usedAt: 1 }, limit })).map(imageOf);
  }

  async markRemoved(image: Pick<ArticleImage, 'id' | 'usedAt'>, at: Date): Promise<boolean> {
    return (await this.images.updateOne({ _id: toBinary(image.id), removedAt: null, usedAt: { $lte: image.usedAt } }, { $set: { removedAt: at } })).matchedCount === 1;
  }

  async removed(limit: number): Promise<readonly ArticleImage[]> {
    return (await this.images.find({ removedAt: { $type: 'date' } }, { sort: { removedAt: 1 }, limit })).map(imageOf);
  }

  async delete(id: string): Promise<void> {
    await this.images.deleteOne({ _id: toBinary(id) });
  }

  /** The images of the organization in the order of their ids, after `after`: what the copy between stores walks. One being deleted has nothing to copy. */
  async after(after: string | undefined, limit: number): Promise<readonly ArticleImage[]> {
    // The driver: Mongoose casts no range over UUIDs.
    return (await this.images.driver.find({ removedAt: null, ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) }, { sort: { _id: 1 }, limit })).map(imageOf);
  }
}
