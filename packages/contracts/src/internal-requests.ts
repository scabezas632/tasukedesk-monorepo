import { z } from 'zod';
import { frozenMark } from './frozen-data.js';
import { MESSAGE_BODY_FORMATS } from './message-markdown.js';
import { reportPeriodQuerySchema } from './satisfaction-survey-metrics.js';
import { attachmentSchema, copiedNoteIdsSchema } from './tickets.js';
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
 * depends on it. STRICT: the requester, the source, the product's team and status are the system's. The new ticket takes copies of the origin's public
 * conversation and of the internal notes named in `noteIds` (ADR-0125 §1: at most 50, each once; none by default), never its customer as contact.
 * `subject` and `description` are what the agent writes for the other product; `topicId`, an ACTIVE topic of the target. PERSONAL DATA (a person typed them).
 * It answers `TicketOpened` (201): the id and the number of the new ticket.
 */
export const openInternalRequestRequestSchema = z
  .strictObject({
    targetProductId: id,
    subject: z.string().trim().normalize('NFC').min(1).max(200),
    description: z.string().min(1).max(20_000),
    topicId: id.optional(),
    noteIds: copiedNoteIdsSchema.optional(),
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

/**
 * One PUBLIC message of the dependent ticket: never an internal note of it (golden rule 2), and of the other product's replies only those that were SENT. Its
 * `attachments` are the files its requester reads, as the customer's view lists them (never a derived one nor one the scanner holds back), downloaded through
 * `GET /v1/tickets/:id/dependencies/:dependentTicketId/attachments/:attachmentId`; a `MARKDOWN` body shows its images in place by their ids.
 */
export const internalRequestMessageSchema = z
  .object({ id, author: internalRequestMessageAuthorSchema, body: z.string(), bodyFormat: z.enum(MESSAGE_BODY_FORMATS), createdAt: instant, attachments: z.array(attachmentSchema) })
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
    ...frozenMark,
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
 * `null` for a ticket that no internal request opened. `ended` (ADR-0154 §2, §7) is for everyone who reads the dependent ticket: how the origin ticket ended
 * (`SOLVED`, `CLOSED` or `DISCARDED`) and since when, from its state now, or `null` while it has not ended.
 */
export const ticketDependencyOriginSchema = z
  .object({
    origin: z
      .object({
        number: z.string(),
        productId: id,
        productName: z.string(),
        interlocutor: internalRequestInterlocutorSchema,
        ended: z.object({ state: z.enum(['SOLVED', 'CLOSED', 'DISCARDED']), at: instant }).nullable(),
        ticket: z.object({ ticketId: id, subject: z.string().nullable(), statusId: id.nullable(), statusCategory: statusCategory.nullable(), discarded: z.boolean(), ...frozenMark }).nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'TicketDependencyOrigin' });
export type TicketDependencyOrigin = z.infer<typeof ticketDependencyOriginSchema>;

/**
 * `GET /v1/products/:productId/internal-request-metrics` (ADR-0110 §6): the period of the satisfaction report, with its bounds (inclusive `from`, exclusive `to`,
 * at most 366 days).
 */
export const internalRequestMetricsQuerySchema = reportPeriodQuerySchema;
export type InternalRequestMetricsQuery = z.infer<typeof internalRequestMetricsQuerySchema>;

const count = z.number().int().nonnegative();

/** One destination product of the metrics: by id, with its current name (null when it no longer exists). */
export const internalRequestMetricsProductSchema = z
  .object({ productId: id, name: z.string().nullable(), ticketCount: count, waitingSeconds: count })
  .meta({ id: 'InternalRequestMetricsProduct' });

/**
 * ADR-0110 §6, for the origin product: `ticketCount` is the tickets that depended on another product in the period (a dependency open at some moment of it), and
 * `waitingSeconds` the time they had at least one open dependency, in whole seconds, clipped to the period (an open one waits until now). `byProduct` has the same
 * two figures for each destination product, counting the time with at least one open dependency to that product: a stretch waiting on two products counts in
 * both, so the sum by product may exceed the total. By waiting time, then by tickets.
 */
export const internalRequestMetricsSchema = z
  .object({ from: instant, to: instant, ticketCount: count, waitingSeconds: count, byProduct: z.array(internalRequestMetricsProductSchema) })
  .meta({
    id: 'InternalRequestMetrics',
    description:
      'The tickets of the product that depended on another product in the period and the time they waited, in total and by destination product. A stretch waiting on two products counts in both, so the sum by product may exceed the total.',
  });
export type InternalRequestMetrics = z.infer<typeof internalRequestMetricsSchema>;
