import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductGroupMemberNotFoundError } from '../domain/product-group.errors.js';
import type { ProductGroup, ProductGroupAlias } from '../domain/product-group.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { AliasAutomationRuleReferences } from './ports/alias-automation-rule-references.js';
import type { ProductGroupSaveError, RemovedAliases } from './product-group-administration.js';

/** An alias that points at a topic, with its group: what the delete dialog of the topic lists (ADR-0116 §10). Configuration, never personal data. */
export interface TopicGroupAliasReference {
  readonly groupId: string;
  readonly groupName: string;
  readonly aliasId: string;
  readonly label: string;
}

/** Every alias of the organization's groups that points at the topic, group by group (oldest first), each group's in its order. */
export async function aliasesOfTopic(groups: ProductGroupRepository, topicId: string): Promise<TopicGroupAliasReference[]> {
  return (await groups.findAll()).flatMap((group) =>
    group.aliases.filter((alias) => alias.topicId === topicId).map((alias) => ({ groupId: group.id, groupName: group.name, aliasId: alias.id, label: alias.label })),
  );
}

/** How many aliases of the organization's groups point at the product: what its deletion removes (ADR-0115 §3 usages, ADR-0116 §10). */
export async function aliasCountOfProduct(groups: ProductGroupRepository, productId: string): Promise<number> {
  return (await groups.findAll()).reduce((count, group) => count + group.aliases.filter((alias) => alias.productId === productId).length, 0);
}

/**
 * ADR-0116 §10 with ADR-0115 §2: a deleted topic takes the aliases that point at it, in every group, inside the caller's unit of work.
 * Answers their ids, for the automation rules that name them (§14).
 */
export function removeAliasesOfTopic(groups: ProductGroupRepository, topicId: string, ctx: DomainContext): Promise<Result<RemovedAliases, ProductGroupSaveError>> {
  return everyGroup(groups, (group) => Ok(group.removeAliasesOfTopic(topicId, ctx)));
}

/**
 * ADR-0116 §10 with ADR-0115 §3: a deleted product leaves every group it is a member of, with its aliases there, inside the caller's unit of work.
 * A group that refuses to let it go fails the whole deletion (never a product deleted while a group still names it).
 */
export function removeProductFromGroups(
  groups: ProductGroupRepository,
  productId: string,
  ctx: DomainContext,
): Promise<Result<RemovedAliases, ProductGroupSaveError | ProductGroupMemberNotFoundError>> {
  return everyGroup(groups, (group) => (group.hasMember(productId) ? group.removeMember(productId, ctx).map((removed) => removed.removedAliasIds) : Ok([])));
}

/**
 * Applies the change to every group of the organization and saves EVERY group, changed or not: an unchanged save still bumps its version, so a concurrent
 * `AddGroupAlias` (it reads the topic tree) or `AddProductGroupMember` (it reads the product) conflicts on the group and re-reads, instead of both
 * committing and leaving an alias or a member that names what was just deleted (a write skew). Groups are few per organization.
 */
async function everyGroup<E>(
  groups: ProductGroupRepository,
  change: (group: ProductGroup) => Result<readonly string[], E>,
): Promise<Result<RemovedAliases, ProductGroupSaveError | E>> {
  const removedAliasIds: string[] = [];
  for (const group of await groups.findAll()) {
    const changed = change(group);
    if (changed.isErr()) return changed;
    removedAliasIds.push(...changed.unwrap());
    const saved = await groups.save(group);
    if (saved.isErr()) return saved;
  }
  return Ok({ removedAliasIds });
}

/**
 * ADR-0116 §14: the automation rules that name the removed aliases lose those conditions and are paused, product by product (a rule names only aliases of its
 * product), in the caller's unit of work. Answers the aliases' ids.
 */
export async function forgetRulesOfAliases(
  rules: AliasAutomationRuleReferences,
  removed: readonly Pick<ProductGroupAlias, 'id' | 'productId'>[],
  ctx: DomainContext,
): Promise<Result<RemovedAliases, ProductGroupSaveError>> {
  const byProduct = new Map<string, string[]>();
  for (const alias of removed) byProduct.set(alias.productId, [...(byProduct.get(alias.productId) ?? []), alias.id]);
  for (const [productId, aliasIds] of byProduct) {
    const forgotten = await rules.forgetAliases(productId, aliasIds, ctx);
    if (forgotten.isErr()) return forgotten;
  }
  return Ok({ removedAliasIds: removed.map((alias) => alias.id) });
}
