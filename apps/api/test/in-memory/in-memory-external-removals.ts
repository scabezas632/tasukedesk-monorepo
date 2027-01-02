import type { ExternalRemovals, RemovalEnd, StoppedOnes } from '../../src/privacy/application/ports/external-removals.js';
import { EXTERNAL_DESTINATIONS } from '../../src/privacy/domain/external-erasure.js';
import { REMOVAL_STOPS } from '../../src/privacy/domain/external-removal.js';
import type { ExternalRemoval, StoppedCopies } from '../../src/privacy/domain/external-removal.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** The same contract as the Mongo store of the copies to remove outside. */
export class InMemoryExternalRemovals implements ExternalRemovals {
  private readonly rows = new TenantRows<ExternalRemoval>();

  all(): ExternalRemoval[] {
    return this.rows.values();
  }

  add(removals: readonly ExternalRemoval[]): Promise<void> {
    for (const removal of removals) this.rows.set(removal.id, removal);
    return Promise.resolve();
  }

  findById(id: string): Promise<Option<ExternalRemoval>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(row));
  }

  ofRequests(requestIds: readonly string[]): Promise<readonly ExternalRemoval[]> {
    return Promise.resolve(this.all().filter(({ requestId }) => requestId !== null && requestIds.includes(requestId)));
  }

  ofExpired(ticketId: string): Promise<readonly ExternalRemoval[]> {
    return Promise.resolve(this.all().filter((row) => row.requestId === null && row.ticketId === ticketId));
  }

  settle({ id, round }: Pick<ExternalRemoval, 'id' | 'round'>, end: RemovalEnd): Promise<void> {
    const row = this.rows.get(id);
    if (row?.state === 'PENDING' && row.round === round) this.rows.set(id, { ...row, state: end.state, reason: end.state === 'STOPPED' ? end.reason : null });
    return Promise.resolve();
  }

  again(which: StoppedOnes, limit: number): Promise<readonly ExternalRemoval[]> {
    const stopped = this.all().filter(
      (row) => row.state === 'STOPPED' && row.reason !== 'NOT_KNOWN' && row.requestId === which.requestId && row.destination === which.destination && (which.requestId !== null || row.reason === which.reason),
    );
    const started = stopped.slice(0, limit).map((row): ExternalRemoval => ({ ...row, state: 'PENDING', reason: null, round: row.round + 1 }));
    for (const row of started) this.rows.set(row.id, row);
    return Promise.resolve(started);
  }

  forget(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.rows.delete(id);
    return Promise.resolve();
  }

  forgetExpired({ destination, reason, ids }: Pick<StoppedCopies, 'destination' | 'reason'> & { readonly ids: readonly string[] }): Promise<number> {
    const gone = this.stopped().filter((row) => row.destination === destination && row.reason === reason && ids.includes(row.id));
    for (const { id } of gone) this.rows.delete(id);
    return Promise.resolve(gone.length);
  }

  stoppedOfExpired(limit: number): Promise<readonly StoppedCopies[]> {
    const groups = EXTERNAL_DESTINATIONS.flatMap((destination) =>
      REMOVAL_STOPS.map((reason) => {
        const copies = this.stopped().filter((row) => row.destination === destination && row.reason === reason);
        return { destination, reason, count: copies.length, copies: copies.slice(0, limit) };
      }),
    );
    return Promise.resolve(groups.filter(({ count }) => count > 0));
  }

  private stopped(): ExternalRemoval[] {
    return this.all().filter(({ requestId, state }) => requestId === null && state === 'STOPPED');
  }
}
