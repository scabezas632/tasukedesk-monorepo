import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { CustomerIssuerTakenError, InvalidProductDataError, ProductAdministrationNotAllowedError, ProductPrefixTakenError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductRenamePolicy } from './product-rename.policy.js';

export interface RenameProductCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type RenameProductError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidProductDataError | ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError; // the last two are in the repository's contract and cannot happen here

/**
 * The tenant admin or the PRODUCT_ADMIN of the product renames it (`ProductRenamePolicy`). Only the name: the prefix numbers every ticket and never changes (ADR-0018).
 * Nothing already stored is rewritten; later e-mails («Agente · Producto», ADR-0048) and widget texts read the new name. Policy first, so a 403 says nothing about
 * whether the product exists; the same name writes nothing.
 */
export class RenameProduct {
  constructor(
    private readonly products: ProductRepository,
    private readonly policy: ProductRenamePolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameProductCommand): Promise<Result<void, RenameProductError>> {
    const productId = canonicalUuid(command.productId);
    const allowed = this.policy.check(command.actor, productId ?? command.productId);
    if (allowed.isErr()) return allowed;
    if (productId === undefined) return Err(new ProductNotFoundError('unknown')); // not an id: never asked of a store of BSON UUIDs, never repeated
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RenameProductError>> => {
      const found = await this.products.findById(productId);
      if (found.isNone()) return Err(new ProductNotFoundError(productId));
      const product = found.unwrap();
      const renamed = product.rename(command.name, ctx);
      if (renamed.isErr()) return renamed;
      if (product.peekEvents().length === 0) return Ok(undefined);
      return this.products.save(product);
    });
  }
}
