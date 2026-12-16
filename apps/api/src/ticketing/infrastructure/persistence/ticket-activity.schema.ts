import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const TICKET_ACTIVITY_COLLECTION = 'ticket_activity';

/**
 * One line of one ticket's history (ADR-0067 §6): a projection of an outbox event. The ticket, the event and the escalation are BSON UUIDs (the escalation
 * is the visibility filter of the read); `facts` holds the rest of the fact as its contract names it: ids as text, codes, closed sets and numbers, never a word
 * somebody wrote nor a customer's address (golden rules 2 and 7). `_id` is the store's own: the key of a line is its ticket and its event.
 */
export interface TicketActivityDoc {
  tenantId: Binary;
  ticketId: Binary;
  eventId: Binary;
  type: string;
  occurredAt: Date;
  actor: { type: string; id: string | null; viaMcpClient?: string };
  escalationId: Binary | null;
  facts: Record<string, string | number | null>;
}

const ActorSchema = new Schema({ type: { type: String, required: true }, id: { type: String, default: null }, viaMcpClient: { type: String, required: false, default: undefined } }, { _id: false });

export const TicketActivitySchema = new Schema<TicketActivityDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    eventId: { type: Schema.Types.UUID, required: true },
    type: { type: String, required: true },
    occurredAt: { type: Date, required: true },
    actor: { type: ActorSchema, required: true },
    escalationId: { type: Schema.Types.UUID, default: null },
    facts: { type: Schema.Types.Mixed, required: true },
  },
  { collection: TICKET_ACTIVITY_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// One line per ticket and event: the key of the idempotent upsert, next to the inbox of the projection (at-least-once delivery).
TicketActivitySchema.index({ tenantId: 1, ticketId: 1, eventId: 1 }, { unique: true });
// The history of a ticket, newest first (ADR-0067 §6): the keyset page on (occurredAt, eventId). Retention: the ticket's (no TTL).
TicketActivitySchema.index({ tenantId: 1, ticketId: 1, occurredAt: -1, eventId: -1 });
