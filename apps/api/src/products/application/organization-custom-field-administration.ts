import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CUSTOM_FIELD_ARCHIVED, CustomFieldScope } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalog, SharedCustomFieldInput } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldUnifyingError } from '../domain/custom-field.errors.js';
import type { CustomFieldControlsOthersError, CustomFieldNotFoundError, InvalidCustomFieldDataError } from '../domain/custom-field.errors.js';
import type { CustomFieldUnificationRepository } from '../domain/custom-field-unification.repository.js';
import { MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, OrganizationCustomFieldCatalog, productsBlockedByOrganizationChange } from '../domain/organization-custom-field-catalog.js';
import type { AddOrganizationCustomFieldInput, OrganizationCustomFieldDefinitionSnapshot } from '../domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldInUseError, OrganizationCustomFieldNotFoundError } from '../domain/organization-custom-field.errors.js';
import type { OrganizationCustomFieldArchivedError, OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldLimitReachedError } from '../domain/organization-custom-field.errors.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { ProductReader } from './ports/product.reader.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

/**
 * Pure (ADR-0120 §6, ADR-0017): the organization's catalog is configuration of the organization, so KEEPING it (`check`) needs the tenant admin mark, like products and
 * companies; no product role stands for it, and it needs no ticket. READING it (`checkRead`) is also open to the PRODUCT_ADMIN of some product, who adopts its fields
 * into their product (§2). Marks and roles come from Tasuke, never from a token (golden rule 9).
 */
export class OrganizationCustomFieldPolicy {
  check(actor: ActorRef): Result<void, ProductAdministrationNotAllowedError> {
    return isTenantAdmin(actor) ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('TENANT_ADMIN'));
  }

  checkRead(actor: ActorRef): Result<void, ProductAdministrationNotAllowedError> {
    const allowed = actor.type === 'AGENT' && (isTenantAdmin(actor) || actor.memberships.some((m) => hasAtLeast(m.role, 'PRODUCT_ADMIN')));
    return allowed ? Ok(undefined) : Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  }
}

/** The catalog of the actor's organization, opened empty when it has none yet (the first field added stores it). */
export async function loadOrganizationCustomFieldCatalog(
  catalogs: OrganizationCustomFieldCatalogRepository,
  actor: ActorRef,
): Promise<Result<OrganizationCustomFieldCatalog, InvalidCustomFieldDataError>> {
  const found = await catalogs.findByTenant(actor.tenantId);
  return found.isSome() ? Ok(found.unwrap()) : OrganizationCustomFieldCatalog.open(actor.tenantId);
}

/** The id of an organization field as the caller typed it, canonical; `Err(NotFound)` for a value that is not an id (it is not repeated). */
const organizationFieldIdOf = (text: string): Result<string, OrganizationCustomFieldNotFoundError> => {
  const id = canonicalUuid(text);
  return id === undefined ? Err(new OrganizationCustomFieldNotFoundError()) : Ok(id);
};

/** ADR-0118 §4, ADR-0120 §7: a field a product no longer uses keeps no rule on its topics; dropped in the unit of work that archives it. */
export async function dropTopicRulesOf(trees: TopicTreeRepository, productId: string, fieldId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
  const tree = await trees.findByProduct(productId);
  if (tree.isNone()) return Ok(undefined);
  const topics = tree.unwrap();
  topics.dropFieldRules(fieldId, ctx);
  return topics.peekEvents().length === 0 ? Ok(undefined) : trees.save(topics);
}

/**
 * Saves a product's catalog and, in the same unit of work, drops the topic rules of every field the write archived, the ones settled because the organization
 * archived them included (ADR-0118 §4, ADR-0120 §7). The one way a write of a product catalog is stored.
 */
export async function saveCustomFieldCatalog(catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, catalog: CustomFieldCatalog, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
  const archived = catalog.peekEvents().flatMap((e) => (e.type === CUSTOM_FIELD_ARCHIVED ? [String(e.payload['fieldId'])] : []));
  const saved = await catalogs.save(catalog);
  if (saved.isErr()) return saved;
  for (const fieldId of archived) {
    const dropped = await dropTopicRulesOf(trees, catalog.productId, fieldId, ctx);
    if (dropped.isErr()) return dropped;
  }
  return Ok(undefined);
}

/** A product that uses an organization field: its id and name, nothing else of it (ADR-0120 §12). */
export interface OrganizationCustomFieldAdopter {
  readonly productId: string;
  readonly name: string;
}

export type OrganizationCustomFieldView = OrganizationCustomFieldDefinitionSnapshot & {
  /**
   * The products where the field is adopted and active, by name; empty for a field the organization archived. Only for the tenant admin: a PRODUCT_ADMIN reads the
   * catalog to adopt from it, and which other products use a field is configuration of the organization, not of theirs (ADR-0017 least privilege).
   */
  readonly adoptedBy?: readonly OrganizationCustomFieldAdopter[];
};

export interface OrganizationCustomFieldCatalogView {
  readonly maxActiveFields: number;
  /** In the order they were added, archived ones included. Label, help and options are free text: never logged. */
  readonly fields: readonly OrganizationCustomFieldView[];
}

