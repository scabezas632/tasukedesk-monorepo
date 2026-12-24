import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** Which product a customer reads the articles of (ADR-0170 §2, ADR-0116 §9). Implemented by products, the same way it picks the form they fill. */
export interface KnowledgeCustomerSource {
  /** That of their token, or that of the alias they chose in the widget of a group, with the topic the alias stands for. `None` for whoever is not a customer, and without an alias the group offers now. */
  sourceOf(actor: ActorRef, aliasId?: string): Promise<Option<{ readonly productId: string; readonly topicId?: string }>>;
}
