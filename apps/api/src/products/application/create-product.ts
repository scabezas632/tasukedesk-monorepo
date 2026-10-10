import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CustomerIssuerTakenError, InvalidProductDataError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { StatusCatalog } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { Workflow } from '../domain/workflow.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

export interface CreateProductCommand {
  readonly actor: ActorRef;
  readonly name: string;
  /** 2 to 5 uppercase letters, unique and immutable (ADR-0018). */
  readonly prefix: string;
  /** ADR-0030 section 4: the creator becomes PRODUCT_ADMIN and a member of the seeded help desk unless this is `false`. Default `true`. */
  readonly ownerMembership?: boolean | undefined;
  readonly correlationId?: string;
}

// `CustomerIssuerTakenError` is in the repository's contract but cannot happen here: a new product has no customer identity yet.
export type CreateProductError = ProductAdministrationNotAllowedError | InvalidProductDataError | ProductPrefixTakenError | CustomerIssuerTakenError | ConcurrencyError;

/**
 * ADR-0017: TENANT_ADMIN only. ADR-0020: the same transaction seeds the product's seven statuses (with the default
 * `NEW` one) and its default workflow, version 1, so a new product is configured and usable at once; only its level-1 team
 * (ADR-0025) is still needed before it takes tickets. If any of the three writes fails, none of them stays. Topics start
 * empty: they are the product's own subjects.
 */
export class CreateProduct {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly workflows: WorkflowRepository,
    private readonly policy: ProductCreationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateProductCommand): Promise<Result<{ productId: string }, CreateProductError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregates (ids, state, pending events) are built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ productId: string }, CreateProductError>> => {
      const created = Product.create({ name: command.name, prefix: command.prefix }, ctx);
      if (created.isErr()) return created;
      const product = created.unwrap();
      const saved = await this.products.save(product); // first: a taken prefix ends here, before anything else is written
      if (saved.isErr()) return saved;

      const { catalog, ids } = StatusCatalog.seed(product.id, ctx);
      const catalogSaved = await this.catalogs.save(catalog);
      if (catalogSaved.isErr()) return catalogSaved;
      const workflowSaved = await this.workflows.save(Workflow.seedDefault(product.id, ids, catalog, ctx));
      if (workflowSaved.isErr()) return workflowSaved;
      return Ok({ productId: product.id });
    });
  }
}
