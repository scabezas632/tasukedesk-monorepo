import { ProductGroup } from '../../src/products/domain/product-group.js';
import type { ProductGroupSnapshot } from '../../src/products/domain/product-group.js';
import { CustomerIssuerTakenError } from '../../src/products/domain/product.errors.js';
import type { ProductGroupRepository } from '../../src/products/domain/product-group.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { InMemoryIssuerDirectory } from './in-memory-issuer-directory.js';
import { TenantRows } from './tenant-rows.js';

/** Ids are time-ordered (UUID v7, and counting in the fake generator): their canonical text sorts in creation order, as their BSON UUIDs do in Mongo. */
const oldestFirst = (a: ProductGroupSnapshot, b: ProductGroupSnapshot): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Same contract as the Mongo repository: tenant-scoped rows, the version guard, the removal of a group marked deleted and the customer issuer unique in the
 * installation (ADR-0116 §1), among the products too when `issuers` is shared with the product repository.
 */
export class InMemoryProductGroupRepository implements ProductGroupRepository {
  private readonly rows = new TenantRows<ProductGroupSnapshot>();
  readonly outbox: DomainEvent[] = [];

  constructor(private readonly issuers = new InMemoryIssuerDirectory()) {}

  findById(id: string): Promise<Option<ProductGroup>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(ProductGroup.fromSnapshot(row)));
  }

  findAll(): Promise<readonly ProductGroup[]> {
    return Promise.resolve([...this.rows.values()].sort(oldestFirst).map((row) => ProductGroup.fromSnapshot(row)));
  }

  save(group: ProductGroup): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> {
    const snapshot = group.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('ProductGroup', snapshot.id)));
    if (group.isDeleted) {
      if (snapshot.version === 0) return Promise.resolve(Err(new ConcurrencyError('ProductGroup', snapshot.id))); // never stored: nothing to remove, as in Mongo
      this.rows.delete(snapshot.id);
      this.issuers.release({ kind: 'GROUP', id: snapshot.id });
    } else {
      const owner = { kind: 'GROUP', id: snapshot.id } as const;
      const issuer = snapshot.customerIdentity?.issuer ?? null;
      if (this.issuers.heldByOther(issuer, owner)) return Promise.resolve(Err(new CustomerIssuerTakenError()));
      this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
      this.issuers.record(owner, issuer);
    }
    this.outbox.push(...group.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read models built over it. */
  snapshots(): ProductGroupSnapshot[] {
    return [...this.rows.values()].sort(oldestFirst).map((row) => ProductGroup.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.issuers.clear('GROUP');
    this.outbox.length = 0;
  }
}
