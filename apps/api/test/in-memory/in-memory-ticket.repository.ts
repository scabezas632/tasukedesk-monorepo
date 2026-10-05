import { Ticket } from '../../src/ticketing/domain/ticket.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import type { ExternalTicketKey, TicketRepository } from '../../src/ticketing/domain/ticket.repository.js';
import { TicketAlreadyExistsError } from '../../src/ticketing/domain/ticketing.errors.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const sameKey = (row: TicketSnapshot, key: ExternalTicketKey): boolean => row.productId === key.productId && row.source === key.source && row.externalId === key.externalId;

/** Same contract as the Mongo repository, including the unique key of idempotent intake and the canonical spelling of ids. */
export class InMemoryTicketRepository implements TicketRepository {
  private readonly rows = new Map<string, TicketSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Ticket>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  findByExternalId(key: ExternalTicketKey): Promise<Option<Ticket>> {
    const productId = canonicalUuid(key.productId);
    if (productId === undefined) return Promise.resolve(None);
    const row = [...this.rows.values()].find((r) => sameKey(r, { ...key, productId }));
    return Promise.resolve(row === undefined ? None : Some(Ticket.fromSnapshot(row)));
  }

  save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    const snapshot = ticket.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Ticket', snapshot.id)));
    const others = [...this.rows.values()].filter((r) => r.id !== snapshot.id);
    if (snapshot.externalId !== null && snapshot.productId !== null && others.some((r) => sameKey(r, { productId: snapshot.productId as string, source: snapshot.source, externalId: snapshot.externalId as string }))) {
      return Promise.resolve(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
    }
    if (others.some((r) => r.number === snapshot.number)) throw new Error('E11000 duplicate key: ticket number'); // a fault, as in the Mongo repository
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...ticket.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** How many tickets are stored: what a request that was refused must not change. */
  get size(): number {
    return this.rows.size;
  }

  /** What the ticketing context answers products' "does this team own tickets?" (the in-memory twin of the Mongo reader). */
  ownerTeamIds(): ReadonlySet<string> {
    return new Set([...this.rows.values()].flatMap((r) => (r.ownerTeamId === null ? [] : [r.ownerTeamId])));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
