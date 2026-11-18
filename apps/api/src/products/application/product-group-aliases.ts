import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { AliasNotFoundError, AliasProductNotInGroupError } from '../domain/product-group.errors.js';
import type { AliasLabelTakenError, AliasLimitReachedError, InvalidProductGroupDataError, ProductGroupNotFoundError } from '../domain/product-group.errors.js';
import type { ProductGroup } from '../domain/product-group.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicSnapshot } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { forgetRulesOfAliases } from './group-alias-cascade.js';
import { AliasTopicNotAvailableError } from './group-alias.errors.js';
import type { AliasAutomationRuleReferences } from './ports/alias-automation-rule-references.js';
import { loadGroup, saveIfChanged } from './product-group-administration.js';
import type { ProductGroupAdministrationPolicy, ProductGroupSaveError, RemovedAliases } from './product-group-administration.js';

interface GroupChangeDeps {
  readonly groups: ProductGroupRepository;
  readonly policy: ProductGroupAdministrationPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface GroupCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly groupId: string;
  readonly correlationId?: string;
}

/** Policy first (a 403 says nothing about the group), then the group is loaded and changed in one unit of work. */
async function changeGroup<T, E>(
  deps: GroupChangeDeps,
  command: GroupCommand,
  change: (group: ProductGroup, ctx: DomainContext) => Promise<Result<T, E>>,
): Promise<Result<T, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | E>> {
  const allowed = deps.policy.check(command.actor);
  if (allowed.isErr()) return allowed;
  const ctx = deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<T, ProductGroupNotFoundError | E>> => {
    const loaded = await loadGroup(deps.groups, command.groupId);
    if (loaded.isErr()) return loaded;
    return change(loaded.unwrap(), ctx);
  });
}

export interface AddGroupAliasCommand extends GroupCommand {
  readonly productId: string;
  readonly topicId: string;
  /** Left out: the topic's name (ADR-0116 §6). Given, it follows the rules of a label (a blank one is refused). */
  readonly label?: string | undefined;
}

export type AddGroupAliasError =
  | ProductAdministrationNotAllowedError
  | ProductGroupNotFoundError
  | AliasProductNotInGroupError
  | AliasTopicNotAvailableError
  | InvalidProductGroupDataError
  | AliasLabelTakenError
  | AliasLimitReachedError
  | ProductGroupSaveError;

/**
 * ADR-0116 §6: the TENANT_ADMIN adds an alias that points to a member product of the group and to an ACTIVE level-1 topic of it, read from the product's topic tree
 * in the same unit of work. Its label is the topic's name unless given; unique in the group. Last in the order. Answers its id.
 */
export class AddGroupAlias {
  private readonly deps: GroupChangeDeps;

  constructor(
    groups: ProductGroupRepository,
    private readonly trees: TopicTreeRepository,
    policy: ProductGroupAdministrationPolicy,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
  ) {
    this.deps = { groups, policy, unitOfWork, contexts };
  }

  async execute(command: AddGroupAliasCommand): Promise<Result<{ readonly aliasId: string }, AddGroupAliasError>> {
    return changeGroup(this.deps, command, async (group, ctx): Promise<Result<{ readonly aliasId: string }, Exclude<AddGroupAliasError, ProductAdministrationNotAllowedError | ProductGroupNotFoundError>>> => {
      const productId = canonicalUuid(command.productId);
      if (productId === undefined || !group.hasMember(productId)) return Err(new AliasProductNotInGroupError(group.id));
      const topic = await this.levelOneTopic(productId, command.topicId);
      if (topic === undefined) return Err(new AliasTopicNotAvailableError());
      const added = group.addAlias({ productId, topicId: topic.id, label: command.label ?? topic.name }, ctx);
      if (added.isErr()) return added;
      const saved = await this.deps.groups.save(group);
      return saved.isErr() ? saved : Ok({ aliasId: added.unwrap() });
    });
  }

