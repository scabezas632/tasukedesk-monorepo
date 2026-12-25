import type { Completable, CompletedArticle, Completer, LearningProgressStore, PathToFinish } from '../../src/knowledge/application/ports/learning-progress.store.js';
import type { ArticleCompletion, LearningProgress } from '../../src/knowledge/domain/learning-progress.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

interface Row extends LearningProgress {
  readonly contactId: string;
  readonly productId: string;
}

const keyOf = (contactId: string, productId: string): string => `${contactId}/${productId}`;

/** Same contract as the Mongo store. */
export class InMemoryLearningProgressStore implements LearningProgressStore {
  private readonly rows = new TenantRows<Row>();

  of(contactId: string, productIds: readonly string[]): Promise<LearningProgress> {
    const rows = productIds.flatMap((productId) => this.rows.get(keyOf(contactId, productId)) ?? []);
    return Promise.resolve({ articles: new Map(rows.flatMap(({ articles }) => [...articles])), paths: new Map(rows.flatMap(({ paths }) => [...paths])) });
  }

  complete({ contactId, productId, articleId, number, at }: CompletedArticle): Promise<void> {
    const row = this.rows.get(keyOf(contactId, productId)) ?? { contactId, productId, articles: new Map<string, ArticleCompletion>(), paths: new Map<string, Date>() };
    const had = row.articles.get(articleId);
    if (had === undefined || had.number < number) this.rows.set(keyOf(contactId, productId), { ...row, articles: new Map([...row.articles, [articleId, { number, completedAt: at }]]) });
    return Promise.resolve();
  }

  finish({ productId, pathId, articleIds, at, contactId }: PathToFinish): Promise<void> {
    const waiting = this.in(productId).filter((row) => (contactId === undefined || row.contactId === contactId) && !row.paths.has(pathId) && articleIds.length > 0 && articleIds.every((id) => row.articles.has(id)));
    for (const row of waiting) this.rows.set(keyOf(row.contactId, productId), { ...row, paths: new Map([...row.paths, [pathId, at]]) });
    return Promise.resolve();
  }

  completersOf({ kind, id, productId }: Completable, { limit, after }: { readonly limit: number; readonly after?: Completer | undefined }): ReturnType<LearningProgressStore['completersOf']> {
    const asked = canonicalUuid(id) ?? '';
    const completers = this.in(productId).flatMap(({ contactId, articles, paths }): Completer[] => {
      const completedAt = kind === 'ARTICLE' ? articles.get(asked)?.completedAt : paths.get(asked);
      return completedAt === undefined ? [] : [{ contactId, completedAt }];
    });
    const inOrder = completers.sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime() || (a.contactId < b.contactId ? 1 : -1));
    const from = after === undefined ? 0 : inOrder.findIndex(({ contactId }) => contactId === after.contactId) + 1;
    return Promise.resolve({ total: inOrder.length, completers: inOrder.slice(from, from + limit) });
  }

  finishersByPath(productId: string): Promise<ReadonlyMap<string, number>> {
    const people = new Map<string, number>();
    for (const pathId of this.in(productId).flatMap(({ paths }) => [...paths.keys()])) people.set(pathId, (people.get(pathId) ?? 0) + 1);
    return Promise.resolve(people);
  }

  countByProduct(contactId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = productIds.map((productId) => [productId, this.rows.get(keyOf(canonicalUuid(contactId) ?? '', productId))?.articles.size ?? 0] as const);
    return Promise.resolve(new Map(counts.filter(([, count]) => count > 0)));
  }

  erase(contactId: string, productId: string): Promise<boolean> {
    const key = keyOf(canonicalUuid(contactId) ?? '', canonicalUuid(productId) ?? '');
    const kept = this.rows.get(key) !== undefined;
    this.rows.delete(key);
    return Promise.resolve(kept);
  }

  private in(productId: string): Row[] {
    return this.rows.values().filter((row) => row.productId === productId);
  }
}
