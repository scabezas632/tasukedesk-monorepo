import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TopicTree } from './topic-tree.js';

export interface TopicTreeRepository {
  /** The tree of a product (its id is the product's): `None` for a product that never had a topic. */
  findByProduct(productId: string): Promise<Option<TopicTree>>;
  /** The tree that holds that topic: a topic is renamed, moved, archived and restored by its own id, which derives its product. */
  findByTopic(topicId: string): Promise<Option<TopicTree>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of a product's tree: the whole tree is one
   * document under one version, so two admins changing it cannot both succeed on the same state (its rules span topics: "A under B" and "B under A"
   * concurrently would make a cycle, ADR-0042).
   */
  save(tree: TopicTree): Promise<Result<void, ConcurrencyError>>;
}
