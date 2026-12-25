import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { aliasViewsOf } from './product-group-administration.js';

/** An alias a group offers (ADR-0116 §9): the level-1 topic of one of its products it stands for. */
export interface AcademyAlias {
  readonly id: string;
  readonly label: string;
  readonly productId: string;
  readonly topicId: string;
}

export interface CustomerAcademy {
  readonly productIds: readonly string[];
  /** In the order of the group's administrator. Absent for a product, which is gone through by its topics. */
  readonly aliases?: readonly AcademyAlias[];
}

/**
 * Golden rule 9, ADR-0170 §2, §8: of which products a customer reads what is published. That of their token, or every product of their group; one that is not active, and an alias the group
 * does not offer now, are left out (ADR-0116 §10).
 */
export class CustomerAcademySource {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
  ) {}

  /** `None` for whoever is not a customer. */
  async of(actor: ActorRef): Promise<Option<CustomerAcademy>> {
    if (actor.type !== 'CONTACT') return None;
    if (!isGroupContact(actor)) return Some({ productIds: [actor.productId] });
    const group = await this.groupOf(actor.groupId);
    if (group === undefined) return Some({ productIds: [], aliases: [] });
    const [active, aliases] = await Promise.all([Promise.all(group.members.map((id) => this.isActive(id))), aliasViewsOf(group, this.products, this.trees)]);
    return Some({
      productIds: group.members.filter((_, index) => active[index]),
      aliases: aliases.filter(({ available }) => available).map(({ id, label, productId, topicId }) => ({ id, label, productId, topicId })),
    });
  }

  /** Whether the customer reads what this product publishes. */
  async reads(actor: ActorRef, productId: string): Promise<boolean> {
    if (actor.type !== 'CONTACT') return false;
    if (!isGroupContact(actor)) return actor.productId === productId;
    const group = await this.groupOf(actor.groupId);
    return group !== undefined && group.members.includes(productId) && (await this.isActive(productId));
  }

  private async groupOf(named: string) {
    const groupId = canonicalUuid(named);
    const found = groupId === undefined ? None : await this.groups.findById(groupId);
    return found.isSome() ? found.unwrap() : undefined;
  }

  private async isActive(productId: string): Promise<boolean> {
    const product = await this.products.findById(productId);
    return product.isSome() && product.unwrap().active;
  }
}
