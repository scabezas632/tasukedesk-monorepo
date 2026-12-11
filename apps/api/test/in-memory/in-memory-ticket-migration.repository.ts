import { TicketMigration } from '../../src/ticketing/domain/ticket-migration.js';
import type { TicketMigrationSnapshot } from '../../src/ticketing/domain/ticket-migration.js';
import { TicketMigrationInProgressError } from '../../src/ticketing/domain/ticket-migration.errors.js';
import type { TicketMigrationRepository } from '../../src/ticketing/domain/ticket-migration.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const isRunning = (row: TicketMigrationSnapshot): boolean => row.state === 'RUNNING';

/** Same contract as the Mongo repository: a write conditional on the version, and one running pass per product. */
export class InMemoryTicketMigrationRepository implements TicketMigrationRepository {
  private readonly rows = new TenantRows<TicketMigrationSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<TicketMigration>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(TicketMigration.fromSnapshot(row)));
  }

  findRunning(productId: string): Promise<Option<TicketMigration>> {
    const product = canonicalUuid(productId);
    const row = product === undefined ? undefined : this.rows.values().find((candidate) => candidate.productId === product && isRunning(candidate));
    return Promise.resolve(row === undefined ? None : Some(TicketMigration.fromSnapshot(row)));
  }

  findLatest(productId: string): Promise<Option<TicketMigration>> {
    const product = canonicalUuid(productId);
    const rows = product === undefined ? [] : this.rows.values().filter((candidate) => candidate.productId === product).sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return Promise.resolve(rows[0] === undefined ? None : Some(TicketMigration.fromSnapshot(rows[0])));
  }

  save(migration: TicketMigration): Promise<Result<void, ConcurrencyError | TicketMigrationInProgressError>> {
    const snapshot = migration.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('TicketMigration', snapshot.id)));
    if (isRunning(snapshot) && this.rows.values().some((row) => row.id !== snapshot.id && row.productId === snapshot.productId && isRunning(row))) return Promise.resolve(Err(new TicketMigrationInProgressError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...migration.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Stores a pass as it is, with no events (for tests that arrange a state the use cases do not produce). */
  seed(snapshot: TicketMigrationSnapshot): void {
    this.rows.set(snapshot.id, { ...snapshot });
  }

  /** The stored pass, as it is (for tests). */
  snapshotOf(id: string): TicketMigrationSnapshot | undefined {
    const row = this.rows.get(id);
    return row === undefined ? undefined : TicketMigration.fromSnapshot(row).toSnapshot();
  }
}
