import { z } from 'zod';

const id = z.uuid();
/** The fixed priorities (ADR-0020): not configurable per product, because SLA targets are set per priority (ADR-0019). */
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
/** Where a ticket came from (docs/03). Slack is not an intake source: ADR-0033 is only a proposal. */
const source = z.enum(['WEB', 'EMAIL', 'API']);

/**
 * Payload contract of the ticketing events (outbox, ADR-0021). Strict on purpose: a message body, a contact's name or
 * address, a ticket number and the sender's `externalId` are text somebody wrote, so a key that is not listed here makes the
 * outbox mapper refuse the event (golden rule 7). Events carry ids and the closed sets above; every key the audit trail
 * keeps (an id, `priority`, `source`, `visibility`, `from`, `to`) is bounded here, which the audit contract keys gate checks.
 */
export const ticketingEventSchemas = {
  /** The first message of the ticket is `messageId`: it is not announced again as a customer message. */
  'ticketing.ticket-opened': z.strictObject({
    ticketId: id,
    productId: id,
    ownerTeamId: id,
    statusId: id,
    workflowVersion: z.number().int().min(1),
    priority,
    source,
    contactId: id,
    topicId: id.nullable(),
    messageId: id,
  }),
  'ticketing.customer-message-added': z.strictObject({ ticketId: id, productId: id, messageId: id, visibility: z.literal('PUBLIC') }),
  'ticketing.internal-note-added': z.strictObject({ ticketId: id, productId: id, messageId: id, visibility: z.literal('INTERNAL') }),
  /** `from` is the previous assignee, `null` when the ticket had none. There is no event for removing an assignee yet. */
  'ticketing.ticket-assigned': z.strictObject({ ticketId: id, productId: id, from: id.nullable(), to: id }),
} as const;
