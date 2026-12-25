import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleReadingStore, TicketReading } from '../../application/ports/article-reading.store.js';
import type { ArticleReadingDoc } from './article-reading.schema.js';

/** `article_readings` (ADR-0170 §4, §10) behind the tenant chokepoint; its TTL index forgets each row after its term. */
export class MongoArticleReadingStore implements ArticleReadingStore {
  constructor(private readonly readings: TenantScopedCollection<ArticleReadingDoc>) {}

  /** Two answers at the same instant may leave two rows of one reading: whoever reads them takes each article once. */
  async record({ id, productId, contactId, articleId, at, since, resolved }: Parameters<ArticleReadingStore['record']>[0]): Promise<void> {
    await this.readings.updateOne(
      { contactId: toBinary(contactId), productId: toBinary(productId), articleId: toBinary(articleId), readAt: { $gt: since }, ticketIds: { $size: 0 } },
      { $set: { readAt: at, ...(resolved === undefined ? {} : { resolved }) }, $setOnInsert: { _id: toBinary(id), ticketIds: [], ...(resolved === undefined ? { resolved: null } : {}) } },
      { upsert: true },
    );
  }

  async linkTicket({ ticketId, productId, contactId, from, until }: Parameters<ArticleReadingStore['linkTicket']>[0]): Promise<void> {
    await this.readings.updateMany({ contactId: toBinary(contactId), productId: toBinary(productId), readAt: { $gte: from, $lte: until } }, { $addToSet: { ticketIds: toBinary(ticketId) } });
  }

  async ofTicket(ticketId: string): Promise<readonly TicketReading[]> {
    const id = canonicalUuid(ticketId); // BSON UUIDs would throw on what is not one
    if (id === undefined) return [];
    const docs = await this.readings.find({ ticketIds: toBinary(id) }, { sort: { readAt: -1, _id: -1 } });
    return docs.map(({ productId, articleId, readAt, resolved }) => ({ productId: fromBinary(productId), articleId: fromBinary(articleId), readAt, resolved }));
  }

  async tallyOf(productId: string, { from, to }: Parameters<ArticleReadingStore['tallyOf']>[1]): ReturnType<ArticleReadingStore['tallyOf']> {
    const read = { productId: toBinary(productId), readAt: { $gte: from, $lt: to } };
    const eachTicket = { $unwind: '$ticketIds' };
    const [articles, afterEach, afterAny] = await Promise.all([
      this.readings.driver.aggregate<{ _id: Binary; opened: number; resolved: number; unresolved: number }>(read, [
        { $group: { _id: '$articleId', opened: { $sum: 1 }, resolved: { $sum: { $cond: [{ $eq: ['$resolved', true] }, 1, 0] } }, unresolved: { $sum: { $cond: [{ $eq: ['$resolved', false] }, 1, 0] } } } },
      ]),
      this.readings.driver.aggregate<{ _id: Binary; tickets: number }>(read, [eachTicket, { $group: { _id: { articleId: '$articleId', ticketId: '$ticketIds' } } }, { $group: { _id: '$_id.articleId', tickets: { $sum: 1 } } }]),
      this.readings.driver.aggregate<{ tickets: number }>(read, [eachTicket, { $group: { _id: '$ticketIds' } }, { $count: 'tickets' }]),
    ]);
    const tickets = new Map(afterEach.map((row) => [fromBinary(row._id), row.tickets]));
    return {
      tickets: afterAny[0]?.tickets ?? 0,
      articles: new Map(
        articles.map(({ _id, opened, resolved, unresolved }) => {
          const articleId = fromBinary(_id);
          return [articleId, { opened, resolved, unresolved, tickets: tickets.get(articleId) ?? 0 }];
        }),
      ),
    };
  }

  async countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return new Map();
    const counts = await Promise.all(productIds.map(async (productId) => [productId, await this.readings.countDocuments({ contactId: toBinary(id), productId: toBinary(productId) })] as const));
    return new Map(counts.filter(([, count]) => count > 0));
  }

  async erase(contactId: string, productId: string): Promise<number> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return 0;
    return (await this.readings.deleteMany({ contactId: toBinary(contact), productId: toBinary(product) })).deletedCount;
  }
}
