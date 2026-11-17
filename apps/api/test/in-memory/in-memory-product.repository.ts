import { Product } from '../../src/products/domain/product.js';
import type { ProductSnapshot } from '../../src/products/domain/product.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../src/products/domain/product.errors.js';
import type { ProductRepository } from '../../src/products/domain/product.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { InMemoryIssuerDirectory } from './in-memory-issuer-directory.js';
import { TenantRows } from './tenant-rows.js';

/**
 * Same contract as the Mongo repository, including the prefix unique per tenant and the issuer unique in the installation, among the product groups too when
 * `issuers` is shared with the product group repository (ADR-0116 §1).
 */
export class InMemoryProductRepository implements ProductRepository {
  private readonly rows = new TenantRows<ProductSnapshot>();
  readonly outbox: DomainEvent[] = [];

  constructor(private readonly issuers = new InMemoryIssuerDirectory()) {}

  findById(id: string): Promise<Option<Product>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Product.fromSnapshot(row)));
  }

  findByPrefix(prefix: string): Promise<Option<Product>> {
    const row = [...this.rows.values()].find((candidate) => candidate.prefix === prefix);
    return Promise.resolve(row === undefined ? None : Some(Product.fromSnapshot(row)));
  }

  save(product: Product): Promise<Result<void, ConcurrencyError | ProductPrefixTakenError | CustomerIssuerTakenError>> {
    const snapshot = product.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Product', snapshot.id)));
    const owner = { kind: 'PRODUCT', id: snapshot.id } as const;
    if (product.isDeleted) {
      if (snapshot.version === 0) return Promise.resolve(Err(new ConcurrencyError('Product', snapshot.id))); // never stored: nothing to remove, as in Mongo
      this.rows.delete(snapshot.id);
      this.issuers.release(owner); // ADR-0115 §3: the issuer goes with the product
    } else {
      const others = [...this.rows.values()].filter((row) => row.id !== snapshot.id);
      if (others.some((row) => row.prefix === snapshot.prefix)) return Promise.resolve(Err(new ProductPrefixTakenError(snapshot.prefix)));
      const issuer = snapshot.customerIdentity?.issuer ?? null;
      if (this.issuers.heldByOther(issuer, owner)) return Promise.resolve(Err(new CustomerIssuerTakenError())); // another product or a group holds it, in any tenant (ADR-0030 §6, ADR-0116 §1)
      this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
      this.issuers.record(owner, issuer);
    }
    this.outbox.push(...product.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read model (the reader of the products is built over it). */
  snapshots(): ProductSnapshot[] {
    return [...this.rows.values()].map((row) => Product.fromSnapshot(row).toSnapshot());
  }

  /** Every tenant's products: only for the preflight of a browser, asked before any tenant is known. */
  snapshotsInAnyTenant(): ProductSnapshot[] {
    return this.rows.inAnyTenant().map((row) => Product.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.issuers.clear('PRODUCT');
    this.outbox.length = 0;
  }
}
