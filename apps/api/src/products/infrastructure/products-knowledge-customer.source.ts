import type { KnowledgeCustomerSource } from '../../knowledge/application/ports/knowledge-customer.source.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { CustomerAcademySource } from '../application/customer-academy-source.js';
import type { CustomerProductSource } from '../application/customer-product-source.js';

/** Implements the knowledge port (ADR-0170 §2, §4): a request is offered the articles of the product its form is of, and the academy has those of every product the customer reads. */
export class ProductsKnowledgeCustomerSource implements KnowledgeCustomerSource {
  constructor(
    private readonly source: CustomerProductSource,
    private readonly academy: CustomerAcademySource,
  ) {}

  async sourceOf(actor: ActorRef, aliasId?: string): ReturnType<KnowledgeCustomerSource['sourceOf']> {
    const found = await this.source.of({ actor, aliasId });
    if (found.isErr()) return None;
    const { productId, aliasTopicId } = found.unwrap();
    return Some({ productId, ...(aliasTopicId === undefined ? {} : { topicId: aliasTopicId }) });
  }

  academyOf(actor: ActorRef): ReturnType<KnowledgeCustomerSource['academyOf']> {
    return this.academy.of(actor);
  }

  reads(actor: ActorRef, productId: string): Promise<boolean> {
    return this.academy.reads(actor, productId);
  }
}
