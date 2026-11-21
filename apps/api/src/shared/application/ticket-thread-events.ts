/**
 * The events a ticket's thread tells (docs/06, ADR-0054 §8, SP-18, ADR-0056 §3), from the three aggregates that record them: Ticket, Message and
 * Escalation. D32: each one gets the next number of every ticket it concerns when it is recorded, in the same unit of work (`TicketEventSequencer`), so
 * the thread can follow the order the events were recorded in, whichever API replica recorded them. The Slack thread consumer handles exactly these types
 * (a test holds both lists together): a number that no consumer acknowledged would hold the thread back until the bounded wait ends.
 */
export const TICKET_THREAD_EVENT_TYPES: readonly string[] = [
  'ticketing.ticket-opened',
  'ticketing.ticket-triaged',
  'ticketing.ticket-assigned',
  'ticketing.ticket-status-changed',
  'ticketing.ticket-reopened',
  'ticketing.ticket-discarded',
  'ticketing.customer-message-added',
  'ticketing.internal-note-added',
  'ticketing.reply-delivered',
  // ADR-0118 §12: the thread edits its parents (never posts), in the thread's order like every fact of the ticket.
  'ticketing.ticket-custom-fields-changed',
  'escalations.escalation-opened',
  'escalations.escalation-taken',
  'escalations.escalation-assigned',
  'escalations.information-requested',
  'escalations.information-provided',
  'escalations.escalation-redirected',
  'escalations.escalation-resolved',
  'escalations.escalation-returned',
  'escalations.escalation-released',
  'escalations.note-added',
  // ADR-0067 §8: facts of the one ticket they name; the Slack thread acknowledges their number and shows nothing yet (ADR-0066 §7).
  'escalations.ticket-linked',
  'escalations.ticket-unlinked',
];

const THREAD_EVENTS = new Set(TICKET_THREAD_EVENT_TYPES);

/**
 * The tickets whose threads an event tells, once each: `ticketId` for the events of a ticket and its messages, `ticketIds` for those of an escalation
 * (linked to one ticket or more). None for any other event. The payload is the one its contract already validated.
 */
export function threadTicketsOf(type: string, payload: Readonly<Record<string, unknown>>): readonly string[] {
  if (!THREAD_EVENTS.has(type)) return [];
  const { ticketId, ticketIds } = payload;
  const all = Array.isArray(ticketIds) ? ticketIds : [ticketId];
  return [...new Set(all.filter((id): id is string => typeof id === 'string'))];
}
