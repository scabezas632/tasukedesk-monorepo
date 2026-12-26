import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ArticleReadingStore, RecordedReading, TicketReading } from '../../application/ports/article-reading.store.js';
import { ReadingPlace } from '../../domain/article-reading.js';
import type { AnswerTally, ArticleReading } from '../../domain/article-reading.js';
import type { ArticleLanguage } from '../../domain/article.js';
import type { ArticleReadingDoc } from './article-reading.schema.js';

const inLanguage = (language: ArticleLanguage | null | undefined): Pick<ArticleReading, 'language'> => (language === null || language === undefined ? {} : { language });
const NONE: AnswerTally = { opened: 0, resolved: 0, unresolved: 0 };

/** `article_readings` (ADR-0170 §4, §10) behind the tenant chokepoint; its TTL index forgets each row after its term. */
export class MongoArticleReadingStore implements ArticleReadingStore {
  constructor(private readonly readings: TenantScopedCollection<ArticleReadingDoc>) {}

  /** Two answers at the same instant may leave two rows of one reading: whoever reads them takes each article once. */
  async record({ id, productId, contactId, articleId, place, language, at, since, resolved }: RecordedReading): Promise<void> {
    await this.readings.updateOne(
      { contactId: toBinary(contactId), productId: toBinary(productId), articleId: toBinary(articleId), place, readAt: { $gt: since }, ticketIds: { $size: 0 } },
      { $set: { readAt: at, ...(language === undefined ? {} : { language }), ...(resolved === undefined ? {} : { resolved }) }, $setOnInsert: { _id: toBinary(id), ticketIds: [], ...(resolved === undefined ? { resolved: null } : {}) } },
      { upsert: true },
    );
  }

  async linkTicket({ ticketId, productId, contactId, from, until }: Parameters<ArticleReadingStore['linkTicket']>[0]): Promise<void> {
    await this.readings.updateMany({ contactId: toBinary(contactId), productId: toBinary(productId), readAt: { $gte: from, $lte: until } }, { $addToSet: { ticketIds: toBinary(ticketId) } });
  }

  async latestOf(contactId: string, productId: string, limit: number): Promise<readonly ArticleReading[]> {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    if (contact === undefined || product === undefined) return [];
    // The first sort follows the index of one person's readings in a product, so the server cuts the list and no reading travels to be left out here.
    const rows = await this.readings.driver.aggregate<{ _id: Binary; place: ReadingPlace; readAt: Date; resolved: boolean | null; language?: ArticleLanguage | null }>({ contactId: toBinary(contact), productId: toBinary(product) }, [
      { $sort: { articleId: -1, readAt: -1 } },
      { $group: { _id: '$articleId', place: { $first: '$place' }, readAt: { $first: '$readAt' }, resolved: { $first: '$resolved' }, language: { $first: '$language' } } },
      { $sort: { readAt: -1, _id: -1 } },
      { $limit: limit },
    ]);
    return rows.map(({ _id, place, readAt, resolved, language }) => ({ articleId: fromBinary(_id), place, readAt, resolved, ...inLanguage(language) }));
  }

  async ofTicket(ticketId: string): Promise<readonly TicketReading[]> {
    const id = canonicalUuid(ticketId); // BSON UUIDs would throw on what is not one
    if (id === undefined) return [];
    const docs = await this.readings.find({ ticketIds: toBinary(id) }, { sort: { readAt: -1, _id: -1 } });
    return docs.map(({ productId, articleId, place, readAt, resolved, language }) => ({ productId: fromBinary(productId), articleId: fromBinary(articleId), place, readAt, resolved, ...inLanguage(language) }));
  }

  async tallyOf(productId: string, { from, to }: Parameters<ArticleReadingStore['tallyOf']>[1]): ReturnType<ArticleReadingStore['tallyOf']> {
    const read = { productId: toBinary(productId), readAt: { $gte: from, $lt: to } };
    const inRequests = { ...read, place: ReadingPlace.REQUEST };
    const eachTicket = { $unwind: '$ticketIds' };
    const [answers, afterEach, afterAny] = await Promise.all([
      this.readings.driver.aggregate<AnswerTally & { _id: { articleId: Binary; place: ReadingPlace } }>(read, [
        {
          $group: {
            _id: { articleId: '$articleId', place: '$place' },
            opened: { $sum: 1 },
            resolved: { $sum: { $cond: [{ $eq: ['$resolved', true] }, 1, 0] } },
            unresolved: { $sum: { $cond: [{ $eq: ['$resolved', false] }, 1, 0] } },
          },
        },
      ]),
      this.readings.driver.aggregate<{ _id: Binary; tickets: number }>(inRequests, [eachTicket, { $group: { _id: { articleId: '$articleId', ticketId: '$ticketIds' } } }, { $group: { _id: '$_id.articleId', tickets: { $sum: 1 } } }]),
      this.readings.driver.aggregate<{ tickets: number }>(inRequests, [eachTicket, { $group: { _id: '$ticketIds' } }, { $count: 'tickets' }]),
    ]);
    const tickets = new Map(afterEach.map((row) => [fromBinary(row._id), row.tickets]));
    const inPlace = new Map(answers.map(({ _id, opened, resolved, unresolved }) => [`${fromBinary(_id.articleId)}/${_id.place}`, { opened, resolved, unresolved }]));
    const articleIds = new Set(answers.map(({ _id }) => fromBinary(_id.articleId)));
    return {
      tickets: afterAny[0]?.tickets ?? 0,
      articles: new Map([...articleIds].map((articleId) => [articleId, { ...(inPlace.get(`${articleId}/${ReadingPlace.REQUEST}`) ?? NONE), tickets: tickets.get(articleId) ?? 0, academy: inPlace.get(`${articleId}/${ReadingPlace.ACADEMY}`) ?? NONE }])),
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
