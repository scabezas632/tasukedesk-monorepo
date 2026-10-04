import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidProductDataError } from './product.errors.js';

export interface ProductSnapshot {
  id: string;
  version: number;
  name: string;
  /** Immutable and unique (ADR-0018): the `IBU` of a ticket number `IBU-1042`. */
  prefix: string;
  active: boolean;
}

export interface CreateProductInput {
  readonly name: string;
  readonly prefix: string;
}

export const PRODUCT_CREATED = 'products.product-created';

/** Kept for tickets that have no product yet (triage, ADR-0018): no product may take it. */
export const RESERVED_PREFIX = 'TRI';

const PREFIX = /^[A-Z]{2,5}$/;
const MAX_NAME = 100;

/**
 * A product of the help desk (ADR-0017). Teams are their own aggregate (`Team`, which references the product), so the
 * rule "a product takes tickets once it has its level-1 team" (ADR-0020, ADR-0025) is answered by `canOpenTickets`
 * from what the caller knows about the teams. The prefix never changes: there is no way to edit it.
 */
export class Product extends AggregateRoot<string> {
  private constructor(private readonly state: ProductSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateProductInput, ctx: DomainContext): Result<Product, InvalidProductDataError> {
    const name = input.name.trim();
    if (name === '' || name.length > MAX_NAME) return Err(new InvalidProductDataError('name'));
    if (!PREFIX.test(input.prefix) || input.prefix === RESERVED_PREFIX) return Err(new InvalidProductDataError('prefix'));
    const product = new Product({ id: ctx.nextId(), version: 0, name, prefix: input.prefix, active: true });
    product.record(eventOf(PRODUCT_CREATED, { type: 'Product', id: product.id, productId: product.id }, { productId: product.id, prefix: input.prefix }, ctx));
    return Ok(product);
  }

  static fromSnapshot(snapshot: ProductSnapshot): Product {
    return new Product({ ...snapshot });
  }

  /** ADR-0020: an inactive product, or one without its level-1 team, rejects `OpenTicket` and `TriageTicket`. */
  canOpenTickets(hasHelpDesk: boolean): boolean {
    return this.state.active && hasHelpDesk;
  }

  toSnapshot(): ProductSnapshot {
    return { ...this.state, version: this.version };
  }
}
