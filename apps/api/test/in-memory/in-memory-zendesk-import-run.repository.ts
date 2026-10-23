import { ZendeskImportRun } from '../../src/ticketing/domain/zendesk-import-run.js';
import type { ZendeskImportRunSnapshot } from '../../src/ticketing/domain/zendesk-import-run.js';
import type { ZendeskImportRunReader } from '../../src/ticketing/application/ports/zendesk-import-run.reader.js';
import type { ZendeskImportRunRepository } from '../../src/ticketing/domain/zendesk-import-run.repository.js';
import { ZendeskImportRunAlreadyActiveError } from '../../src/ticketing/domain/zendesk-import.errors.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

const isActive = (row: ZendeskImportRunSnapshot): boolean => row.state === 'QUEUED' || row.state === 'RUNNING';

/** Same contract as the Mongo repository and reader: a write conditional on the version, and one active run per organization. */
export class InMemoryZendeskImportRunRepository implements ZendeskImportRunRepository, ZendeskImportRunReader {
  private readonly rows = new TenantRows<ZendeskImportRunSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<ZendeskImportRun>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(ZendeskImportRun.fromSnapshot(row)));
  }

  findActive(): Promise<Option<ZendeskImportRun>> {
    const row = this.rows.values().find(isActive);
    return Promise.resolve(row === undefined ? None : Some(ZendeskImportRun.fromSnapshot(row)));
  }

  save(run: ZendeskImportRun): Promise<Result<void, ConcurrencyError | ZendeskImportRunAlreadyActiveError>> {
    const snapshot = run.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('ZendeskImportRun', snapshot.id)));
    if (isActive(snapshot) && this.rows.values().some((row) => row.id !== snapshot.id && isActive(row))) return Promise.resolve(Err(new ZendeskImportRunAlreadyActiveError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...run.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  list(before: string | undefined, limit: number): Promise<readonly ZendeskImportRunSnapshot[]> {
    const canonical = before === undefined ? undefined : canonicalUuid(before);
    if (before !== undefined && canonical === undefined) return Promise.resolve([]); // as Mongo: no page for a value that is not an id
    return Promise.resolve(this.newestFirst().filter((row) => canonical === undefined || row.id < canonical).slice(0, limit));
  }

  latest(): Promise<Option<ZendeskImportRunSnapshot>> {
    const row = this.newestFirst()[0];
    return Promise.resolve(row === undefined ? None : Some(row));
  }

  lastCompleteImport(includeClosed: boolean): Promise<Option<ZendeskImportRunSnapshot>> {
    const row = this.newestFirst().find((run) => run.state === 'COMPLETED' && !run.dryRun && run.includeClosed === includeClosed && run.counters.failed === 0 && run.cursor !== null);
    return Promise.resolve(row === undefined ? None : Some(row));
  }

  finishedBefore(cutoff: Date): Promise<readonly string[]> {
    return Promise.resolve(this.newestFirst().filter((run) => run.finishedAt !== null && run.finishedAt.getTime() < cutoff.getTime()).map((run) => run.id));
  }

  private newestFirst(): ZendeskImportRunSnapshot[] {
    return this.rows
      .values()
      .map((row) => ZendeskImportRun.fromSnapshot(row).toSnapshot())
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }

  /** The stored run, as it is (for tests). */
  snapshotOf(id: string): ZendeskImportRunSnapshot | undefined {
    const row = this.rows.get(id);
    return row === undefined ? undefined : ZendeskImportRun.fromSnapshot(row).toSnapshot();
  }
}
