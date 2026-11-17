import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/** A quick reply (ADR-0080) that names a topic in its `topicIds`: its id, its title (configuration, never in an event or a log) and its scope. */
export interface TopicCannedResponseReference {
  readonly id: string;
  readonly title: string;
  readonly scope: 'PRODUCT' | 'TEAM' | 'PERSONAL';
}

/**
 * ADR-0114 §2: the quick replies of a product that name a topic, archived ones included, and their cleanup when the topic is deleted. The canned-responses context
 * implements it (`CannedResponseTopicReferences`, bound through its `CannedResponseStoreModule`): products never reads quick replies itself. `forget` joins the unit
 * of work it is called in, so the topic and its references go in one transaction. Ids are canonical text.
 */
export interface TopicCannedResponseReferences {
  /** Every reply of the product naming the topic, in no particular order. */
  listNaming(productId: string, topicId: string): Promise<readonly TopicCannedResponseReference[]>;
  /** Removes the topic from every reply of the product that names it, each with its own event. */
  forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
}
