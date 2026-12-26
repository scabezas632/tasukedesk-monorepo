import type { ArticleReadingStore, RecordedReading, TicketReading } from '../../src/knowledge/application/ports/article-reading.store.js';
import { latestPerArticle } from '../../src/knowledge/domain/article-reading.js';
import type { AnswerTally, ArticleReading } from '../../src/knowledge/domain/article-reading.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

interface Row extends TicketReading {
  readonly id: string;
  readonly contactId: string;
  readonly ticketIds: readonly string[];
}

const answersOf = (rows: readonly Row[]): AnswerTally => ({ opened: rows.length, resolved: rows.filter((row) => row.resolved === true).length, unresolved: rows.filter((row) => row.resolved === false).length });
const ticketsOf = (rows: readonly Row[]): number => new Set(rows.flatMap((row) => row.ticketIds)).size;

/** Same contract as the Mongo store. */
export class InMemoryArticleReadingStore implements ArticleReadingStore {
  private readonly rows = new TenantRows<Row>();

  record({ id, productId, contactId, articleId, place, language, at, since, resolved }: RecordedReading): Promise<void> {
    const same = this.rows.values().find((row) => row.contactId === contactId && row.productId === productId && row.articleId === articleId && row.place === place && row.readAt > since && row.ticketIds.length === 0);
    const row = same ?? { id, productId, contactId, articleId, place, readAt: at, resolved: null, ticketIds: [] };
    this.rows.set(row.id, { ...row, readAt: at, resolved: resolved ?? row.resolved, ...(language === undefined ? {} : { language }) });
    return Promise.resolve();
  }

  linkTicket({ ticketId, productId, contactId, from, until }: Parameters<ArticleReadingStore['linkTicket']>[0]): Promise<void> {
    for (const row of this.rows.values()) {
      if (row.contactId === contactId && row.productId === productId && row.readAt >= from && row.readAt <= until) this.rows.set(row.id, { ...row, ticketIds: [...new Set([...row.ticketIds, ticketId])] });
    }
    return Promise.resolve();
  }

  latestOf(contactId: string, productId: string, limit: number): Promise<readonly ArticleReading[]> {
    const latest = latestPerArticle(this.of(contactId, productId)).slice(0, limit);
    return Promise.resolve(latest.map(({ articleId, place, readAt, resolved, language }) => ({ articleId, place, readAt, resolved, ...(language === undefined ? {} : { language }) })));
  }

  ofTicket(ticketId: string): Promise<readonly TicketReading[]> {
    const id = canonicalUuid(ticketId);
    const found = this.rows.values().filter((row) => id !== undefined && row.ticketIds.includes(id));
    return Promise.resolve(found.sort((a, b) => b.readAt.getTime() - a.readAt.getTime()).map(({ productId, articleId, place, readAt, resolved, language }) => ({ productId, articleId, place, readAt, resolved, ...(language === undefined ? {} : { language }) })));
  }

  tallyOf(productId: string, { from, to }: Parameters<ArticleReadingStore['tallyOf']>[1]): ReturnType<ArticleReadingStore['tallyOf']> {
    const read = this.rows.values().filter((row) => row.productId === productId && row.readAt >= from && row.readAt < to);
    const inPlace = (place: Row['place'], articleId?: string): readonly Row[] => read.filter((row) => row.place === place && (articleId === undefined || row.articleId === articleId));
    const articles = new Map(
      [...new Set(read.map((row) => row.articleId))].map((articleId) => {
        const rows = inPlace('REQUEST', articleId);
        return [articleId, { ...answersOf(rows), tickets: ticketsOf(rows), academy: answersOf(inPlace('ACADEMY', articleId)) }] as const;
      }),
    );
    return Promise.resolve({ tickets: ticketsOf(inPlace('REQUEST')), articles });
  }

  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = productIds.map((productId) => [productId, this.of(contactId, productId).length] as const);
    return Promise.resolve(new Map(counts.filter(([, count]) => count > 0)));
  }

  erase(contactId: string, productId: string): Promise<number> {
    const rows = this.of(contactId, productId);
    for (const row of rows) this.rows.delete(row.id);
    return Promise.resolve(rows.length);
  }

  private of(contactId: string, productId: string): Row[] {
    const [contact, product] = [canonicalUuid(contactId), canonicalUuid(productId)];
    return this.rows.values().filter((row) => row.contactId === contact && row.productId === product);
  }
}