  /** The active level-1 topic `topicId` of the product's tree; `undefined` for anything else (another product's, archived, deeper, unknown, not an id). */
  private async levelOneTopic(productId: string, topicId: string): Promise<TopicSnapshot | undefined> {
    const id = canonicalUuid(topicId);
    if (id === undefined) return undefined;
    const found = await this.trees.findByProduct(productId);
    if (found.isNone()) return undefined;
    const tree = found.unwrap();
    return tree.isActive(id) && tree.depthOf(id) === 1 ? tree.topic(id) : undefined;
  }
}

export interface RenameGroupAliasCommand extends GroupCommand {
  readonly aliasId: string;
  readonly label: string;
}

/** The TENANT_ADMIN changes the label of an alias; tickets keep the label they stored (ADR-0116, Consecuencias). The same label writes nothing. */
export class RenameGroupAlias {
  private readonly deps: GroupChangeDeps;

  constructor(groups: ProductGroupRepository, policy: ProductGroupAdministrationPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) {
    this.deps = { groups, policy, unitOfWork, contexts };
  }

  async execute(
    command: RenameGroupAliasCommand,
  ): Promise<Result<void, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | AliasNotFoundError | InvalidProductGroupDataError | AliasLabelTakenError | ProductGroupSaveError>> {
    return changeGroup(this.deps, command, async (group, ctx): Promise<Result<void, AliasNotFoundError | InvalidProductGroupDataError | AliasLabelTakenError | ProductGroupSaveError>> => {
      const aliasId = canonicalUuid(command.aliasId);
      if (aliasId === undefined) return Err(new AliasNotFoundError('unknown')); // not an id: never repeated
      const renamed = group.renameAlias(aliasId, command.label, ctx);
      if (renamed.isErr()) return renamed;
      return saveIfChanged(this.deps.groups, group);
    });
  }
}

export interface ReorderGroupAliasesCommand extends GroupCommand {
  /** The whole new order: every alias of the group exactly once. */
  readonly aliasIds: readonly string[];
}

/** ADR-0116 §6: the TENANT_ADMIN orders the aliases; the widget shows them in that order. The same order writes nothing. */
export class ReorderGroupAliases {
  private readonly deps: GroupChangeDeps;

  constructor(groups: ProductGroupRepository, policy: ProductGroupAdministrationPolicy, unitOfWork: UnitOfWork, contexts: DomainContextFactory) {
    this.deps = { groups, policy, unitOfWork, contexts };
  }

  async execute(command: ReorderGroupAliasesCommand): Promise<Result<void, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | InvalidProductGroupDataError | ProductGroupSaveError>> {
    return changeGroup(this.deps, command, async (group, ctx): Promise<Result<void, InvalidProductGroupDataError | ProductGroupSaveError>> => {
      const reordered = group.reorderAliases(command.aliasIds, ctx);
      if (reordered.isErr()) return reordered;
      return saveIfChanged(this.deps.groups, group);
    });
  }
}

export interface RemoveGroupAliasCommand extends GroupCommand {
  readonly aliasId: string;
}

/**
 * The TENANT_ADMIN removes an alias; the automation rules that name it lose that condition and are paused in the same unit of work (ADR-0116 §14). Answers its
 * id; tickets that entered with it keep it.
 */
export class RemoveGroupAlias {
  private readonly deps: GroupChangeDeps;

  constructor(
    groups: ProductGroupRepository,
    policy: ProductGroupAdministrationPolicy,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
    private readonly rules: AliasAutomationRuleReferences,
  ) {
    this.deps = { groups, policy, unitOfWork, contexts };
  }

  async execute(command: RemoveGroupAliasCommand): Promise<Result<RemovedAliases, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | AliasNotFoundError | ProductGroupSaveError>> {
    return changeGroup(this.deps, command, async (group, ctx): Promise<Result<RemovedAliases, AliasNotFoundError | ProductGroupSaveError>> => {
      const aliasId = canonicalUuid(command.aliasId);
      if (aliasId === undefined) return Err(new AliasNotFoundError('unknown')); // not an id: never repeated
      const alias = group.aliases.find((candidate) => candidate.id === aliasId);
      const removed = group.removeAlias(aliasId, ctx);
      if (removed.isErr()) return removed;
      const saved = await this.deps.groups.save(group);
      return saved.isErr() ? saved : forgetRulesOfAliases(this.rules, alias === undefined ? [] : [alias], ctx); // removed, so it was found
    });
  }
}
