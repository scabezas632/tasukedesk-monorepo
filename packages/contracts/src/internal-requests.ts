import { z } from 'zod';
import { MESSAGE_BODY_FORMATS } from './message-markdown.js';
import { MAX_TOPIC_DEPTH } from './topics.js';

const id = z.uuid();
const instant = z.iso.datetime();
/** The fixed categories of a status (ADR-0002). */
const statusCategory = z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);

/**
 * `GET /v1/products/:productId/internal-requests` (ADR-0110 §1): whether the product receives internal requests from the tickets of the other products of the
 * organization, read by every agent with a role in it and the tenant admin. Off until a PRODUCT_ADMIN turns it on. Configuration, not personal data.
 */
export const internalRequestSettingsSchema = z.object({ receivesInternalRequests: z.boolean() }).meta({ id: 'InternalRequestSettings' });
export type InternalRequestSettings = z.infer<typeof internalRequestSettingsSchema>;

/** `PUT /v1/products/:productId/internal-requests`: the PRODUCT_ADMIN turns it on or off. STRICT. The same value writes nothing. */
export const configureInternalRequestsRequestSchema = z
  .strictObject({ receivesInternalRequests: z.boolean() })
  .meta({ id: 'ConfigureInternalRequestsRequest' });
export type ConfigureInternalRequestsRequest = z.infer<typeof configureInternalRequestsRequestSchema>;

/** An ACTIVE topic of a target product: what the agent may choose for the request. By level, and by name within a level (parents before their children). */
export const internalRequestTargetTopicSchema = z
  .object({ id, name: z.string(), parentTopicId: id.nullable(), depth: z.int().min(1).max(MAX_TOPIC_DEPTH) })
  .meta({ id: 'InternalRequestTargetTopic' });
export type InternalRequestTargetTopic = z.infer<typeof internalRequestTargetTopicSchema>;

/** A product of the organization that receives internal requests: its id, its name and its active topics. Nothing about its teams or its tickets. */
export const internalRequestTargetSchema = z
  .object({ id, name: z.string(), topics: z.array(internalRequestTargetTopicSchema) })
  .meta({ id: 'InternalRequestTarget' });
export type InternalRequestTarget = z.infer<typeof internalRequestTargetSchema>;

/**
 * `GET /v1/internal-request-targets` (ADR-0110 §2): the active products of the organization that receive internal requests, by name, for any active agent, even one
 * without a role in them. Not paged: an organization has a handful of products.
 */
export const internalRequestTargetListSchema = z.object({ items: z.array(internalRequestTargetSchema) }).meta({ id: 'InternalRequestTargetList' });
export type InternalRequestTargetList = z.infer<typeof internalRequestTargetListSchema>;

/**
 * `POST /v1/tickets/:id/internal-requests` (ADR-0110 §2): an agent who reads the ticket opens a ticket in a product that receives internal requests, which then
 * depends on it. STRICT: the requester, the source, the product's team and status are the system's, and nothing of the origin ticket rides along (golden rule 7).
 * `subject` and `description` are what the agent writes for the other product; `topicId`, an ACTIVE topic of the target. PERSONAL DATA (a person typed them).
 * It answers `TicketOpened` (201): the id and the number of the new ticket.
 */
export const openInternalRequestRequestSchema = z
  .strictObject({
    targetProductId: id,
    subject: z.string().trim().normalize('NFC').min(1).max(200),
    description: z.string().min(1).max(20_000),
    topicId: id.optional(),
  })
  .meta({ id: 'OpenInternalRequestRequest' });
export type OpenInternalRequestRequest = z.infer<typeof openInternalRequestRequestSchema>;

/**
 * Who an agent of the origin side sees writing in the conversation of an internal request (ADR-0110 §5): `REQUESTER` is the origin side (the agent who wrote it,
 * by id and name; `agentId` is `null` only for a message no agent signed), `PRODUCT` an agent of the other product answering. Never a contact's address.
 */
export const internalRequestMessageAuthorSchema = z
  .object({ kind: z.enum(['REQUESTER', 'PRODUCT']), agentId: id.nullable(), displayName: z.string() })
  .meta({ id: 'InternalRequestMessageAuthor' });

