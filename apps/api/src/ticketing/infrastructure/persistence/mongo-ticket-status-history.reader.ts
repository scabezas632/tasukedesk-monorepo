import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { MAX_STATUS_STEPS } from '../../application/ports/ticket-status-history.reader.js';
import type { TicketStatusHistoryReader } from '../../application/ports/ticket-status-history.reader.js';
import type { SlaStatusHistory, SlaStatusStep } from '../../domain/ticket-sla.js';
import type { TicketActivityDoc } from './ticket-activity.schema.js';

const STEP_OF_FACT = {
  TICKET_OPENED: 'OPENED',
  STATUS_CHANGED: 'MOVED',
  TICKET_TRIAGED: 'TRIAGED',
  TICKET_DISCARDED: 'DISCARDED',
  TICKET_RESTORED: 'RESTORED',
  TICKET_IMPORTED: 'IMPORTED',
} as const;

const toStep = (doc: TicketActivityDoc): SlaStatusStep => {
  const type = STEP_OF_FACT[doc.type as keyof typeof STEP_OF_FACT];
  if (type !== 'MOVED') return { type, at: doc.occurredAt };
  return { type, at: doc.occurredAt, from: doc.facts['fromCategory'] as StatusCategory, to: doc.facts['toCategory'] as StatusCategory };
};

/** `ticket_activity` read for its steps (ADR-0168), through the tenant chokepoint, along the index of the history's page (`ticketId, occurredAt, eventId`). */
export class MongoTicketStatusHistoryReader implements TicketStatusHistoryReader {
  constructor(private readonly lines: TenantScopedCollection<TicketActivityDoc>) {}

  async stepsOf(ticketId: string): Promise<SlaStatusHistory> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const docs = await this.lines.driver.find(
      { ticketId: toBinary(id), type: { $in: Object.keys(STEP_OF_FACT) } },
      { projection: { type: 1, occurredAt: 1, facts: 1 }, sort: { occurredAt: 1, eventId: 1 }, limit: MAX_STATUS_STEPS + 1 },
    );
    return docs.length > MAX_STATUS_STEPS ? null : docs.map(toStep);
  }
}
