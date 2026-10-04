import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TopicNameTakenError } from './topic.errors.js';
import type { Topic } from './topic.js';

export interface TopicRepository {
  findById(id: string): Promise<Option<Topic>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(TopicNameTakenError)` when it would leave two ACTIVE topics of a
   * product with the same name (a new one, or a rename): a unique index decides, so concurrent writers cannot both succeed.
   * An archived topic frees its name.
   */
  save(topic: Topic): Promise<Result<void, ConcurrencyError | TopicNameTakenError>>;
}
