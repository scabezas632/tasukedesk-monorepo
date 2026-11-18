import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { WidgetLogoRef } from '../../shared/kernel/widget-appearance.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomerIdentity } from '../domain/customer-identity.js';
import type { CustomerIssuerTakenError, InvalidCustomerIdentityError, ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { ProductGroupNotFoundError } from '../domain/product-group.errors.js';
import type { InvalidProductGroupDataError } from '../domain/product-group.errors.js';
import { ProductGroup } from '../domain/product-group.js';
import type { ProductGroupAlias } from '../domain/product-group.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { forgetRulesOfAliases } from './group-alias-cascade.js';
import type { AliasAutomationRuleReferences } from './ports/alias-automation-rule-references.js';
import type { WidgetLogoStore } from './ports/widget-logos.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

/** Every product group use case answers to the TENANT_ADMIN only (ADR-0116 §1): the same policy that creates and deletes products (ADR-0115). */
export type ProductGroupAdministrationPolicy = ProductCreationPolicy;

/** What every save of a group may answer: the version guard and the issuer unique among products and groups (ADR-0116 §1). */
export type ProductGroupSaveError = ConcurrencyError | CustomerIssuerTakenError;

/** What a change that removes aliases answers, so the caller pauses the automation rules that name them (ADR-0116 §14). */
export interface RemovedAliases {
  readonly removedAliasIds: readonly string[];
}

/**
 * The group a request names. The id arrives as text: any letter case finds it, and a value that is not an id is no group (never asked of a store of BSON UUIDs,
 * never repeated in the error).
 */
export async function loadGroup(groups: ProductGroupRepository, groupId: string): Promise<Result<ProductGroup, ProductGroupNotFoundError>> {
  const id = canonicalUuid(groupId);
  if (id === undefined) return Err(new ProductGroupNotFoundError('unknown'));
  const found = await groups.findById(id);
  return found.isSome() ? Ok(found.unwrap()) : Err(new ProductGroupNotFoundError(id));
}

/** Saves a group that changed; one whose behavior recorded nothing writes nothing. */
export async function saveIfChanged(groups: ProductGroupRepository, group: ProductGroup): Promise<Result<void, ProductGroupSaveError>> {
  return group.peekEvents().length === 0 ? Ok(undefined) : groups.save(group);
}

export interface ProductGroupAliasView extends ProductGroupAlias {
  /** ADR-0116 §10: offered by the widget only while its product is active and its topic is an active level-1 topic. Kept either way; the panel marks it. */
  readonly available: boolean;
}

/** The aliases of a group in order, each with its availability, read from the products and topic trees of the organization. */
export async function aliasViewsOf(group: ProductGroup, products: ProductRepository, trees: TopicTreeRepository): Promise<ProductGroupAliasView[]> {
  const aliases = group.aliases;
  const productIds = [...new Set(aliases.map((alias) => alias.productId))];
  const states = await Promise.all(
    productIds.map(async (productId) => {
      const [product, tree] = await Promise.all([products.findById(productId), trees.findByProduct(productId)]);
      return [productId, { active: product.isSome() && product.unwrap().active, tree: tree.isSome() ? tree.unwrap() : undefined }] as const;
    }),
  );
  const byProduct = new Map(states);
  return aliases.map((alias) => {
    const state = byProduct.get(alias.productId);
    const tree = state?.tree;
    const available = state?.active === true && tree !== undefined && tree.isActive(alias.topicId) && tree.depthOf(alias.topicId) === 1;
    return { ...alias, available };
  });
}

export interface ProductGroupSummary {
  readonly id: string;
  /** Free text of the administrator: never in events or logs. */
  readonly name: string;
  readonly memberIds: readonly string[];
  readonly aliasCount: number;
  readonly customerIdentityConfigured: boolean;
}

export interface ProductGroupView {
  readonly id: string;
  readonly name: string;
  readonly memberIds: readonly string[];
  readonly customerIdentity: CustomerIdentity | null;
  readonly aliases: readonly ProductGroupAliasView[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateProductGroupCommand {
  readonly actor: ActorRef;
  readonly name: string;
  readonly correlationId?: string;
}

/** ADR-0116 §1: the TENANT_ADMIN creates a group with its name only; members, identity, appearance and aliases come after. Answers its id. */
export class CreateProductGroup {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateProductGroupCommand): Promise<Result<{ readonly groupId: string }, ProductAdministrationNotAllowedError | InvalidProductGroupDataError | ProductGroupSaveError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const created = ProductGroup.create({ name: command.name }, ctx);
    if (created.isErr()) return created;
    const group = created.unwrap();
    return this.unitOfWork.run(async () => {
      const saved = await this.groups.save(group);
      return saved.isErr() ? saved : Ok({ groupId: group.id });
    });
  }
}

export interface RenameProductGroupCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly groupId: string;
  readonly name: string;
  readonly correlationId?: string;
}

/** The TENANT_ADMIN renames a group (the panel's name; customers never see it). Policy first, so a 403 says nothing about whether it exists; the same name writes nothing. */
export class RenameProductGroup {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameProductGroupCommand): Promise<Result<void, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | InvalidProductGroupDataError | ProductGroupSaveError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ProductGroupNotFoundError | InvalidProductGroupDataError | ProductGroupSaveError>> => {
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const renamed = group.rename(command.name, ctx);
      if (renamed.isErr()) return renamed;
      return saveIfChanged(this.groups, group);
    });
  }
}