/**
 * ADR-0120 §1, §6, §12: the organization's fields as the tenant admin keeps them and a PRODUCT_ADMIN picks one to adopt. No version. For the tenant admin, each field
 * names the products using it, composed from one read of the product catalogs with an adopted entry and one read of their names (never a read per field or product).
 */
export class GetOrganizationCustomFieldCatalog {
  constructor(
    private readonly catalogs: OrganizationCustomFieldCatalogRepository,
    private readonly productCatalogs: CustomFieldCatalogRepository,
    private readonly products: ProductReader,
    private readonly policy: OrganizationCustomFieldPolicy,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<OrganizationCustomFieldCatalogView, ProductAdministrationNotAllowedError>> {
    const allowed = this.policy.checkRead(query.actor);
    if (allowed.isErr()) return allowed;
    const found = await this.catalogs.findByTenant(query.actor.tenantId);
    const fields = found.isSome() ? found.unwrap().fields() : [];
    if (!isTenantAdmin(query.actor)) return Ok({ maxActiveFields: MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, fields });
    const adopters = await this.adoptersByField();
    return Ok({
      maxActiveFields: MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS,
      fields: fields.map((field) => ({ ...field, adoptedBy: field.archived ? [] : (adopters.get(field.id) ?? []) })),
    });
  }

  /** The products, sorted by name, whose entry adopted from each organization field is active. */
  private async adoptersByField(): Promise<ReadonlyMap<string, OrganizationCustomFieldAdopter[]>> {
    const adopting = await this.productCatalogs.findWithAdoptedFields();
    if (adopting.length === 0) return new Map();
    const productIds = adopting.map((catalog) => catalog.productId);
    const names = new Map((await this.products.page({ productIds, limit: productIds.length })).map((row) => [row.id, row.name]));
    const byField = new Map<string, OrganizationCustomFieldAdopter[]>();
    for (const catalog of adopting) {
      const name = names.get(catalog.productId);
      if (name === undefined) continue;
      for (const entry of catalog.toSnapshot().fields) {
        if (entry.scope !== CustomFieldScope.ORGANIZATION || entry.archived) continue;
        byField.set(entry.id, [...(byField.get(entry.id) ?? []), { productId: catalog.productId, name }]);
      }
    }
    for (const list of byField.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return byField;
  }
}

interface OrganizationCatalogCommand {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}
export interface AddOrganizationCustomFieldCommand extends OrganizationCatalogCommand {
  readonly field: AddOrganizationCustomFieldInput;
}
export interface OrganizationCustomFieldCommand extends OrganizationCatalogCommand {
  /** The caller's text: it arrives in a path. */
  readonly fieldId: string;
}
export interface ChangeOrganizationCustomFieldCommand extends OrganizationCustomFieldCommand {
  readonly field: SharedCustomFieldInput;
}

type Common = ProductAdministrationNotAllowedError | InvalidCustomFieldDataError | ConcurrencyError;
export type AddOrganizationCustomFieldError = Common | OrganizationCustomFieldKeyTakenError | OrganizationCustomFieldLimitReachedError;
export type ChangeOrganizationCustomFieldError = Common | OrganizationCustomFieldNotFoundError | OrganizationCustomFieldArchivedError | OrganizationCustomFieldInUseError | CustomFieldUnifyingError;
export type ArchiveOrganizationCustomFieldError = Common | OrganizationCustomFieldNotFoundError | OrganizationCustomFieldInUseError | CustomFieldNotFoundError | CustomFieldControlsOthersError | CustomFieldUnifyingError;
export type RestoreOrganizationCustomFieldError = Common | OrganizationCustomFieldNotFoundError | OrganizationCustomFieldLimitReachedError;

/**
 * The writes on the organization's catalog (ADR-0120 §1, §6, §7): its tenant admin only, the policy first, then one unit of work per attempt that loads the catalog
 * again and decides on what it reads; a conflict (on it or on a product catalog the attempt writes) is retried and answered 409 after the last attempt.
 */
abstract class OrganizationCustomFieldWrite {
  constructor(
    protected readonly catalogs: OrganizationCustomFieldCatalogRepository,
    protected readonly productCatalogs: CustomFieldCatalogRepository,
    protected readonly trees: TopicTreeRepository,
    protected readonly policy: OrganizationCustomFieldPolicy,
    protected readonly unitOfWork: UnitOfWork,
    protected readonly contexts: DomainContextFactory,
    /** ADR-0120 §5: the unifications into the organization's fields, which keep a field read only while they run; without it nothing is refused for them. */
    protected readonly unifications?: CustomFieldUnificationRepository,
  ) {}

  /** ADR-0120 §5 «Unificar»: the field is read only while a unification into it runs, so its kind and options stay what the unification was checked against. */
  protected async refusedWhileUnifying(fieldId: string): Promise<Result<void, CustomFieldUnifyingError>> {
    const into = this.unifications === undefined ? [] : await this.unifications.listInto(fieldId);
    return into.some((u) => u.running) ? Err(new CustomFieldUnifyingError()) : Ok(undefined);
  }

  protected write<T, E>(
    command: OrganizationCatalogCommand,
    decide: (catalog: OrganizationCustomFieldCatalog, ctx: DomainContext) => Promise<Result<T, E>> | Result<T, E>,
  ): Promise<Result<T, E | Common>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return Promise.resolve(allowed);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<T, E | Common>> => {
        const loaded = await loadOrganizationCustomFieldCatalog(this.catalogs, command.actor);
        if (loaded.isErr()) return loaded;
        const catalog = loaded.unwrap();
        const decided = await decide(catalog, ctx);
        if (decided.isErr()) return decided;
        if (catalog.peekEvents().length > 0) {
          const saved = await this.catalogs.save(catalog);
          if (saved.isErr()) return saved;
        }
        return Ok(decided.unwrap());
      }),
    );
  }

  /** §7: refused while, in some product that adopted it, the field would leave an active field's condition without its controller or one of its values. */
  protected refusedByProducts(
    catalog: OrganizationCustomFieldCatalog,
    next: OrganizationCustomFieldDefinitionSnapshot,
    adopting: readonly CustomFieldCatalog[],
  ): Result<void, OrganizationCustomFieldInUseError> {
    const blocked = productsBlockedByOrganizationChange(next, adopting, catalog.fields());
    return blocked.length === 0 ? Ok(undefined) : Err(new OrganizationCustomFieldInUseError(blocked));
  }
}

