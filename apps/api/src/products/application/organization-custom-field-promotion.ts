import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import type { CustomFieldArchivedError, CustomFieldNotFoundError, CustomFieldSharedWithOrganizationError, CustomFieldUnifyingError, InvalidCustomFieldDataError } from '../domain/custom-field.errors.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import type { OrganizationCustomFieldKeyTakenError, OrganizationCustomFieldLimitReachedError } from '../domain/organization-custom-field.errors.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { fieldIdOf, loadCustomFieldCatalog } from './custom-field-administration.js';
import { loadOrganizationCustomFieldCatalog, saveCustomFieldCatalog } from './organization-custom-field-administration.js';
import type { OrganizationCustomFieldPolicy } from './organization-custom-field-administration.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface PromoteCustomFieldToOrganizationCommand {
  readonly actor: ActorRef;
  /** The caller's text: the product whose own field is promoted. */
  readonly productId: string;
  /** The caller's text: the field of that product. */
  readonly fieldId: string;
  readonly correlationId?: string;
}

export type PromoteCustomFieldToOrganizationError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | InvalidCustomFieldDataError
  | ConcurrencyError
  | CustomFieldNotFoundError
  | CustomFieldArchivedError
  | CustomFieldSharedWithOrganizationError
  | CustomFieldUnifyingError
  | OrganizationCustomFieldKeyTakenError
  | OrganizationCustomFieldLimitReachedError;

/**
 * ADR-0120 §5 «Promover», §6: the tenant admin turns an active field of a product into a field of the organization with the SAME id, so no ticket, topic rule,
 * condition or automation is touched. Both catalogs change in ONE unit of work under their versions; `retryOnTreeConflict`, the retry of every catalog write of the
 * products context, retries a `ConcurrencyError` of either save (the attempt rolls back as a whole, the organization's write included) and answers the last one 409. Nothing
 * is written when either refuses: the product's field archived or already adopted, or the organization holding its key (active or archived) or at its limit. The
 * other products do not use it until they adopt it (§2).
 */
export class PromoteCustomFieldToOrganization {
  constructor(
    private readonly organizations: OrganizationCustomFieldCatalogRepository,
    private readonly products: ProductRepository,
    private readonly catalogs: CustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: OrganizationCustomFieldPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: PromoteCustomFieldToOrganizationCommand): Promise<Result<{ fieldId: string }, PromoteCustomFieldToOrganizationError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const fieldId = fieldIdOf(command.fieldId);
    if (fieldId.isErr()) return fieldId;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<{ fieldId: string }, PromoteCustomFieldToOrganizationError>> => {
        const product = await loadCustomFieldCatalog(this.products, this.catalogs, productId);
        if (product.isErr()) return product;
        const organization = await loadOrganizationCustomFieldCatalog(this.organizations, command.actor);
        if (organization.isErr()) return organization;
        const [catalog, shared] = [product.unwrap(), organization.unwrap()];
        const definition = catalog.promoteToOrganization(fieldId.unwrap(), ctx, shared.fields());
        if (definition.isErr()) return definition;
        const promoted = shared.promoteField(definition.unwrap(), catalog.productId, ctx);
        if (promoted.isErr()) return promoted;
        const savedOrganization = await this.organizations.save(shared);
        if (savedOrganization.isErr()) return savedOrganization;
        const savedProduct = await saveCustomFieldCatalog(this.catalogs, this.trees, catalog, ctx); // topic rules of a field the write settled dropped too
        return savedProduct.isErr() ? savedProduct : Ok({ fieldId: definition.unwrap().id });
      }),
    );
  }
}
