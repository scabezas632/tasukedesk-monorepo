import { MAX_STATUS_STEPS } from '../../src/ticketing/application/ports/ticket-status-history.reader.js';
import type { TicketStatusHistoryReader } from '../../src/ticketing/application/ports/ticket-status-history.reader.js';
import type { TicketActivityStore } from '../../src/ticketing/application/ports/ticket-activity.store.js';
import type { SlaStatusHistory, SlaStatusStep } from '../../src/ticketing/domain/ticket-sla.js';

/** The history port over an activity store (the in-memory one in tests): the lines of a ticket that say where it was, oldest first. */
export class InMemoryTicketStatusHistoryReader implements TicketStatusHistoryReader {
  constructor(private readonly activity: TicketActivityStore) {}

  async stepsOf(ticketId: string): Promise<SlaStatusHistory> {
    const lines = await this.activity.page({ ticketId, limit: Number.MAX_SAFE_INTEGER, escalationIds: [] });
    const steps = [...lines].reverse().flatMap<SlaStatusStep>(({ occurredAt: at, fact }) => {
      switch (fact.type) {
        case 'STATUS_CHANGED':
          return [{ type: 'MOVED', at, from: fact.fromCategory, to: fact.toCategory }];
        case 'TICKET_OPENED':
          return [{ type: 'OPENED', at }];
        case 'TICKET_TRIAGED':
          return [{ type: 'TRIAGED', at }];
        case 'TICKET_DISCARDED':
          return [{ type: 'DISCARDED', at }];
        case 'TICKET_RESTORED':
          return [{ type: 'RESTORED', at }];
        case 'TICKET_IMPORTED':
          return [{ type: 'IMPORTED', at }];
        default:
          return [];
      }
    });
    return steps.length > MAX_STATUS_STEPS ? null : steps;
  }
}