export interface DeleteProductGroupCommand {
  readonly actor: ActorRef;
  readonly groupId: string;
  readonly correlationId?: string;
}

/** Where `DeleteProductGroup` removes the bytes of the group's own widget logos, and logs a removal that failed. */
export interface ProductGroupLogoCleanup {
  readonly store: WidgetLogoStore;
  readonly logger: AppLogger;
}

/**
 * The TENANT_ADMIN deletes a group, its aliases and its directory entry (its issuer is free again). Tickets that entered through it keep their `groupId`, `aliasId`
 * and stored label (ADR-0116 §8). The rules that name its aliases are paused in the same unit of work
 * (§14); answers the aliases' ids. The bytes of its own widget logos go once the deletion committed, as a product's (ADR-0107 §21): a failed removal is logged and
 * never fails the delete, since no reference names them any more.
 */
export class DeleteProductGroup {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly rules: AliasAutomationRuleReferences,
    private readonly logos: ProductGroupLogoCleanup,
  ) {}

  async execute(command: DeleteProductGroupCommand): Promise<Result<RemovedAliases, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | ProductGroupSaveError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    let deleted: { readonly groupId: string; readonly logos: readonly WidgetLogoRef[] } | undefined;
    const outcome = await this.unitOfWork.run(async (): Promise<Result<RemovedAliases, ProductGroupNotFoundError | ProductGroupSaveError>> => {
      deleted = undefined; // the work may be re-run after a transient error: only the last attempt's group counts
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const removed = [...group.aliases];
      deleted = { groupId: group.id, logos: logosOf(group) };
      group.delete(ctx);
      const saved = await this.groups.save(group);
      return saved.isErr() ? saved : forgetRulesOfAliases(this.rules, removed, ctx);
    });
    if (outcome.isOk() && deleted !== undefined) await this.deleteLogos(command.actor, deleted.groupId, deleted.logos);
    return outcome;
  }

  private async deleteLogos(actor: ActorRef, groupId: string, logos: readonly WidgetLogoRef[]): Promise<void> {
    for (const ref of logos) {
      await this.logos.store.delete(actor.tenantId, ref).catch(() => this.logos.logger.warn('product_group_widget_logo_delete_failed', { groupId }));
    }
  }
}

/** The logo references of the group's own widget appearance, each once (the dark palette may name the light one's). */
function logosOf(group: ProductGroup): WidgetLogoRef[] {
  const logo = group.widgetAppearance.logo ?? {};
  return [...new Set([logo.light, logo.dark].filter((ref): ref is WidgetLogoRef => ref !== undefined))];
}

/** «Productos › Grupos»: every group of the organization, oldest first, for its TENANT_ADMIN. */
export class ListProductGroups {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ProductGroupSummary[], ProductAdministrationNotAllowedError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const groups = await this.groups.findAll();
    return Ok(
      groups.map((group) => ({ id: group.id, name: group.name, memberIds: group.members, aliasCount: group.aliases.length, customerIdentityConfigured: group.customerIdentity !== null })),
    );
  }
}

/** One group for its TENANT_ADMIN: members, customer identity and aliases in order, each marked available or not (ADR-0116 §10). */
export class GetProductGroup {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly groupId: string }): Promise<Result<ProductGroupView, ProductAdministrationNotAllowedError | ProductGroupNotFoundError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const loaded = await loadGroup(this.groups, query.groupId);
    if (loaded.isErr()) return loaded;
    const group = loaded.unwrap();
    return Ok({
      id: group.id,
      name: group.name,
      memberIds: group.members,
      customerIdentity: group.customerIdentity,
      aliases: await aliasViewsOf(group, this.products, this.trees),
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    });
  }
}

export interface ConfigureProductGroupCustomerIdentityCommand {
  readonly actor: ActorRef;
  readonly groupId: string;
  readonly issuer: string;
  /** Exclusive with `publicKeys`; https only, narrowed against SSRF (`parseJwksUri`), as for a product (ADR-0023). */
  readonly jwksUri?: string | undefined;
  readonly publicKeys?: readonly unknown[] | undefined;
  /** Left out: every allowed asymmetric algorithm. */
  readonly algorithms?: readonly string[] | undefined;
  /** ADR-0044: the origins whose pages may use the widget of this group. Left out: none. */
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly correlationId?: string;
}

/**
 * ADR-0116 §1: the TENANT_ADMIN says how the group proves who its customers are, with the rules of a product's identity (ADR-0023). The issuer is unique among every
 * product and group of the installation: the repository's global directory decides (`CUSTOMER_ISSUER_TAKEN`). Audited by its event, which names no issuer and no URL;
 * the same configuration saves nothing.
 */
export class ConfigureProductGroupCustomerIdentity {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly policy: ProductGroupAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(
    command: ConfigureProductGroupCustomerIdentityCommand,
  ): Promise<Result<void, ProductAdministrationNotAllowedError | ProductGroupNotFoundError | InvalidCustomerIdentityError | ProductGroupSaveError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ProductGroupNotFoundError | InvalidCustomerIdentityError | ProductGroupSaveError>> => {
      const loaded = await loadGroup(this.groups, command.groupId);
      if (loaded.isErr()) return loaded;
      const group = loaded.unwrap();
      const { issuer, jwksUri, publicKeys, algorithms, allowedOrigins } = command;
      const configured = group.configureCustomerIdentity({ issuer, jwksUri, publicKeys, algorithms, allowedOrigins }, ctx);
      if (configured.isErr()) return configured;
      return saveIfChanged(this.groups, group);
    });
  }
}
