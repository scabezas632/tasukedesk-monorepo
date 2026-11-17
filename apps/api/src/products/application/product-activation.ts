import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

export interface ProductActivationCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly correlationId?: string;
}

export type ProductActivationError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/**
 * ADR-0114 §4: only the tenant admin, as for creating and deleting a product (`ProductCreationPolicy`). Policy first, so a 403 says nothing about whether the product
 * exists; the state it already has writes nothing. The repository mirrors `active` into the global directory in the same unit of work, so customer authentication,
 * the public widget appearance and intake follow at once.
 */
abstract class ChangeProductActivation {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductCreationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  protected abstract apply(product: Product, ctx: DomainContext): void;

  async execute(command: ProductActivationCommand): Promise<Result<void, ProductActivationError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) return Err(new ProductNotFoundError('unknown')); // not an id: never asked of a store of BSON UUIDs, never repeated
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ProductActivationError>> => {
      const found = await this.products.findById(productId);
      if (found.isNone()) return Err(new ProductNotFoundError(productId));
      const product = found.unwrap();
      this.apply(product, ctx);
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}

/** The product stops taking tickets and authenticating customers; its tickets keep being worked on. Open tickets do not prevent it. */
export class DeactivateProduct extends ChangeProductActivation {
  protected apply(product: Product, ctx: DomainContext): void {
    product.deactivate(ctx);
  }
}

/** The product takes tickets again, with the configuration it had: deactivating changed nothing else. */
export class ReactivateProduct extends ChangeProductActivation {
  protected apply(product: Product, ctx: DomainContext): void {
    product.reactivate(ctx);
  }
}
