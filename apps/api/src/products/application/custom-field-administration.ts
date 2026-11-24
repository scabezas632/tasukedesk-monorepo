import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldCatalog } from '../domain/custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition, AddCustomFieldInput, EditableCustomFieldInput } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldNotFoundError } from '../domain/custom-field.errors.js';
import type {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldSharedWithOrganizationError,
  CustomFieldUnifyingError,
  InvalidCustomFieldDataError,
} from '../domain/custom-field.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { saveCustomFieldCatalog } from './organization-custom-field-administration.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

/**
 * The catalog of a product, opened empty when it has none yet (ADR-0118 §14: staging has products and no catalog; the first field added stores it). `Err` when the id is
 * not a product's: the store converts ids to BSON UUIDs and would throw on one that is not an id, and the error does not repeat it.
 */
export async function loadCustomFieldCatalog(
  products: ProductRepository,
  catalogs: CustomFieldCatalogRepository,
  productId: string,
): Promise<Result<CustomFieldCatalog, ProductNotFoundError | InvalidCustomFieldDataError>> {
  if (!isCanonicalUuid(productId) || (await products.findById(productId)).isNone()) return Err(new ProductNotFoundError(isCanonicalUuid(productId) ? productId : 'unknown'));
  const found = await catalogs.findByProduct(productId);
  return found.isSome() ? Ok(found.unwrap()) : CustomFieldCatalog.open(productId);
}

/** The id of a field as the caller typed it, canonical; `Err(NotFound)` for a value that is not an id (it would never be a field, and is not repeated). */
export const fieldIdOf = (text: string): Result<string, CustomFieldNotFoundError> => {
  const id = canonicalUuid(text);
  return id === undefined ? Err(new CustomFieldNotFoundError()) : Ok(id);
};

export interface CatalogCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly correlationId?: string;
}

export interface AddCustomFieldCommand extends CatalogCommand {
  readonly field: AddCustomFieldInput;
}
export interface ChangeCustomFieldCommand extends CatalogCommand {
  readonly fieldId: string;
  readonly field: EditableCustomFieldInput;
}
export interface ReorderCustomFieldsCommand extends CatalogCommand {
  readonly fieldIds: readonly string[];
}
export interface CustomFieldCommand extends CatalogCommand {
  readonly fieldId: string;
}

export type Common = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidCustomFieldDataError | ConcurrencyError;
export type AddCustomFieldError = Common | CustomFieldKeyTakenError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError;
export type ChangeCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldArchivedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError | CustomFieldSharedWithOrganizationError | CustomFieldUnifyingError;
export type ReorderCustomFieldsError = Common;
export type ArchiveCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldControlsOthersError | CustomFieldUnifyingError;
export type RestoreCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError | CustomFieldSharedWithOrganizationError;

/**
 * The writes on the custom field catalog of a product (ADR-0118 §2): its PRODUCT_ADMIN only (ADR-0017), the policy first, then one unit of work per attempt that loads
 * the catalog again and decides on what it reads; a conflict with another admin is retried like the topic tree's (`retryOnTreeConflict`), and answered 409 after that.
 * Every write decides with the organization's definitions (ADR-0120 §2-§3: adopted fields), and a field the write archives, settled ones included (§7), loses its
 * topic rules in the same unit of work (ADR-0118 §4).
 */
export abstract class CustomFieldCatalogWrite {
  constructor(
    protected readonly products: ProductRepository,
    protected readonly catalogs: CustomFieldCatalogRepository,
    protected readonly organizations: OrganizationCustomFieldCatalogRepository,
    protected readonly trees: TopicTreeRepository,
    protected readonly policy: ProductConfigurationPolicy,
    protected readonly unitOfWork: UnitOfWork,
    protected readonly contexts: DomainContextFactory,
  ) {}

  protected write<T, E>(
    command: CatalogCommand,
    decide: CustomFieldCatalogDecision<T, E>,
  ): Promise<Result<T, E | Common>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return Promise.resolve(allowed);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const { products, catalogs, organizations, trees, unitOfWork } = this;
    return writeCustomFieldCatalog({ products, catalogs, organizations, trees, unitOfWork }, productId, ctx, decide);
  }
}

