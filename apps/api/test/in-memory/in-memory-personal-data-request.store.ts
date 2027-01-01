import type { PersonalDataRequestPage, PersonalDataRequestReader } from '../../src/privacy/application/ports/personal-data-request.reader.js';
import { PersonalDataRequest } from '../../src/privacy/domain/personal-data-request.js';
import type { PersonalDataRequestSnapshot } from '../../src/privacy/domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../../src/privacy/domain/personal-data-request.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** The same contract as the Mongo store of the requests about personal data: one per number. */
export class InMemoryPersonalDataRequestStore implements PersonalDataRequestRepository, PersonalDataRequestReader {
  private readonly rows = new TenantRows<PersonalDataRequestSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<PersonalDataRequest>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(PersonalDataRequest.fromSnapshot(row)));
  }

  nextSequence(): Promise<number> {
    return Promise.resolve(Math.max(0, ...this.rows.values().map((row) => row.sequence)) + 1);
  }

  save(request: PersonalDataRequest): Promise<Result<void, ConcurrencyError>> {
    const snapshot = request.toSnapshot();
    const taken = this.rows.values().some((row) => row.sequence === snapshot.sequence && row.id !== snapshot.id);
    if (taken || (this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('PersonalDataRequest', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...request.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  open({ limit, after }: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]> {
    const key = (row: PersonalDataRequestSnapshot): string => `${row.dueOn} ${row.id}`;
    const from = after === undefined ? '' : this.rows.get(after);
    if (from === undefined) return Promise.resolve([]);
    const start = from === '' ? '' : key(from);
    const rows = this.rows.values().filter((row) => row.outcome === null && key(row) > start);
    return Promise.resolve(rows.sort((a, b) => (key(a) < key(b) ? -1 : 1)).slice(0, limit));
  }

  closed({ limit, after }: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]> {
    const rows = this.rows.values().filter((row) => row.outcome !== null && (after === undefined || row.id < after));
    return Promise.resolve(rows.sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, limit));
  }

  keptTickets(): Promise<readonly string[]> {
    return Promise.resolve([...new Set(this.rows.values().flatMap((row) => row.erasure?.kept.map(({ ticketId }) => ticketId) ?? []))]);
  }
}
