import { CustomFieldUnification, CustomFieldUnificationStatus } from '../../src/products/domain/custom-field-unification.js';
import type { CustomFieldUnificationSnapshot } from '../../src/products/domain/custom-field-unification.js';
import type { CustomFieldUnificationRepository } from '../../src/products/domain/custom-field-unification.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository. */
export class InMemoryCustomFieldUnificationRepository implements CustomFieldUnificationRepository {
  private readonly rows = new TenantRows<CustomFieldUnificationSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<CustomFieldUnification>> {
    const row = this.rows.get(id.toLowerCase());
    return Promise.resolve(row === undefined ? None : Some(CustomFieldUnification.fromSnapshot(row)));
  }

  findRunningOf(localFieldId: string): Promise<Option<CustomFieldUnification>> {
    const row = this.rows.values().find((r) => r.localFieldId === localFieldId.toLowerCase() && r.status === CustomFieldUnificationStatus.RUNNING);
    return Promise.resolve(row === undefined ? None : Some(CustomFieldUnification.fromSnapshot(row)));
  }

  listInto(organizationFieldId: string): Promise<CustomFieldUnification[]> {
    const rows = this.rows.values().filter((r) => r.organizationFieldId === organizationFieldId.toLowerCase());
    return Promise.resolve(rows.sort((a, b) => (a.id < b.id ? 1 : -1)).map((r) => CustomFieldUnification.fromSnapshot(r)));
  }

  save(unification: CustomFieldUnification): Promise<Result<void, ConcurrencyError>> {
    const snapshot = unification.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('CustomFieldUnification', snapshot.id)));
    // The partial unique index of the Mongo store: at most one running unification per field.
    const running = (r: CustomFieldUnificationSnapshot): boolean => r.status === CustomFieldUnificationStatus.RUNNING && r.localFieldId === snapshot.localFieldId && r.id !== snapshot.id;
    if (snapshot.status === CustomFieldUnificationStatus.RUNNING && this.rows.values().some(running)) return Promise.resolve(Err(new ConcurrencyError('CustomFieldUnification', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...unification.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}
