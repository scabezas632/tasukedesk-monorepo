import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TicketNumberSequence } from '../../application/ports/ticket-number-sequence.js';
import { counterKey } from './ticket-counter.schema.js';
import type { TicketCounterDoc } from './ticket-counter.schema.js';

/**
 * `findOneAndUpdate` + `$inc` per prefix of a tenant (ADR-0018, ADR-0030 §5): each tenant counts its own prefixes, `TRI` included. The server does NOT
 * retry an upsert that loses the race to insert the first counter of a prefix: the scoped filter is `{ _id, tenantId }` and the only unique index is `_id`,
 * so the loser gets a duplicate key. `next` retries it once, and the second attempt `$inc`s the winner's document. Gaps are expected: the counter is not
 * rolled back when the ticket's transaction aborts.
 */
export class MongoTicketNumberSequence implements TicketNumberSequence {
  constructor(private readonly counters: TenantScopedCollection<TicketCounterDoc>) {}

  async next(prefix: string): Promise<number> {
    // Outside the transaction the connection would otherwise hand to every operation of a unit of work: the counter never rolls back with a ticket
    // (that is the gap ADR-0018 accepts), and requests do not serialize on it.
    const increment = () => this.counters.findOneAndUpdate({ _id: counterKey(this.counters.tenantId(), prefix) }, { $inc: { seq: 1 } }, { upsert: true, outsideTransaction: true });
    let counter: TicketCounterDoc | null;
    try {
      counter = await increment();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      counter = await increment(); // the document now exists, so this matches it; a second duplicate key is a fault and propagates
    }
    if (counter === null) throw new Error('The ticket counter did not answer after an upsert'); // cannot happen: a bug or a broken store
    return counter.seq;
  }
}
