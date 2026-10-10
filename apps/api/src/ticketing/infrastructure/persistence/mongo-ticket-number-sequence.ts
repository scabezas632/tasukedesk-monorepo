import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TicketNumberSequence } from '../../application/ports/ticket-number-sequence.js';
import { counterKey } from './ticket-counter.schema.js';
import type { TicketCounterDoc } from './ticket-counter.schema.js';

/**
 * `findOneAndUpdate` + `$inc` per prefix of a tenant (ADR-0018, ADR-0030 §5): each tenant counts its own prefixes, `TRI` included. An upsert on `_id`
 * makes the first request of a prefix safe under concurrency (the server retries the insert that lost the race). Gaps are expected: the counter is not
 * rolled back when the ticket's transaction aborts.
 */
export class MongoTicketNumberSequence implements TicketNumberSequence {
  constructor(private readonly counters: TenantScopedCollection<TicketCounterDoc>) {}

  async next(prefix: string): Promise<number> {
    // Outside the transaction the connection would otherwise hand to every operation of a unit of work: the counter never rolls back with a ticket
    // (that is the gap ADR-0018 accepts), and requests do not serialize on it.
    const counter = await this.counters.findOneAndUpdate({ _id: counterKey(this.counters.tenantId(), prefix) }, { $inc: { seq: 1 } }, { upsert: true, outsideTransaction: true });
    if (counter === null) throw new Error('The ticket counter did not answer after an upsert'); // cannot happen: a bug or a broken store
    return counter.seq;
  }
}
