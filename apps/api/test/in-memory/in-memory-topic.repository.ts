import { TopicNameTakenError } from '../../src/products/domain/topic.errors.js';
import { Topic, topicNameKey } from '../../src/products/domain/topic.js';
import type { TopicSnapshot } from '../../src/products/domain/topic.js';
import type { TopicRepository } from '../../src/products/domain/topic.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';

/** Same contract as the Mongo repository, including one active topic per name and product. */
export class InMemoryTopicRepository implements TopicRepository {
  private readonly rows = new Map<string, TopicSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Topic>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Topic.fromSnapshot(row)));
  }

  save(topic: Topic): Promise<Result<void, ConcurrencyError | TopicNameTakenError>> {
    const snapshot = topic.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Topic', snapshot.id)));
    const key = topicNameKey(snapshot.name);
    const rival = [...this.rows.values()].some((r) => r.id !== snapshot.id && r.productId === snapshot.productId && !r.archived && topicNameKey(r.name) === key);
    if (!snapshot.archived && rival) return Promise.resolve(Err(new TopicNameTakenError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...topic.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** What is stored, as snapshots: the source of the in-memory reader. */
  snapshots(): TopicSnapshot[] {
    return [...this.rows.values()].map((row) => ({ ...row }));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
