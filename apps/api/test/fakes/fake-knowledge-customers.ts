import type { CustomerAcademy, KnowledgeCustomerSource } from '../../src/knowledge/application/ports/knowledge-customer.source.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { None, Some } from '../../src/shared/kernel/result.js';

/** What each customer reads, as `products` answers it: whoever comes from a product, that one; whoever comes from a group, any group, the one given. */
export class FakeKnowledgeCustomers implements KnowledgeCustomerSource {
  constructor(private readonly group: Required<CustomerAcademy> = { productIds: [], aliases: [] }) {}

  sourceOf(actor: ActorRef, aliasId?: string): ReturnType<KnowledgeCustomerSource['sourceOf']> {
    if (actor.type !== 'CONTACT') return Promise.resolve(None);
    if ('productId' in actor) return Promise.resolve(aliasId === undefined ? Some({ productId: actor.productId }) : None);
    const alias = this.group.aliases.find(({ id }) => id === aliasId);
    return Promise.resolve(alias === undefined ? None : Some({ productId: alias.productId, topicId: alias.topicId }));
  }

  academyOf(actor: ActorRef): ReturnType<KnowledgeCustomerSource['academyOf']> {
    if (actor.type !== 'CONTACT') return Promise.resolve(None);
    return Promise.resolve(Some('productId' in actor ? { productIds: [actor.productId] } : this.group));
  }

  async reads(actor: ActorRef, productId: string): Promise<boolean> {
    const academy = await this.academyOf(actor);
    return academy.isSome() && academy.unwrap().productIds.includes(productId);
  }
}
