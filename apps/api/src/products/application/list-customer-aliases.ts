import { CustomerAuthenticationFailedError } from '../../contacts/domain/customer-authentication.errors.js';
import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicTree } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { customerTopicsOf } from './list-customer-topics.js';
import type { CustomerTopic } from './list-customer-topics.js';
import { aliasViewsOf } from './product-group-administration.js';

export interface ListCustomerAliasesQuery {
  /** A customer of a group's widget: the token the group signed. The group is the token's, never a parameter. */
  readonly actor: ActorRef;
}

/** What a customer reads of an alias: its id, its label and the topics they may choose under it. Never its product (ADR-0116 §9). */
export interface CustomerAlias {
  readonly id: string;
  readonly label: string;
  /** The ACTIVE subtree of the alias's level-1 topic, that topic first, in the order of `GET /v1/me/topics` (by level, by name within a level). */
  readonly topics: readonly CustomerTopic[];
}

export interface CustomerAliases {
  readonly items: readonly CustomerAlias[];
}

/** The active topics of `rootId` and under it, each with its depth in the product's tree. */
function activeSubtree(tree: TopicTree, rootId: string): CustomerTopic[] {
  const rows = tree.subtreeOf(rootId).flatMap((id) => {
    const topic = tree.topic(id);
    return topic === undefined || topic.archived ? [] : [{ id, name: topic.name, parentTopicId: topic.parentTopicId, depth: tree.depthOf(id) ?? 1 }];
  });
  return customerTopicsOf(rows);
}

/**
 * ADR-0116 §9 (`GET /v1/me/aliases`): what the first selector of a group's widget offers, in the administrator's order, and under each alias the topics the customer
 * may choose next. Only offered aliases (§10: product active, level-1 topic active). It writes nothing. A product's widget reads `GET /v1/me/topics` instead: any
 * caller but a group's customer gets the generic customer 401 the ADR gives the route.
 */
export class ListCustomerAliases {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
  ) {}

  async execute(query: ListCustomerAliasesQuery): Promise<Result<CustomerAliases, CustomerAuthenticationFailedError>> {
    const { actor } = query;
    // MISSING_CREDENTIALS: the route takes the credentials of a group's widget only, and these are not.
    if (actor.type !== 'CONTACT' || !isGroupContact(actor)) return Err(new CustomerAuthenticationFailedError('MISSING_CREDENTIALS'));
    const groupId = canonicalUuid(actor.groupId);
    const found = groupId === undefined ? undefined : await this.groups.findById(groupId);
    if (found === undefined || found.isNone()) return Ok({ items: [] });
    const offered = (await aliasViewsOf(found.unwrap(), this.products, this.trees)).filter((alias) => alias.available);
    const trees = new Map<string, TopicTree>();
    for (const productId of new Set(offered.map((alias) => alias.productId))) {
      const tree = await this.trees.findByProduct(productId);
      if (tree.isSome()) trees.set(productId, tree.unwrap());
    }
    const items = offered.flatMap((alias) => {
      const tree = trees.get(alias.productId); // read again: a tree gone meanwhile offers nothing
      return tree === undefined ? [] : [{ id: alias.id, label: alias.label, topics: activeSubtree(tree, alias.topicId) }];
    });
    return Ok({ items });
  }
}
