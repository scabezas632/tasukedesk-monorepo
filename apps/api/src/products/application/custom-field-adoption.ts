import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldFill, CustomFieldRule, CustomFieldScope } from '../domain/custom-field-catalog.js';
import type { AdoptableCustomFieldDefinition } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomFieldNotFoundError, InvalidCustomFieldDataError } from '../domain/custom-field.errors.js';
import type { CustomFieldConditionInvalidError, CustomFieldControlsOthersError, CustomFieldKeyTakenError, CustomFieldLimitReachedError, CustomFieldUnifyingError } from '../domain/custom-field.errors.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldArchivedError, OrganizationCustomFieldNotFoundError } from '../domain/organization-custom-field.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { CustomFieldCatalogWrite, fieldIdOf, writeCustomFieldCatalog } from './custom-field-administration.js';
import type { CatalogCommand, Common } from './custom-field-administration.js';
import type { OrganizationCustomFieldPolicy } from './organization-custom-field-administration.js';

/** ADR-0120 §2: the tenant admin adopts one field in at most this many products per request. */
export const MAX_BULK_ADOPTION_PRODUCTS = 50;

export interface AdoptOrganizationCustomFieldCommand extends CatalogCommand {
  /** The organization field, as the caller typed it (a path). */
  readonly fieldId: string;
  /** `OPTIONAL` when omitted; a CONTEXT field takes `OPTIONAL` only. */
  readonly defaultRule?: string | undefined;
}
export interface StopUsingOrganizationCustomFieldCommand extends CatalogCommand {
  readonly fieldId: string;
}

export type AdoptOrganizationCustomFieldError =
  | Common
  | OrganizationCustomFieldNotFoundError
  | OrganizationCustomFieldArchivedError
  | CustomFieldKeyTakenError
  | CustomFieldLimitReachedError
  | CustomFieldConditionInvalidError
  | CustomFieldControlsOthersError;
export type StopUsingOrganizationCustomFieldError = Common | CustomFieldNotFoundError | CustomFieldControlsOthersError | CustomFieldUnifyingError;

/** The organization's definition of `text`, or `Err(NotFound)` for an id it does not have or a value that is not an id. */
const definitionOf = (definitions: readonly AdoptableCustomFieldDefinition[], text: string): Result<AdoptableCustomFieldDefinition, OrganizationCustomFieldNotFoundError> => {
  const id = canonicalUuid(text);
  const definition = id === undefined ? undefined : definitions.find((d) => d.id === id);
  return definition === undefined ? Err(new OrganizationCustomFieldNotFoundError()) : Ok(definition);
};

/**
 * ADR-0120 §2, §4, §6: the PRODUCT_ADMIN of the product adopts an organization field, choosing its default rule; the entry counts in the 20 of the product. Adopting a
 * field the product stopped using restores the same entry. Idempotent while adopted.
 */
export class AdoptOrganizationCustomField extends CustomFieldCatalogWrite {
  execute(command: AdoptOrganizationCustomFieldCommand): Promise<Result<void, AdoptOrganizationCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization): Result<void, AdoptOrganizationCustomFieldError> => {
      const definition = definitionOf(organization, command.fieldId);
      if (definition.isErr()) return definition;
      return catalog.adoptOrganizationField(definition.unwrap(), { defaultRule: command.defaultRule }, ctx, organization);
    });
  }
}

/** ADR-0120 §7: the product stops using an adopted field: only its entry is archived (with its topic rules dropped); the other products keep it. */
export class StopUsingOrganizationCustomField extends CustomFieldCatalogWrite {
  execute(command: StopUsingOrganizationCustomFieldCommand): Promise<Result<void, StopUsingOrganizationCustomFieldError>> {
    return this.write(command, (catalog, ctx, organization): Result<void, StopUsingOrganizationCustomFieldError> => {
      const fieldId = fieldIdOf(command.fieldId);
      if (fieldId.isErr()) return fieldId;
      if (catalog.field(fieldId.unwrap(), organization)?.scope !== CustomFieldScope.ORGANIZATION) return Err(new CustomFieldNotFoundError()); // a field of its own is archived instead
      return catalog.archiveField(fieldId.unwrap(), ctx, organization);
    });
  }
}

