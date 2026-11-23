import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldCatalog } from '../domain/custom-field-catalog.js';
import type { AddCustomFieldInput, EditableCustomFieldInput } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldNotFoundError } from '../domain/custom-field.errors.js';
import type {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldSharedWithOrganizationError,
  InvalidCustomFieldDataError,
} from '../domain/custom-field.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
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

interface CatalogCommand {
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

type Common = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidCustomFieldDataError | ConcurrencyError;
export type AddCustomFieldError = Common | CustomFieldKeyTakenError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError;
export type ChangeCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldArchivedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError | CustomFieldSharedWithOrganizationError;
export type ReorderCustomFieldsError = Common;
export type ArchiveCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldControlsOthersError;
export type RestoreCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldLimitReachedError | CustomFieldConditionInvalidError | CustomFieldControlsOthersError | CustomFieldSharedWithOrganizationError;

/**
 * The writes on the custom field catalog of a product (ADR-0118 §2): its PRODUCT_ADMIN only (ADR-0017), the policy first, then one unit of work per attempt that loads
 * the catalog again and decides on what it reads; a conflict with another admin is retried like the topic tree's (`retryOnTreeConflict`), and answered 409 after that.
 */
abstract class CustomFieldCatalogWrite {
  constructor(
    protected readonly products: ProductRepository,
    protected readonly catalogs: CustomFieldCatalogRepository,
    protected readonly policy: ProductConfigurationPolicy,
    protected readonly unitOfWork: UnitOfWork,
    protected readonly contexts: DomainContextFactory,
  ) {}

  protected write<T, E>(command: CatalogCommand, decide: (catalog: CustomFieldCatalog, ctx: ReturnType<DomainContextFactory['create']>) => Promise<Result<T, E>> | Result<T, E>): Promise<Result<T, E | Common>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return Promise.resolve(allowed);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<T, E | Common>> => {
        const loaded = await loadCustomFieldCatalog(this.products, this.catalogs, productId);
        if (loaded.isErr()) return loaded;
        const catalog = loaded.unwrap();
        const decided = await decide(catalog, ctx);
        if (decided.isErr()) return decided;
        const saved = await this.catalogs.save(catalog);
        if (saved.isErr()) return saved;
        return Ok(decided.unwrap());
      }),
    );
  }
}

/** ADR-0118 §2, §7, §8: a PRODUCT_ADMIN adds a MANUAL, SUGGESTED or CONTEXT field. The first field of a product stores its catalog. */
export class AddCustomField extends CustomFieldCatalogWrite {
  execute(command: AddCustomFieldCommand): Promise<Result<{ fieldId: string }, AddCustomFieldError>> {
    return this.write(command, (catalog, ctx) => catalog.addField(command.field, ctx).map((fieldId) => ({ fieldId })));
  }
}

/** ADR-0118 §2: replaces the editable part of an active field; key, type, fill, source and trust never change. What the field already has writes nothing. */
export class ChangeCustomField extends CustomFieldCatalogWrite {
  execute(command: ChangeCustomFieldCommand): Promise<Result<void, ChangeCustomFieldError>> {
    return this.write(command, (catalog, ctx): Result<void, ChangeCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.changeField(fieldId.unwrap(), command.field, ctx);
    });
  }
}

/** ADR-0118 §9: the order of the form, every active field once. */
export class ReorderCustomFields extends CustomFieldCatalogWrite {
  execute(command: ReorderCustomFieldsCommand): Promise<Result<void, ReorderCustomFieldsError>> {
    return this.write(command, (catalog, ctx) => catalog.reorderFields(command.fieldIds, ctx));
  }
}

/** ADR-0118 §2: a field is archived, never deleted (tickets keep its values). Refused while it controls an active field (§5). */
export class RestoreCustomField extends CustomFieldCatalogWrite {
  execute(command: CustomFieldCommand): Promise<Result<void, RestoreCustomFieldError>> {
    return this.write(command, (catalog, ctx): Result<void, RestoreCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.restoreField(fieldId.unwrap(), ctx);
    });
  }
}

/**
 * ADR-0118 §2, §4: archives a field and drops its rules from the topic tree of the product, in the SAME unit of work: a rule for an archived field never outlives it. A
 * conflict on either aggregate rolls both back and is retried.
 */
export class ArchiveCustomField extends CustomFieldCatalogWrite {
  constructor(
    products: ProductRepository,
    catalogs: CustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
    policy: ProductConfigurationPolicy,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
  ) {
    super(products, catalogs, policy, unitOfWork, contexts);
  }

  execute(command: CustomFieldCommand): Promise<Result<void, ArchiveCustomFieldError>> {
    return this.write(command, async (catalog, ctx): Promise<Result<void, ArchiveCustomFieldError>> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      const archived = catalog.archiveField(fieldId.unwrap(), ctx);
      if (archived.isErr()) return archived;
      const tree = await this.trees.findByProduct(catalog.productId);
      if (tree.isNone()) return Ok(undefined);
      const topics = tree.unwrap();
      topics.dropFieldRules(fieldId.unwrap(), ctx);
      if (topics.peekEvents().length === 0) return Ok(undefined); // no topic had a rule for it: nothing to write
      return this.trees.save(topics);
    });
  }
}
