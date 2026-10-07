import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductReader, ProductRow } from './ports/product.reader.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface GetProductQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

export type GetProductError = ProductAdministrationNotAllowedError | ProductNotFoundError;

/**
 * One product, as `ProductReadPolicy` lets the actor read it (how it verifies its customers only for its administrators, ADR-0038). The policy runs first, so "not found" is no oracle for outsiders; the id is the caller's text, so any spelling
 * of a valid id finds the product, a value that is not an id never reaches the store, and the error never repeats what was typed.
 */
export class GetProduct {
  constructor(
    private readonly reader: ProductReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: GetProductQuery): Promise<Result<ProductRow, GetProductError>> {
    const id = canonicalUuid(query.productId);
    const allowed = this.policy.check(query.actor, id ?? query.productId);
    if (allowed.isErr()) return allowed;
    const found = id === undefined ? undefined : await this.reader.findById(id);
    if (found?.isSome() !== true) return Err(new ProductNotFoundError(id ?? 'unknown'));
    const row = found.unwrap();
    return Ok(this.policy.readsCustomerIdentity(query.actor, row.id) ? row : { ...row, customerIdentity: null });
  }
}
