import type { TenantScopedCollection, UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleFile } from '../../domain/article-file.js';
import type { ArticleFileRepository } from '../../domain/article-file.repository.js';
import type { ArticleFileDoc } from './article-file.schema.js';

export const fileOf = (doc: ArticleFileDoc): ArticleFile => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  createdAt: doc.createdAt,
  createdBy: doc.createdBy === null ? null : fromBinary(doc.createdBy),
  usedAt: doc.usedAt,
  removedAt: doc.removedAt,
});

export const fileToDoc = ({ id, productId, createdAt, createdBy, usedAt, removedAt }: ArticleFile): UnscopedDoc<ArticleFileDoc> => ({
  _id: toBinary(id),
  productId: toBinary(productId),
  createdAt,
  createdBy: createdBy === null ? null : toBinary(createdBy),
  usedAt,
  removedAt,
});

/** The rows of one kind of file (ADR-0170 §1) behind the tenant chokepoint. */
export abstract class MongoArticleFileRepository<F extends ArticleFile, D extends ArticleFileDoc> implements ArticleFileRepository<F> {
  constructor(protected readonly files: TenantScopedCollection<D>) {}

  protected abstract toFile(doc: D): F;
  protected abstract toDoc(file: F): UnscopedDoc<D>;
  /** What a file needs, besides being there, for an article to name it. */
  protected readonly usable: Readonly<Record<string, unknown>> = {};

  add(file: F): Promise<void> {
    return this.files.create([this.toDoc(file)]);
  }

  async find(productId: string, id: string): Promise<Option<F>> {
    const [product, file] = [canonicalUuid(productId), canonicalUuid(id)];
    if (product === undefined || file === undefined) return None;
    const doc = await this.files.findOne({ _id: toBinary(file), productId: toBinary(product), removedAt: null });
    return doc === null ? None : Some(this.toFile(doc));
  }

  async use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]> {
    const theirs = this.usableOf(productId, ids);
    if (theirs === undefined) return ids;
    await this.files.updateMany(theirs, { $max: { usedAt: at } });
    const found = new Set((await this.files.find(theirs, { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id)));
    return ids.filter((id) => !found.has(canonicalUuid(id) ?? ''));
  }

  async unusedSince(before: Date, limit: number): Promise<readonly F[]> {
    return (await this.files.find({ removedAt: null, usedAt: { $lt: before } }, { sort: { usedAt: 1 }, limit })).map((doc) => this.toFile(doc));
  }

  async markRemoved(file: Pick<F, 'id' | 'usedAt'>, at: Date): Promise<boolean> {
    return (await this.files.updateOne({ _id: toBinary(file.id), removedAt: null, usedAt: { $lte: file.usedAt } }, { $set: { removedAt: at } })).matchedCount === 1;
  }

  async removed(limit: number): Promise<readonly F[]> {
    return (await this.files.find({ removedAt: { $type: 'date' } }, { sort: { removedAt: 1 }, limit })).map((doc) => this.toFile(doc));
  }

  async delete(id: string): Promise<void> {
    await this.files.deleteOne({ _id: toBinary(id) });
  }

  /** Those of these ids that an article of the product may name; `undefined` when nothing could be one. */
  protected usableOf(productId: string, ids: readonly string[]): Record<string, unknown> | undefined {
    const [product, asked] = [canonicalUuid(productId), ids.map(canonicalUuid).filter((id) => id !== undefined)];
    return product === undefined || asked.length === 0 ? undefined : { ...this.usable, _id: { $in: asked.map(toBinary) }, productId: toBinary(product), removedAt: null };
  }
}
