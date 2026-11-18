import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductGroupNotFoundError } from '../domain/product-group.errors.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { loadGroup } from './product-group-administration.js';
import type { ProductGroupAdministrationPolicy } from './product-group-administration.js';

/** A level-1 topic of a member product: what an alias can point to (active) or the name of one an alias still points to (archived). */
export interface ProductGroupTopicView {
  readonly id: string;
  /** Free text of the administrator: never in events or logs. */
  readonly name: string;
  readonly archived: boolean;
}

export interface ProductGroupMemberTopics {
  readonly productId: string;
  readonly topics: readonly ProductGroupTopicView[];
}

/**
 * ADR-0116 §6: the level-1 topics of every member product of a group, in member order, for the alias editor. A read of the group, so the TENANT_ADMIN only (as every
 * group route), whether or not they have a role in the products: reading a product's own topic list stays for its members (ADR-0038). Deeper topics are left out,
 * archived ones are kept and flagged (an alias may still point to one); a product that never had a topic has none.
 */
export class GetProductGroupTopics {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly groupId: string }): Promise<Result<ProductGroupMemberTopics[], ProductAdministrationNotAllowedError | ProductGroupNotFoundError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const loaded = await loadGroup(this.groups, query.groupId);
    if (loaded.isErr()) return loaded;
    return Ok(
      await Promise.all(
        loaded.unwrap().members.map(async (productId) => {
          const tree = await this.trees.findByProduct(productId);
          const topics = tree.isSome() ? tree.unwrap().topics().filter((topic) => topic.depth === 1) : [];
          return { productId, topics: topics.map(({ id, name, archived }) => ({ id, name, archived })) };
        }),
      ),
    );
  }
}