/** ADR-0120 §1: the tenant admin adds a field to the organization's catalog. No product shows it until it adopts it (§2). */
export class AddOrganizationCustomField extends OrganizationCustomFieldWrite {
  execute(command: AddOrganizationCustomFieldCommand): Promise<Result<{ fieldId: string }, AddOrganizationCustomFieldError>> {
    return this.write(command, (catalog, ctx) => catalog.addField(command.field, ctx).map((fieldId) => ({ fieldId })));
  }
}

/**
 * ADR-0120 §2-§3, §7: replaces the label, help and static options of an active field, for every product that adopted it at once. Removing an option a product's
 * condition compares is refused, naming the products.
 */
export class ChangeOrganizationCustomField extends OrganizationCustomFieldWrite {
  execute(command: ChangeOrganizationCustomFieldCommand): Promise<Result<void, ChangeOrganizationCustomFieldError>> {
    return this.write(command, async (catalog, ctx): Promise<Result<void, ChangeOrganizationCustomFieldError>> => {
      const fieldId = organizationFieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      const unifying = await this.refusedWhileUnifying(fieldId.unwrap());
      if (unifying.isErr()) return unifying;
      const changed = catalog.changeField(fieldId.unwrap(), command.field, ctx);
      if (changed.isErr()) return changed;
      const next = catalog.field(fieldId.unwrap());
      if (next === undefined || catalog.peekEvents().length === 0) return Ok(undefined);
      return this.refusedByProducts(catalog, next, await this.productCatalogs.findAdopting(next.id));
    });
  }
}

/**
 * ADR-0120 §7: archives the field in the organization and, in the SAME unit of work, the entry of every product that adopted it, dropping its rules from their topics,
 * so it leaves every new form at once and restoring it later does not bring it back to any product. Refused while it controls an active field in some product.
 */
export class ArchiveOrganizationCustomField extends OrganizationCustomFieldWrite {
  execute(command: OrganizationCustomFieldCommand): Promise<Result<void, ArchiveOrganizationCustomFieldError>> {
    return this.write(command, async (catalog, ctx): Promise<Result<void, ArchiveOrganizationCustomFieldError>> => {
      const fieldId = organizationFieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      const field = catalog.field(fieldId.unwrap());
      if (field === undefined) return Err(new OrganizationCustomFieldNotFoundError());
      if (field.archived) return Ok(undefined);
      const unifying = await this.refusedWhileUnifying(field.id);
      if (unifying.isErr()) return unifying;
      const adopting = await this.productCatalogs.findAdopting(field.id); // one read: the products the refusal checks are the ones written
      const refused = this.refusedByProducts(catalog, { ...field, archived: true }, adopting);
      if (refused.isErr()) return refused;
      const archived = catalog.archiveField(field.id, ctx);
      if (archived.isErr()) return archived;
      for (const product of adopting) {
        const settled = product.archiveField(field.id, ctx, catalog.fields());
        if (settled.isErr()) return settled;
        if (product.peekEvents().length === 0) continue; // the product had stopped using it
        const saved = await saveCustomFieldCatalog(this.productCatalogs, this.trees, product, ctx);
        if (saved.isErr()) return saved;
      }
      return Ok(undefined);
    });
  }
}

/** ADR-0120 §7: the field is active again in the organization, within its limit; the products that used it are not restored (each adopts it again if it wants). */
export class RestoreOrganizationCustomField extends OrganizationCustomFieldWrite {
  execute(command: OrganizationCustomFieldCommand): Promise<Result<void, RestoreOrganizationCustomFieldError>> {
    return this.write(command, (catalog, ctx): Result<void, RestoreOrganizationCustomFieldError> => {
      const fieldId = organizationFieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      return catalog.restoreField(fieldId.unwrap(), ctx);
    });
  }
}
