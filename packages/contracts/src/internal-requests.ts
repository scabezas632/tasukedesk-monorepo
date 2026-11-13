import { z } from 'zod';
import { MAX_TOPIC_DEPTH } from './topics.js';

const id = z.uuid();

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