/** What a write of a product's custom field catalog reads and writes. */
export interface CustomFieldCatalogStores {
  readonly products: ProductRepository;
  readonly catalogs: CustomFieldCatalogRepository;
  readonly organizations: OrganizationCustomFieldCatalogRepository;
  readonly trees: TopicTreeRepository;
  readonly unitOfWork: UnitOfWork;
}

/** A catalog write decides on the catalog it loaded, with the organization's definitions (ADR-0120 §2-§3). */
export type CustomFieldCatalogDecision<T, E> = (
  catalog: CustomFieldCatalog,
  ctx: DomainContext,
  organization: readonly AdoptableCustomFieldDefinition[],
) => Promise<Result<T, E>> | Result<T, E>;

/** How a write stores what it decided. */
export interface CustomFieldCatalogWriteOptions {
  /** A decision that recorded no event changed nothing: the catalog is not stored (its version stays). */
  readonly skipUnchanged?: boolean;
}

/**
 * The shared write path of a product's catalog, once the caller authorized it: one unit of work per attempt that loads the catalog and the organization's definitions
 * again, decides, and stores it with `saveCustomFieldCatalog` (topic rules of whatever it archived dropped); a conflict is retried like the topic tree's.
 */
export function writeCustomFieldCatalog<T, E>(
  stores: CustomFieldCatalogStores,
  productId: string,
  ctx: DomainContext,
  decide: CustomFieldCatalogDecision<T, E>,
  options: CustomFieldCatalogWriteOptions = {},
): Promise<Result<T, E | ProductNotFoundError | InvalidCustomFieldDataError | ConcurrencyError>> {
  return retryOnTreeConflict(() =>
    stores.unitOfWork.run(async (): Promise<Result<T, E | ProductNotFoundError | InvalidCustomFieldDataError | ConcurrencyError>> => {
      const loaded = await loadCustomFieldCatalog(stores.products, stores.catalogs, productId);
      if (loaded.isErr()) return loaded;
      const catalog = loaded.unwrap();
      const decided = await decide(catalog, ctx, await stores.organizations.currentDefinitions());
      if (decided.isErr()) return decided;
      if (options.skipUnchanged === true && catalog.peekEvents().length === 0) return Ok(decided.unwrap());
      const saved = await saveCustomFieldCatalog(stores.catalogs, stores.trees, catalog, ctx);
      return saved.isErr() ? saved : Ok(decided.unwrap());
    }),
  );
}

/** ADR-0118 §2, §7, §8: a PRODUCT_ADMIN adds a MANUAL, SUGGESTED or CONTEXT field. The first field of a product stores its catalog. */
export class AddCustomField extends CustomFieldCatalogWrite {
  execute(command: AddCustomFieldCommand): Promise<Result<{ fieldId: string }, AddCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization) => catalog.addField(command.field, ctx, organization).map((fieldId) => ({ fieldId })));
  }
}

/** ADR-0118 §2: replaces the editable part of an active field; key, type, fill, source and trust never change. What the field already has writes nothing. */
export class ChangeCustomField extends CustomFieldCatalogWrite {
  execute(command: ChangeCustomFieldCommand): Promise<Result<void, ChangeCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization): Result<void, ChangeCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.changeField(fieldId.unwrap(), command.field, ctx, organization);
    });
  }
}

/** ADR-0118 §9: the order of the form, every active field once. */
export class ReorderCustomFields extends CustomFieldCatalogWrite {
  execute(command: ReorderCustomFieldsCommand): Promise<Result<void, ReorderCustomFieldsError>> {
    return this.write(command, (catalog, ctx, organization) => catalog.reorderFields(command.fieldIds, ctx, organization));
  }
}

/** ADR-0118 §2: a field is archived, never deleted (tickets keep its values). Refused while it controls an active field (§5). */
export class RestoreCustomField extends CustomFieldCatalogWrite {
  execute(command: CustomFieldCommand): Promise<Result<void, RestoreCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization): Result<void, RestoreCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.restoreField(fieldId.unwrap(), ctx, organization);
    });
  }
}

/** ADR-0118 §2, §4: archives a field; the write drops its rules from the topic tree of the product in the SAME unit of work: a rule for an archived field never outlives it. */
export class ArchiveCustomField extends CustomFieldCatalogWrite {
  execute(command: CustomFieldCommand): Promise<Result<void, ArchiveCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization): Result<void, ArchiveCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.archiveField(fieldId.unwrap(), ctx, organization);
    });
  }
}
