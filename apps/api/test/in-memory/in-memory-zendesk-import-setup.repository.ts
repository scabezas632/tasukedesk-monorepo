import { ZendeskImportSetup } from '../../src/ticketing/domain/zendesk-import-setup.js';
import type { ZendeskImportSetupSnapshot } from '../../src/ticketing/domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../../src/ticketing/domain/zendesk-import-setup.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one setup per organization, written conditionally on its version. */
export class InMemoryZendeskImportSetupRepository implements ZendeskImportSetupRepository {
  private readonly rows = new TenantRows<ZendeskImportSetupSnapshot>();
  readonly outbox: DomainEvent[] = [];

  find(): Promise<Option<ZendeskImportSetup>> {
    const row = this.rows.values()[0];
    return Promise.resolve(row === undefined ? None : Some(ZendeskImportSetup.fromSnapshot(row)));
  }

  save(setup: ZendeskImportSetup): Promise<Result<void, ConcurrencyError>> {
    const snapshot = setup.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().length > 0;
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError('ZendeskImportSetup', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...setup.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** The stored setup of the current organization, as it is (for tests). */
  stored(): ZendeskImportSetupSnapshot | undefined {
    return this.rows.values()[0];
  }
}
