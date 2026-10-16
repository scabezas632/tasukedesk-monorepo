import { Schema } from 'mongoose';
import { threadTicketsOf } from '../../application/ticket-thread-events.js';
import type { OutboxDoc, TicketSequenceEntry } from './outbox.schema.js';
import type { TenantScopedCollection } from './tenant-scoped-collection.js';
import { toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

export const TICKET_EVENT_COUNTERS_COLLECTION = 'ticket_event_counters';

/** The last number given to an event of one ticket's thread (D32). One document per tenant and ticket; ids only. */
export interface TicketEventCounterDoc {
  tenantId: Binary;
  ticketId: Binary;
  last: number;
}

export const TicketEventCounterSchema = new Schema<TicketEventCounterDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    last: { type: Number, required: true },
  },
  { collection: TICKET_EVENT_COUNTERS_COLLECTION, versionKey: false, timestamps: false },
);
TicketEventCounterSchema.index({ tenantId: 1, ticketId: 1 }, { unique: true });

/** Numbers outbox rows inside the unit of work that writes them (`AggregateWriter`). */
export interface OutboxSequencer {
  number(rows: readonly OutboxDoc[]): Promise<readonly OutboxDoc[]>;
}

/**
 * D32: the per-ticket number of every event a ticket's thread tells (`TICKET_THREAD_EVENT_TYPES`), taken when the event is recorded. Called by
 * `AggregateWriter` inside the unit of work that writes the outbox rows: one atomic `$inc` (upserted) on the counter of each (tenant, ticket), so
 *
 * - the number commits or rolls back with the event (an aborted transaction leaves no gap and no number taken twice);
 * - two transactions that number events of one ticket at once conflict on the counter, and MongoDB re-runs the loser after the winner committed: the
 *   numbers follow the order the events were recorded in, whichever API replica recorded them and whatever their ids are;
 * - the write goes to the primary, with the majority write concern of every transaction of the repository.
 *
 * The counter is behind the tenant chokepoint: the tenant is the one of the work in progress, which `AggregateWriter` has checked is every event's own.
 */
export class TicketEventSequencer implements OutboxSequencer {
  constructor(private readonly counters: TenantScopedCollection<TicketEventCounterDoc>) {}

  async number(rows: readonly OutboxDoc[]): Promise<readonly OutboxDoc[]> {
    const numbered: OutboxDoc[] = [];
    for (const row of rows) {
      const tickets = threadTicketsOf(row.type, row.payload);
      if (tickets.length === 0) {
        numbered.push(row);
        continue;
      }
      const ticketSequence: TicketSequenceEntry[] = [];
      for (const ticketId of tickets) ticketSequence.push({ ticketId: toBinary(ticketId), number: await this.next(ticketId) });
      numbered.push({ ...row, ticketSequence });
    }
    return numbered;
  }

  private async next(ticketId: string): Promise<number> {
    const counter = await this.counters.findOneAndUpdate({ ticketId: toBinary(ticketId) }, { $inc: { last: 1 } }, { upsert: true });
    if (counter === null) throw new Error('An upsert answered no ticket event counter');
    return counter.last;
  }
}
