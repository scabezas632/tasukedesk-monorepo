import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { InvalidProductDataError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import { Product } from '../domain/product.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

export interface CreateProductCommand {
  readonly actor: ActorRef;
  readonly name: string;
  /** 2 to 5 uppercase letters, unique and immutable (ADR-0018). */
  readonly prefix: string;
  readonly correlationId?: string;
}

export type CreateProductError = ProductAdministrationNotAllowedError | InvalidProductDataError | ProductPrefixTakenError | ConcurrencyError;

/**
 * ADR-0017: PLATFORM_ADMIN only. The product starts without teams: it takes tickets once a PRODUCT_ADMIN creates its
 * level-1 team (ADR-0020, ADR-0025). Seeding statuses, workflow and topics (ADR-0020) arrives with those contexts' slice.
 */
export class CreateProduct {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductCreationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateProductCommand): Promise<Result<{ productId: string }, CreateProductError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ productId: string }, CreateProductError>> => {
      const created = Product.create({ name: command.name, prefix: command.prefix }, ctx);
      if (created.isErr()) return created;
      const product = created.unwrap();
      const saved = await this.products.save(product);
      if (saved.isErr()) return saved;
      return Ok({ productId: product.id });
    });
  }
}
