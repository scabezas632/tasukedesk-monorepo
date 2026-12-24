import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/**
 * ADR-0115 §2, ADR-0170 §1: the articles of a product that name a topic, whatever their state, and their cleanup when the topic is deleted. The knowledge context implements it
 * (`ArticleTopicReferences`, bound through its `KnowledgeStoreModule`): products never reads an article itself. `forget` joins the unit of work it is called in, so the topic and its
 * references go in one transaction. Ids are canonical text.
 */
export interface TopicArticleReferences {
  /** How many articles of the product name the topic: the dialog says a number, not titles. */
  countNaming(productId: string, topicId: string): Promise<number>;
  /** Takes the topic out of every article of the product that names it, each with its own event. Nothing is published by it. */
  forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>>;
}
