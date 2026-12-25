import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { Completable, CompletedArticle, LearningProgressStore, PathToFinish } from '../../application/ports/learning-progress.store.js';
import type { LearningProgress } from '../../domain/learning-progress.js';
import type { LearningProgressDoc } from './learning-progress.schema.js';

/** Where each kind of thing is, in the document of a person. */
const KEPT = { ARTICLE: { list: 'articles', key: 'articleId' }, PATH: { list: 'paths', key: 'pathId' } } as const satisfies Record<Completable['kind'], unknown>;

/**
 * `learning_progress` (ADR-0170 §5, §10) behind the tenant chokepoint: one document per person and product. Each write is atomic in that document and may be repeated, so it takes no transaction:
 * two tabs at once leave what one would.
 */
export class MongoLearningProgressStore implements LearningProgressStore {
  constructor(private readonly progress: TenantScopedCollection<LearningProgressDoc>) {}

  async of(contactId: string, productIds: readonly string[]): Promise<LearningProgress> {
    const docs = await this.progress.find({ contactId: toBinary(contactId), productId: { $in: productIds.map(toBinary) } });
    return {
      articles: new Map(docs.flatMap(({ articles }) => articles.map(({ articleId, number, completedAt }) => [fromBinary(articleId), { number, completedAt }] as const))),
      paths: new Map(docs.flatMap(({ paths }) => paths.map(({ pathId, completedAt }) => [fromBinary(pathId), completedAt] as const))),
    };
  }

  async complete({ id, contactId, productId, articleId, number, at }: CompletedArticle): Promise<void> {
    const [whose, article] = [{ contactId: toBinary(contactId), productId: toBinary(productId) }, toBinary(articleId)];
    // The store itself repeats an upsert that loses against another one, since this filter is the unique index and nothing else; the two writes after it always find the document.
    await this.progress.updateOne(whose, { $setOnInsert: { _id: toBinary(id), articles: [], paths: [] } }, { upsert: true });
    await this.progress.updateOne({ ...whose, 'articles.articleId': { $ne: article } }, { $push: { articles: { articleId: article, number, completedAt: at } } });
    await this.progress.updateOne({ ...whose, articles: { $elemMatch: { articleId: article, number: { $lt: number } } } }, { $set: { 'articles.$.number': number, 'articles.$.completedAt': at } });
  }

  async finish({ productId, pathId, articleIds, at, contactId }: PathToFinish): Promise<void> {
    if (articleIds.length === 0) return;
    const path = toBinary(pathId);
    await this.progress.updateMany(
      { ...(contactId === undefined ? {} : { contactId: toBinary(contactId) }), productId: toBinary(productId), 'articles.articleId': { $all: articleIds.map(toBinary) }, 'paths.pathId': { $ne: path } },
      { $push: { paths: { pathId: path, completedAt: at } } },
    );
  }

  async completersOf({ kind, id, productId }: Completable, { limit, after }: Parameters<LearningProgressStore['completersOf']>[1]): ReturnType<LearningProgressStore['completersOf']> {
    const [{ list, key }, asked] = [KEPT[kind], canonicalUuid(id)];
    if (asked === undefined) return { total: 0, completers: [] };
    const completed = { productId: toBinary(productId), [`${list}.${key}`]: toBinary(asked) };
    const when = { $first: { $map: { input: { $filter: { input: `$${list}`, cond: { $eq: [`$$this.${key}`, toBinary(asked)] } } }, in: '$$this.completedAt' } } };
    const later = after === undefined ? [] : [{ $match: { $or: [{ completedAt: { $lt: after.completedAt } }, { completedAt: after.completedAt, contactId: { $lt: toBinary(after.contactId) } }] } }];
    const [total, rows] = await Promise.all([
      this.progress.driver.countDocuments(completed),
      this.progress.driver.aggregate<{ contactId: Binary; completedAt: Date }>(completed, [{ $project: { contactId: 1, completedAt: when } }, ...later, { $sort: { completedAt: -1, contactId: -1 } }, { $limit: limit }]),
    ]);
    return { total, completers: rows.map(({ contactId, completedAt }) => ({ contactId: fromBinary(contactId), completedAt })) };
  }

  async finishersByPath(productId: string): Promise<ReadonlyMap<string, number>> {
    const rows = await this.progress.driver.aggregate<{ _id: Binary; people: number }>({ productId: toBinary(productId) }, [{ $unwind: '$paths' }, { $group: { _id: '$paths.pathId', people: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, people }) => [fromBinary(_id), people]));
  }

  async countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const contact = canonicalUuid(contactId);
    if (contact === undefined) return new Map();
    const docs = await this.progress.find({ contactId: toBinary(contact), productId: { $in: productIds.map(toBinary) } }, { projection: { productId: 1, 'articles.number': 1 } });
    return new Map(docs.filter(({ articles }) => articles.length > 0).map(({ productId, articles }) => [fromBinary(productId), articles.length]));
  }

  async erase(contactId: string, productId: string): Promise<boolean> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return false;
    return (await this.progress.deleteMany({ contactId: toBinary(contact), productId: toBinary(product) })).deletedCount > 0;
  }
}
