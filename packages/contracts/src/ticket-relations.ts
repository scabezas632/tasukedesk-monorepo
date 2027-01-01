import { z } from 'zod';
import { ticketListItemSchema } from './tickets.js';

const id = z.uuid();
const instant = z.iso.datetime();

/** ADR-0076 §1: a ticket has at most this many related tickets (`RELATION_LIMIT_REACHED` beyond it). */
export const MAX_RELATED_TICKETS = 200;

/**
 * `POST /v1/tickets/:id/related-tickets` (ADR-0076 §1): the owner help desk relates the ticket with another one of the same product. STRICT: the other ticket
 * is the only input; the product and the help desk are the tickets' own.
 */
export const relateTicketRequestSchema = z.strictObject({ relatedTicketId: id }).meta({ id: 'RelateTicketRequest' });
export type RelateTicketRequest = z.infer<typeof relateTicketRequestSchema>;

/** What a relate answers: `related` is `false` when the two tickets were related already and nothing changed (idempotent). */
export const ticketsRelatedSchema = z.object({ ticketId: id, relatedTicketId: id, related: z.boolean() }).meta({ id: 'TicketsRelated' });
export type TicketsRelated = z.infer<typeof ticketsRelatedSchema>;

/** `DELETE /v1/tickets/:id/related-tickets/:relatedTicketId`: `unrelated` is `false` when the two were not related and nothing changed (idempotent). */
export const ticketsUnrelatedSchema = z.object({ ticketId: id, relatedTicketId: id, unrelated: z.boolean() }).meta({ id: 'TicketsUnrelated' });
export type TicketsUnrelated = z.infer<typeof ticketsUnrelatedSchema>;

/**
 * One ticket related with the one asked about: what a row of the ticket list shows of it (its number, subject, status and assignee, and why it was discarded),
 * and when the two were related. Never the customer's address (golden rule 7). A CLOSED or discarded ticket stays related and is listed: the panel shows it,
 * and does not offer it for a common reply.
 */
export const relatedTicketSchema = ticketListItemSchema
  .pick({ id: true, number: true, subject: true, statusId: true, statusCategory: true, assigneeId: true, discard: true, frozenAt: true, contentWithheld: true })
  .extend({ relatedAt: instant })
  .meta({ id: 'RelatedTicket' });
export type RelatedTicket = z.infer<typeof relatedTicketSchema>;

/** `GET /v1/tickets/:id/related-tickets`: every ticket related with it directly (ADR-0076 §1: at most 200, so no pages), newest relation first. */
export const relatedTicketListSchema = z.object({ items: z.array(relatedTicketSchema) }).meta({ id: 'RelatedTicketList' });
export type RelatedTicketList = z.infer<typeof relatedTicketListSchema>;
