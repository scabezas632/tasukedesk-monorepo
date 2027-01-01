import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { messageBodyFormatSchema, messageTableSchema, ticketOriginLinkSchema } from './tickets.js';

const id = z.uuid();

const instant = z.iso.datetime();
const priority = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
/** The sources of a ticket (`ticketing-events`); an internal request (ADR-0110) always has a product, so it is never in triage, but the set stays the same. */
const source = z.enum(['WEB', 'EMAIL', 'API', 'INTERNAL']);
const subject = z.string().min(1).max(200);
const excerpt = z.string().max(140);
/** What the triage team reads of the requester: never an address (golden rule 7). */
const requester = z.object({ contactId: id, displayName: z.string(), companyId: id.nullable() });

/**
 * `GET /v1/triage` (ADR-0018, ADR-0051): what the panel asks of triage for any agent. Whether this agent works the queue (an agent with at least one team), and how many
 * tickets wait (`null` for anybody who does not work it).
 */
export const triageSummarySchema = z.object({ member: z.boolean(), pending: z.number().int().min(0).nullable() }).meta({ id: 'TriageSummary' });
export type TriageSummary = z.infer<typeof triageSummarySchema>;

/** `GET /v1/triage/tickets`: a page of the queue. The size and the cursor of a list (1 to 100, 25 by default). STRICT: the queue has no filters. */
export const listTriageTicketsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListTriageTicketsQuery = z.infer<typeof listTriageTicketsQuerySchema>;

/** A ticket waiting in triage: no product, owner team, status or assignee yet. */
export const triageTicketListItemSchema = z
  .object({ id, number: z.string(), priority, source, contact: requester, createdAt: instant, lastMessageAt: instant, messageCount: z.number().int().min(0), subject: subject.nullable(), excerpt, ...frozenMark })
  .meta({ id: 'TriageTicketListItem' });
export type TriageTicketListItem = z.infer<typeof triageTicketListItemSchema>;

/** The queue in the `triage` order (URGENT first, then the longest wait), a page at a time. */
export const triageTicketListSchema = z.object({ items: z.array(triageTicketListItemSchema), nextCursor: z.string().nullable() }).meta({ id: 'TriageTicketList' });
export type TriageTicketList = z.infer<typeof triageTicketListSchema>;

/**
 * `GET /v1/triage/tickets/:id`: what an agent who works triage reads of a ticket without a product, to decide where it goes. `version` is the version of the ticket the
 * classification may name (`expectedVersion`), so a ticket that changed meanwhile is not classified on what was read before.
 */
export const triageTicketViewSchema = z
  .object({
    id,
    number: z.string(),
    version: z.number().int().min(0),
    priority,
    source,
    contact: requester,
    createdAt: instant,
    lastMessageAt: instant,
    messageCount: z.number().int().min(0),
    subject: subject.nullable(),
    originalSubject: subject.nullable(),
    excerpt,
    /** Why and when it was discarded from triage (ADR-0024), `null` while it waits in the queue. */
    discard: z.object({ reason: z.enum(['SPAM', 'AUTOMATED', 'NOT_SUPPORT']), discardedAt: instant }).nullable(),
    /** ADR-0115 §4: the ticket of an inactive product the e-mail answered («Respuesta a IBU-1042»), its id only for whoever reads it; absent otherwise. */
    origin: ticketOriginLinkSchema.optional(),
    ...frozenMark,
    messages: z.array(
      z.object({
        id,
        visibility: z.enum(['PUBLIC', 'INTERNAL']),
        author: z.object({ type: z.enum(['CONTACT', 'AGENT']), id }),
        body: z.string(),
        bodyFormat: messageBodyFormatSchema,
        /** ADR-0137 §6: where the data tables of an e-mail stand, so that triage draws them in columns too; optional like those of a ticket message. */
        tables: z.array(messageTableSchema).optional(),
        createdAt: instant,
      }),
    ),
  })
  .meta({ id: 'TriageTicketView' });
export type TriageTicketView = z.infer<typeof triageTicketViewSchema>;

/** `GET /v1/triage/products`: the products a ticket in triage can go to (the ones that take tickets), by name. */
export const triageProductListSchema = z.object({ items: z.array(z.object({ id, name: z.string(), prefix: z.string() })) }).meta({ id: 'TriageProductList' });
export type TriageProductList = z.infer<typeof triageProductListSchema>;

/**
 * `POST /v1/triage/tickets/:id/classification` (ADR-0018, `TriageTicket`): the product a ticket in triage goes to. `expectedVersion` is the `version` of the ticket the
 * agent read; a ticket that changed since is refused (409 `CONCURRENT_MODIFICATION`). STRICT.
 */
export const triageTicketRequestSchema = z.strictObject({ productId: id, expectedVersion: z.number().int().min(0).optional() }).meta({ id: 'TriageTicketRequest' });
export type TriageTicketRequest = z.infer<typeof triageTicketRequestSchema>;

/** Where the ticket went: its product, the help desk that owns it from now on and the NEW status it starts in. Its `TRI-` number does not change. */
export const triagedTicketSchema = z
  .object({ id, productId: id, ownerTeamId: id, statusId: id, statusCategory: z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']) })
  .meta({ id: 'TriagedTicket' });
export type TriagedTicket = z.infer<typeof triagedTicketSchema>;
