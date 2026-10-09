import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CustomerTopicsNotAllowedError } from '../domain/topic.errors.js';
import type { TopicReader } from './ports/topic.reader.js';

export interface ListCustomerTopicsQuery {
  /** A customer: the token their product signed. The product is the token's, never a parameter. */
  readonly actor: ActorRef;
}

/** What a customer reads of a topic: its id, its name and where it hangs. Not its product (it is theirs), not whether it was archived (archived ones are not listed). */
export interface CustomerTopic {
  readonly id: string;
  readonly name: string;
  readonly parentTopicId: string | null;
  readonly depth: number;
}

export interface CustomerTopics {
  readonly items: readonly CustomerTopic[];
}

const byName = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/**
 * The topics a customer may choose from when they open a ticket (ADR-0042, slice 8d): the ACTIVE topics of the product of their token, as one tree in a fixed order: by
 * level, and by name within a level, so a client builds the cascade (up to three levels) without sorting. It writes nothing. Agents read the configuration (`ListTopics`).
 */
export class ListCustomerTopics {
  constructor(private readonly reader: TopicReader) {}

  async execute(query: ListCustomerTopicsQuery): Promise<Result<CustomerTopics, CustomerTopicsNotAllowedError>> {
    const { actor } = query;
    if (actor.type !== 'CONTACT') return Err(new CustomerTopicsNotAllowedError());
    const rows = await this.reader.activeOfProduct(actor.productId);
    const items = [...rows]
      .sort((a, b) => a.depth - b.depth || byName.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
      .map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth }));
    return Ok({ items });
  }
}