/** One PUBLIC message of the dependent ticket: never an internal note of it (golden rule 2), and of the other product's replies only those that were SENT. */
export const internalRequestMessageSchema = z
  .object({ id, author: internalRequestMessageAuthorSchema, body: z.string(), bodyFormat: z.enum(MESSAGE_BODY_FORMATS), createdAt: instant })
  .meta({ id: 'InternalRequestMessage' });
export type InternalRequestMessage = z.infer<typeof internalRequestMessageSchema>;

/** The agent who talks to the other product for the origin ticket now (ADR-0110 §5): its assignee, else who opened the request. Computed on every read. */
export const internalRequestInterlocutorSchema = z.object({ agentId: id, displayName: z.string() }).meta({ id: 'InternalRequestInterlocutor' });

/**
 * A ticket of another product this ticket depends on (ADR-0110 §3-§5), as every agent who reads THIS ticket sees it, with or without a role in the other product:
 * its number, product, subject and status by category (of a discarded one, the status it had), the dates of the dependency, the interlocutor and whether the
 * caller is it (`canReply`), and the public conversation, the latest messages first cut (`earlierMessagesOmitted` says older ones were left out).
 */
export const ticketDependencySchema = z
  .object({
    ticketId: id,
    number: z.string(),
    productId: id,
    productName: z.string(),
    subject: z.string().nullable(),
    statusId: id.nullable(),
    statusCategory: statusCategory.nullable(),
    discarded: z.boolean(),
    openedBy: id,
    openedAt: instant,
    resolvedAt: instant.nullable(),
    interlocutor: internalRequestInterlocutorSchema,
    canReply: z.boolean(),
    messages: z.array(internalRequestMessageSchema),
    earlierMessagesOmitted: z.boolean(),
  })
  .meta({ id: 'TicketDependency' });
export type TicketDependency = z.infer<typeof ticketDependencySchema>;

/** `GET /v1/tickets/:id/dependencies` (ADR-0110 §7): the dependencies whose origin is the ticket, open and resolved, in the order they were opened. Not paged. */
export const ticketDependencyListSchema = z.object({ items: z.array(ticketDependencySchema) }).meta({ id: 'TicketDependencyList' });
export type TicketDependencyList = z.infer<typeof ticketDependencyListSchema>;

/**
 * `POST /v1/tickets/:id/dependencies/:dependentTicketId/messages` (ADR-0110 §5): what the interlocutor writes to the other product, added to the dependent ticket
 * as a message of its requester. STRICT: the visibility, the author and the ticket are the system's. PERSONAL DATA (a person typed it). Files are not taken.
 */
export const replyToInternalRequestRequestSchema = z.strictObject({ body: z.string().min(1).max(20_000) }).meta({ id: 'ReplyToInternalRequestRequest' });
export type ReplyToInternalRequestRequest = z.infer<typeof replyToInternalRequestRequestSchema>;

/** What the message to the other product answers (201): its id, on the dependent ticket. */
export const internalRequestMessageAddedSchema = z.object({ messageId: id }).meta({ id: 'InternalRequestMessageAdded' });
export type InternalRequestMessageAdded = z.infer<typeof internalRequestMessageAddedSchema>;

/**
 * `GET /v1/tickets/:id/dependency-origin` (ADR-0110 §2, §4): the ticket a dependent ticket was born from, as an agent who reads the dependent ticket sees it: its
 * number, its product and the interlocutor, always; `ticket` (its id, subject and status) only for whoever also reads the origin ticket, else `null`. `origin` is
 * `null` for a ticket that no internal request opened.
 */
export const ticketDependencyOriginSchema = z
  .object({
    origin: z
      .object({
        number: z.string(),
        productId: id,
        productName: z.string(),
        interlocutor: internalRequestInterlocutorSchema,
        ticket: z.object({ ticketId: id, subject: z.string().nullable(), statusId: id.nullable(), statusCategory: statusCategory.nullable(), discarded: z.boolean() }).nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'TicketDependencyOrigin' });
export type TicketDependencyOrigin = z.infer<typeof ticketDependencyOriginSchema>;
