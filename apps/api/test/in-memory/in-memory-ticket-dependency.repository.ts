import { TicketDependency } from '../../src/ticketing/domain/ticket-dependency.js';
import type { TicketDependencySnapshot } from '../../src/ticketing/domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../../src/ticketing/domain/ticket-dependency.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

const byOpening = (x: TicketDependencySnapshot, y: TicketDependencySnapshot): number => x.openedAt.getTime() - y.openedAt.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

/** Same contract as the Mongo repository, including one dependency per dependent ticket. */
export class InMemoryTicketDependencyRepository implements TicketDependencyRepository {
  private readonly rows = new TenantRows<TicketDependencySnapshot>();
  readonly outbox: DomainEvent[] = [];

  save(dependency: TicketDependency): Promise<Result<void, ConcurrencyError>> {
    const snapshot = dependency.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const taken = this.rows.values().some((row) => row.id !== snapshot.id && row.dependentTicketId === snapshot.dependentTicketId);
    if (stale || taken) return Promise.resolve(Err(new ConcurrencyError('TicketDependency', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...dependency.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  findByDependentTicket(dependentTicketId: string): Promise<Option<TicketDependency>> {
    const row = this.rows.values().find((r) => r.dependentTicketId === dependentTicketId);
    return Promise.resolve(row === undefined ? None : Some(TicketDependency.fromSnapshot(row)));
  }

  listByOriginTicket(originTicketId: string): Promise<readonly TicketDependency[]> {
    return Promise.resolve(this.rows.values().filter((row) => row.originTicketId === originTicketId).sort(byOpening).map((row) => TicketDependency.fromSnapshot(row)));
  }

  /** Every dependency stored in the current tenant (for tests). */
  all(): readonly TicketDependencySnapshot[] {
    return this.rows.values();
  }
}
