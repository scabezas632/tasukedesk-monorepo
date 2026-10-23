import { ZendeskImportConnection } from '../../src/ticketing/domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionSnapshot } from '../../src/ticketing/domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../../src/ticketing/domain/zendesk-import-connection.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one connection per organization, written conditionally on its version. */
export class InMemoryZendeskImportConnectionRepository implements ZendeskImportConnectionRepository {
  private readonly rows = new TenantRows<ZendeskImportConnectionSnapshot>();
  readonly outbox: DomainEvent[] = [];

  find(): Promise<Option<ZendeskImportConnection>> {
    const row = this.rows.values()[0];
    return Promise.resolve(row === undefined ? None : Some(ZendeskImportConnection.fromSnapshot(row)));
  }

  save(connection: ZendeskImportConnection): Promise<Result<void, ConcurrencyError>> {
    const snapshot = connection.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().length > 0;
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError('ZendeskImportConnection', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** The stored connection of the current organization, as it is (for tests). */
  stored(): ZendeskImportConnectionSnapshot | undefined {
    return this.rows.values()[0];
  }
}
