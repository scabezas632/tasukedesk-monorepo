import type { StatusPagesRepository } from '../../src/bulletins/domain/status-pages.repository.js';
import { StatusPages } from '../../src/bulletins/domain/status-pages.js';
import type { StatusPagesSnapshot } from '../../src/bulletins/domain/status-pages.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: the pages of an organization together, with optimistic concurrency on all of them. */
export class InMemoryStatusPagesRepository implements StatusPagesRepository {
  private readonly rows = new TenantRows<StatusPagesSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByTenant(tenantId: string): Promise<Option<StatusPages>> {
    const row = this.rows.get(tenantId);
    return Promise.resolve(row === undefined ? None : Some(StatusPages.fromSnapshot(row)));
  }

  save(pages: StatusPages): Promise<Result<void, ConcurrencyError>> {
    const snapshot = pages.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('StatusPages', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...pages.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
