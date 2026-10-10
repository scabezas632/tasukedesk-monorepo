import type { TopicTreeRepository } from '../../src/products/domain/topic-tree.repository.js';
import { TopicTree } from '../../src/products/domain/topic-tree.js';
import type { TopicTreeSnapshot } from '../../src/products/domain/topic-tree.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one tree per product, optimistic concurrency on the whole tree. */
export class InMemoryTopicTreeRepository implements TopicTreeRepository {
  private readonly rows = new TenantRows<TopicTreeSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByProduct(productId: string): Promise<Option<TopicTree>> {
    const row = this.rows.get(productId);
    return Promise.resolve(row === undefined ? None : Some(TopicTree.fromSnapshot(row)));
  }

  findByTopic(topicId: string): Promise<Option<TopicTree>> {
    const row = [...this.rows.values()].find((r) => r.topics.some((t) => t.id === topicId));
    return Promise.resolve(row === undefined ? None : Some(TopicTree.fromSnapshot(row)));
  }

  save(tree: TopicTree): Promise<Result<void, ConcurrencyError>> {
    const snapshot = tree.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('TopicTree', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...tree.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** What is stored, as snapshots: the source of the in-memory reader. */
  snapshots(): TopicTreeSnapshot[] {
    return [...this.rows.values()].map((row) => ({ ...row, topics: row.topics.map((t) => ({ ...t })) }));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
