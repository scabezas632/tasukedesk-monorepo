import type { KnowledgeCustomerSource } from '../../knowledge/application/ports/knowledge-customer.source.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { CustomerProductSource } from '../application/customer-product-source.js';

/** Implements the knowledge port (ADR-0170 §2, §4): the articles a customer reads are those of the product their form is of. */
export class ProductsKnowledgeCustomerSource implements KnowledgeCustomerSource {
  constructor(private readonly source: CustomerProductSource) {}

  async sourceOf(actor: ActorRef, aliasId?: string): ReturnType<KnowledgeCustomerSource['sourceOf']> {
    const found = await this.source.of({ actor, aliasId });
    if (found.isErr()) return None;
    const { productId, aliasTopicId } = found.unwrap();
    return Some({ productId, ...(aliasTopicId === undefined ? {} : { topicId: aliasTopicId }) });
  }
}
