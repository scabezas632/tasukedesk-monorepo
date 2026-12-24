import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomerFormAliasNotAvailableError, CustomerFormNotAllowedError, CustomerFormRequiresAliasError } from '../domain/custom-field.errors.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

export interface CustomerProductQuery {
  /** A customer: the token their product or their group signed. The product is the token's, or the alias's for a group; never a parameter. */
  readonly actor: ActorRef;
  /** The caller's text: the alias a group's customer chose (ADR-0116 §9). Required by a group's widget, refused by a product's. */
  readonly aliasId?: string | undefined;
}

/** The product a customer writes to, and for a group's alias the level-1 topic whose subtree is all the customer may choose under it. */
export interface CustomerProduct {
  readonly productId: string;
  readonly aliasTopicId?: string;
}

export type CustomerProductSourceError = CustomerFormNotAllowedError | CustomerFormRequiresAliasError | CustomerFormAliasNotAvailableError;

/**
 * Golden rule 9: which product a customer reads of (its form, its articles) is decided here, not in the guard. A product's customer reads their product's, and an alias sent with them is
 * refused, as `POST /v1/tickets` refuses it. A group's customer names an alias the group offers now (ADR-0116 §10: its product active, its level-1 topic active); the alias being in the
 * group is what makes its product a member (removing a product from a group removes its aliases).
 */
export class CustomerProductSource {
  constructor(
    private readonly groups: Pick<ProductGroupRepository, 'findById'>,
    private readonly products: Pick<ProductRepository, 'findById'>,
    private readonly trees: Pick<TopicTreeRepository, 'findByProduct'>,
  ) {}

  async of({ actor, aliasId: named }: CustomerProductQuery): Promise<Result<CustomerProduct, CustomerProductSourceError>> {
    if (actor.type !== 'CONTACT') return Err(new CustomerFormNotAllowedError());
    if (!isGroupContact(actor)) return named === undefined ? Ok({ productId: actor.productId }) : Err(new CustomerFormAliasNotAvailableError());
    if (named === undefined) return Err(new CustomerFormRequiresAliasError());
    const [groupId, aliasId] = [canonicalUuid(actor.groupId), canonicalUuid(named)];
    if (groupId === undefined || aliasId === undefined) return Err(new CustomerFormAliasNotAvailableError());
    const group = await this.groups.findById(groupId);
    const alias = group.isSome() ? group.unwrap().aliases.find((candidate) => candidate.id === aliasId) : undefined;
    if (alias === undefined) return Err(new CustomerFormAliasNotAvailableError());
    const [product, tree] = await Promise.all([this.products.findById(alias.productId), this.trees.findByProduct(alias.productId)]);
    const offered = product.isSome() && product.unwrap().active && tree.isSome() && tree.unwrap().isActive(alias.topicId) && tree.unwrap().depthOf(alias.topicId) === 1;
    return offered ? Ok({ productId: alias.productId, aliasTopicId: alias.topicId }) : Err(new CustomerFormAliasNotAvailableError());
  }
}
