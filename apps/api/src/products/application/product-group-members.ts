import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { ProductGroupMemberNotFoundError } from '../domain/product-group.errors.js';
import type {
  InvalidProductGroupDataError,
  ProductGroupMemberAlreadyExistsError,
  ProductGroupMemberLimitReachedError,
  ProductGroupNotFoundError,
} from '../domain/product-group.errors.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import { forgetRulesOfAliases } from './group-alias-cascade.js';
import type { AliasAutomationRuleReferences } from './ports/alias-automation-rule-references.js';
import { loadGroup } from './product-group-administration.js';
import type { ProductGroupAdministrationPolicy, ProductGroupSaveError, RemovedAliases } from './product-group-administration.js';

export interface ProductGroupMemberCommand {
  readonly actor: ActorRef;
  /** The caller's text: both arrive in a path. */
  readonly groupId: string;
  readonly productId: string;
  readonly correlationId?: string;
}

export type AddProductGroupMemberError =
  | ProductAdministrationNotAllowedError
  | ProductGroupNotFoundError
  | ProductNotFoundError
  | InvalidProductGroupDataError
  | ProductGroupMemberAlreadyExistsError
  | ProductGroupMemberLimitReachedError
  | ProductGroupSaveError;

/**
 * ADR-0116 §4: the TENANT_ADMIN adds a product of the organization to a group; membership alone decides what the group offers. An inactive product may join (its
 * aliases are kept and not offered, §10). The product is read in the tenant of the request, so one of another organization is not found.
 */
export class AddProductGroupMember {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ProductGroupMemberCommand): Promise<Result<void, AddProductGroupMemberError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, Exclude<AddProductGroupMemberError, ProductAdministrationNotAllowedError>>> => {
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const productId = canonicalUuid(command.productId);
      if (productId === undefined) return Err(new ProductNotFoundError('unknown')); // not an id: never asked of the store, never repeated
      if ((await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId));
      const added = group.addMember(productId, ctx);
      if (added.isErr()) return added;
      return this.groups.save(group);
    });
  }
}

/**
 * ADR-0116 §10: the TENANT_ADMIN removes a product from a group, and its aliases in that group go with it; the product's rules that name them are paused in the
 * same unit of work (§14). Answers their ids; tickets that entered through the group keep their alias. Only membership is checked: a product deleted meanwhile can still be removed.
 */
export class RemoveProductGroupMember {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly rules: AliasAutomationRuleReferences,
  ) {}

  async execute(
    command: ProductGroupMemberCommand,
  ): Promise<Result<RemovedAliases, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | ProductGroupMemberNotFoundError | ProductGroupSaveError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<RemovedAliases, ProductGroupNotFoundError | ProductGroupMemberNotFoundError | ProductGroupSaveError>> => {
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const productId = canonicalUuid(command.productId);
      if (productId === undefined) return Err(new ProductGroupMemberNotFoundError(group.id)); // not an id: never a member
      const removed = group.removeMember(productId, ctx);
      if (removed.isErr()) return removed;
      const saved = await this.groups.save(group);
      return saved.isErr() ? saved : forgetRulesOfAliases(this.rules, removed.unwrap().removedAliasIds.map((id) => ({ id, productId })), ctx);
    });
  }
}
