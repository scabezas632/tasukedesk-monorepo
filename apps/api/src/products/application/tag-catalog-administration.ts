import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { TagNotFoundError } from '../domain/tag.errors.js';
import type { InvalidTagDataError, TagArchivedError, TagCatalogFullError, TagNameTakenError } from '../domain/tag.errors.js';
import { TagCatalog } from '../domain/tag-catalog.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

// ADR-0091 §1: only the PRODUCT_ADMIN of the product administers its tag catalog. The catalog is one aggregate, so every write loads, decides and saves it in a
// unit of work of its own, retried on a version conflict exactly like the topic tree (same reason: a rule that spans every tag of the product).

export interface AddTagCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly name: string;
  /** A color of the palette; absent or `null` for none. */
  readonly color?: string | null;
  readonly correlationId?: string;
}

export type AddTagError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidTagDataError | TagNameTakenError | TagCatalogFullError | ConcurrencyError;

/** Adds a tag to the catalog of the product; the first tag of a product opens its catalog. */
export class AddTag {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: TagCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddTagCommand): Promise<Result<{ tagId: string }, AddTagError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<{ tagId: string }, AddTagError>> => {
      if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId));
      const found = await this.catalogs.findByProduct(productId);
      const opened = found.isSome() ? Ok(found.unwrap()) : TagCatalog.open(productId);
      if (opened.isErr()) return opened;
      const catalog = opened.unwrap();
      const added = catalog.addTag({ name: command.name, color: command.color ?? null }, ctx);
      if (added.isErr()) return added;
      const saved = await this.catalogs.save(catalog);
      if (saved.isErr()) return saved;
      return Ok({ tagId: added.unwrap() });
    }));
  }
}

interface TagCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly tagId: string;
  readonly correlationId?: string;
}

export interface RenameTagCommand extends TagCommand {
  readonly name: string;
}

export interface RecolorTagCommand extends TagCommand {
  /** A color of the palette, or `null` for none. */
  readonly color: string | null;
}

export type ArchiveTagCommand = TagCommand;
export type RestoreTagCommand = TagCommand;

type TagChangeError = ProductAdministrationNotAllowedError | TagNotFoundError | ConcurrencyError;
export type RenameTagError = TagChangeError | InvalidTagDataError | TagArchivedError | TagNameTakenError;
export type RecolorTagError = TagChangeError | InvalidTagDataError | TagArchivedError;
export type ArchiveTagError = TagChangeError;
export type RestoreTagError = TagChangeError;

/** The shared shape of a change to one tag: the catalog is found by the tag (its product is the tag's), then the policy decides, then the aggregate. */
abstract class ChangeTag<C extends TagCommand, E> {
  constructor(
    private readonly catalogs: TagCatalogRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  protected abstract change(catalog: TagCatalog, tagId: string, command: C, ctx: DomainContext): Result<void, E>;

  async execute(command: C): Promise<Result<void, E | TagChangeError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<void, E | TagChangeError>> => {
      const tagId = canonicalUuid(command.tagId);
      if (tagId === undefined) return Err(new TagNotFoundError());
      const found = await this.catalogs.findByTag(tagId);
      if (found.isNone()) return Err(new TagNotFoundError());
      const catalog = found.unwrap();
      const allowed = this.policy.check(command.actor, catalog.productId);
      if (allowed.isErr()) return allowed;
      const changed = this.change(catalog, tagId, command, ctx);
      if (changed.isErr()) return changed;
      return this.catalogs.save(catalog);
    }));
  }
}

/** Tickets and companies keep the same tag id, so the new name shows everywhere. */
export class RenameTag extends ChangeTag<RenameTagCommand, RenameTagError> {
  protected change(catalog: TagCatalog, tagId: string, command: RenameTagCommand, ctx: DomainContext): Result<void, RenameTagError> {
    return catalog.renameTag(tagId, command.name, ctx);
  }
}

export class RecolorTag extends ChangeTag<RecolorTagCommand, RecolorTagError> {
  protected change(catalog: TagCatalog, tagId: string, command: RecolorTagCommand, ctx: DomainContext): Result<void, RecolorTagError> {
    return catalog.recolorTag(tagId, command.color, ctx);
  }
}

/** An archived tag stays on tickets, companies and filters; it is no longer offered to apply. */
export class ArchiveTag extends ChangeTag<ArchiveTagCommand, ArchiveTagError> {
  protected change(catalog: TagCatalog, tagId: string, _command: ArchiveTagCommand, ctx: DomainContext): Result<void, ArchiveTagError> {
    return catalog.archiveTag(tagId, ctx);
  }
}

export class RestoreTag extends ChangeTag<RestoreTagCommand, RestoreTagError> {
  protected change(catalog: TagCatalog, tagId: string, _command: RestoreTagCommand, ctx: DomainContext): Result<void, RestoreTagError> {
    return catalog.restoreTag(tagId, ctx);
  }
}