export interface AdoptOrganizationCustomFieldInProductsCommand {
  readonly actor: ActorRef;
  readonly fieldId: string;
  /** The caller's text: 1..50 distinct product ids. */
  readonly productIds: readonly string[];
  readonly correlationId?: string;
}

export type BulkAdoptionOutcome = 'ADOPTED' | 'ALREADY_ADOPTED' | AdoptOrganizationCustomFieldError['code'];
export interface BulkAdoptionResult {
  /** One per product, in the order given: whether it was adopted, already was, or the code of why not. */
  readonly products: readonly { readonly productId: string; readonly outcome: BulkAdoptionOutcome }[];
}
export type AdoptOrganizationCustomFieldInProductsError = ProductAdministrationNotAllowedError | InvalidCustomFieldDataError | OrganizationCustomFieldNotFoundError | OrganizationCustomFieldArchivedError;

/**
 * ADR-0120 §2 (Q: «adopción desde la organización»): the tenant admin adopts a field in several products at once, as a shortcut. Each adoption enters with `HIDDEN`
 * (`OPTIONAL` for a CONTEXT field, which has no other rule), so no form changes until the PRODUCT_ADMIN of each product decides. Each product is its own unit of work,
 * so one product that cannot adopt it (its key taken, its limit reached) does not hold back the rest; the answer says what happened in each.
 */
export class AdoptOrganizationCustomFieldInProducts {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: CustomFieldCatalogRepository,
    private readonly organizations: OrganizationCustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: OrganizationCustomFieldPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AdoptOrganizationCustomFieldInProductsCommand): Promise<Result<BulkAdoptionResult, AdoptOrganizationCustomFieldInProductsError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const productIds = command.productIds.map((id) => canonicalUuid(id) ?? id);
    if (productIds.length === 0 || productIds.length > MAX_BULK_ADOPTION_PRODUCTS || new Set(productIds).size !== productIds.length) return Err(new InvalidCustomFieldDataError('productIds'));
    const definition = definitionOf(await this.organizations.currentDefinitions(), command.fieldId);
    if (definition.isErr()) return definition;
    if (definition.unwrap().archived) return Err(new OrganizationCustomFieldArchivedError());
    const defaultRule = definition.unwrap().fill === CustomFieldFill.CONTEXT ? CustomFieldRule.OPTIONAL : CustomFieldRule.HIDDEN;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const { products, catalogs, organizations, trees, unitOfWork } = this;
    const fieldId = definition.unwrap().id;
    const results: { productId: string; outcome: BulkAdoptionOutcome }[] = [];
    for (const productId of productIds) {
      const outcome = await writeCustomFieldCatalog(
        { products, catalogs, organizations, trees, unitOfWork },
        productId,
        ctx,
        (catalog, context, organization): Result<BulkAdoptionOutcome, AdoptOrganizationCustomFieldError> => {
          const fresh = definitionOf(organization, fieldId);
          if (fresh.isErr()) return fresh;
          // what the product had before, not the events: the same write may also settle another field the organization archived
          const before = catalog.field(fieldId, organization);
          const already = before !== undefined && before.scope === CustomFieldScope.ORGANIZATION && !before.archived;
          const adopted = catalog.adoptOrganizationField(fresh.unwrap(), { defaultRule }, context, organization);
          if (adopted.isErr()) return adopted;
          return Ok(already ? 'ALREADY_ADOPTED' : 'ADOPTED');
        },
        { skipUnchanged: true }, // a product that already uses it, with nothing to settle, is left as it was
      );
      results.push({ productId, outcome: outcome.isOk() ? outcome.unwrap() : outcome.unwrapErr().code });
    }
    return Ok({ products: results });
  }
}
