import { Product } from '../../src/products/domain/product.js';
import type { ProductSnapshot } from '../../src/products/domain/product.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../src/products/domain/product.errors.js';
import type { ProductRepository } from '../../src/products/domain/product.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';

/** Same contract as the Mongo repository, including the unique prefix. */
export class InMemoryProductRepository implements ProductRepository {
  private readonly rows = new Map<string, ProductSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Product>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Product.fromSnapshot(row)));
  }

  save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    const snapshot = product.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Product', snapshot.id)));
    const others = [...this.rows.values()].filter((row) => row.id !== snapshot.id);
    if (others.some((row) => row.prefix === snapshot.prefix)) return Promise.resolve(Err(new ProductPrefixTakenError(snapshot.prefix)));
    if (snapshot.customerIdentity !== null && others.some((row) => row.customerIdentity?.issuer === snapshot.customerIdentity?.issuer)) return Promise.resolve(Err(new CustomerIssuerTakenError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...product.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read model (the reader of the products is built over it). */
  snapshots(): ProductSnapshot[] {
    return [...this.rows.values()].map((row) => Product.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
