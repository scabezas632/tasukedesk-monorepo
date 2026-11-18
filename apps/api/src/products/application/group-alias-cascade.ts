import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductGroup } from '../domain/product-group.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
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
  return everyGroup(groups, (group) => group.removeAliasesOfTopic(topicId, ctx));
}

/** ADR-0116 §10 with ADR-0115 §3: a deleted product leaves every group it is a member of, with its aliases there, inside the caller's unit of work. */
export function removeProductFromGroups(groups: ProductGroupRepository, productId: string, ctx: DomainContext): Promise<Result<RemovedAliases, ProductGroupSaveError>> {
  return everyGroup(groups, (group) => {
    if (!group.hasMember(productId)) return [];
    const removed = group.removeMember(productId, ctx);
    return removed.isOk() ? removed.unwrap().removedAliasIds : [];
  });
}

/**
 * Applies the change to every group of the organization and saves EVERY group, changed or not: an unchanged save still bumps its version, so a concurrent
 * `AddGroupAlias` (it reads the topic tree) or `AddProductGroupMember` (it reads the product) conflicts on the group and re-reads, instead of both
 * committing and leaving an alias or a member that names what was just deleted (a write skew). Groups are few per organization.
 */
async function everyGroup(groups: ProductGroupRepository, change: (group: ProductGroup) => readonly string[]): Promise<Result<RemovedAliases, ProductGroupSaveError>> {
  const removedAliasIds: string[] = [];
  for (const group of await groups.findAll()) {
    removedAliasIds.push(...change(group));
    const saved = await groups.save(group);
    if (saved.isErr()) return saved;
  }
  return Ok({ removedAliasIds });
}
