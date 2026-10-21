import { TicketRelation } from '../../src/ticketing/domain/ticket-relation.js';
import type { TicketRelationSnapshot } from '../../src/ticketing/domain/ticket-relation.js';
import type { TicketRelationRepository } from '../../src/ticketing/domain/ticket-relation.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

const touches = (row: TicketRelationSnapshot, ticketId: string): boolean => row.a === ticketId || row.b === ticketId;
const newestFirst = (x: TicketRelationSnapshot, y: TicketRelationSnapshot): number => y.relatedAt.getTime() - x.relatedAt.getTime() || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0);

/** Same contract as the Mongo repository, including one relation per pair. */
export class InMemoryTicketRelationRepository implements TicketRelationRepository {
  private readonly rows = new TenantRows<TicketRelationSnapshot>();
  readonly outbox: DomainEvent[] = [];

  add(relation: TicketRelation): Promise<Result<void, ConcurrencyError>> {
    const snapshot = relation.toSnapshot();
    const taken = this.rows.get(snapshot.id) !== undefined || this.rows.values().some((row) => row.a === snapshot.a && row.b === snapshot.b);
    if (taken || snapshot.version !== 0) return Promise.resolve(Err(new ConcurrencyError('TicketRelation', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: 1 });
    this.outbox.push(...relation.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  find(ticketId: string, otherTicketId: string): Promise<Option<TicketRelation>> {
    const [a, b] = TicketRelation.pairOf(ticketId, otherTicketId);
    const row = this.rows.values().find((r) => r.a === a && r.b === b);
    return Promise.resolve(row === undefined ? None : Some(TicketRelation.fromSnapshot(row)));
  }

  async exists(ticketId: string, otherTicketId: string): Promise<boolean> {
    return (await this.find(ticketId, otherTicketId)).isSome();
  }

  relatedOf(ticketId: string): Promise<readonly TicketRelation[]> {
    return Promise.resolve(this.rows.values().filter((row) => touches(row, ticketId)).sort(newestFirst).map((row) => TicketRelation.fromSnapshot(row)));
  }

  countOf(ticketId: string): Promise<number> {
    return Promise.resolve(this.rows.values().filter((row) => touches(row, ticketId)).length);
  }

  async remove(relation: TicketRelation): Promise<boolean> {
    return (await this.removeAllOf([relation])) === 1;
  }

  removeAllOf(relations: readonly TicketRelation[]): Promise<number> {
    let removed = 0;
    for (const relation of relations) {
      if (this.rows.get(relation.id) === undefined) continue;
      this.rows.delete(relation.id);
      this.outbox.push(...relation.pullEvents());
      removed += 1;
    }
    return Promise.resolve(removed);
  }

  /** Every relation stored in the current tenant (for tests). */
  all(): readonly TicketRelationSnapshot[] {
    return this.rows.values();
  }
}
