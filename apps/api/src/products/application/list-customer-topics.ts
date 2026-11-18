import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { DomainError } from '../../shared/kernel/domain-error.js';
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

/**
 * ADR-0116 §9: `GET /v1/me/topics` is the widget of a product's; a group's widget reads its topics under its aliases (`GET /v1/me/aliases`), so there is one way to read
 * a group's topics. 422, with the route to use in the detail.
 */
export class TopicsRequireProductKeyError extends DomainError {
  readonly code = 'TOPICS_REQUIRE_PRODUCT_KEY';
  constructor() {
    super("The topics of a group's widget are read with GET /v1/me/aliases");
  }
}

const byName = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** The order a customer reads topics in: by level, and by name within a level, so a client builds the cascade without sorting. Only id, name, parent and depth. */
export function customerTopicsOf(rows: readonly CustomerTopic[]): CustomerTopic[] {
  return [...rows]
    .sort((a, b) => a.depth - b.depth || byName.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
    .map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth }));
}

/**
 * The topics a customer may choose from when they open a ticket (ADR-0042, slice 8d): the ACTIVE topics of the product of their token, as one tree in a fixed order: by
 * level, and by name within a level, so a client builds the cascade (up to three levels) without sorting. It writes nothing. Agents read the configuration (`ListTopics`).
 */
export class ListCustomerTopics {
  constructor(private readonly reader: TopicReader) {}

  async execute(query: ListCustomerTopicsQuery): Promise<Result<CustomerTopics, CustomerTopicsNotAllowedError | TopicsRequireProductKeyError>> {
    const { actor } = query;
    if (actor.type !== 'CONTACT') return Err(new CustomerTopicsNotAllowedError());
    if (isGroupContact(actor)) return Err(new TopicsRequireProductKeyError());
    const rows = await this.reader.activeOfProduct(actor.productId);
    return Ok({ items: customerTopicsOf(rows) });
  }
}
