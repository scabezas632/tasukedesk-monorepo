import { DataRetention } from '../../src/privacy/domain/data-retention.js';
import type { DataRetentionSnapshot } from '../../src/privacy/domain/data-retention.js';
import type { DataRetentionRepository } from '../../src/privacy/domain/data-retention.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** The same contract as the Mongo store of the periods: one for each organization. */
export class InMemoryDataRetentionStore implements DataRetentionRepository {
  private readonly rows = new TenantRows<DataRetentionSnapshot>();
  readonly outbox: DomainEvent[] = [];

  current(): Promise<DataRetention> {
    const [row] = this.rows.values();
    return Promise.resolve(row === undefined ? DataRetention.none(testTenants.current()) : DataRetention.fromSnapshot(row));
  }

  save(retention: DataRetention): Promise<Result<void, ConcurrencyError>> {
    const snapshot = retention.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('DataRetention', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...retention.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}
