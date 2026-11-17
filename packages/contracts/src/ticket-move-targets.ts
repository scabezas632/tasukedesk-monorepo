import { z } from 'zod';
import { MAX_TOPIC_DEPTH } from './topics.js';

const id = z.uuid();

/** An ACTIVE topic of a destination: what the agent may choose for the new ticket. By level, and by name within a level (parents before their children). */
export const ticketMoveTargetTopicSchema = z
  .object({ id, name: z.string(), parentTopicId: id.nullable(), depth: z.int().min(1).max(MAX_TOPIC_DEPTH) })
  .meta({ id: 'TicketMoveTargetTopic' });
export type TicketMoveTargetTopic = z.infer<typeof ticketMoveTargetTopicSchema>;

/** A product of the organization that takes tickets: its id, its name and its active topics. Nothing about its teams or its tickets. */
export const ticketMoveTargetSchema = z.object({ id, name: z.string(), topics: z.array(ticketMoveTargetTopicSchema) }).meta({ id: 'TicketMoveTarget' });
export type TicketMoveTarget = z.infer<typeof ticketMoveTargetSchema>;

/**
 * `GET /v1/ticket-move-targets` (ADR-0095 section 2): the products of the organization that take tickets, by name, for any active agent, even one without a role in
 * them (the mover needs none in the destination). The ticket's own product is listed too: the client leaves it out. Not paged: an organization has a handful of
 * products.
 */
export const ticketMoveTargetListSchema = z.object({ items: z.array(ticketMoveTargetSchema) }).meta({ id: 'TicketMoveTargetList' });
export type TicketMoveTargetList = z.infer<typeof ticketMoveTargetListSchema>;

/**
 * The query of `GET /v1/ticket-move-targets` (ADR-0116 §13): with the `groupId` of a ticket that entered through a product group, only the products that are
 * members of that group now; without it, every product that takes tickets.
 */
export const ticketMoveTargetsQuerySchema = z.strictObject({ groupId: id.optional() }); // no component of its own: the document expands the properties of a query schema into the parameters
export type TicketMoveTargetsQuery = z.infer<typeof ticketMoveTargetsQuerySchema>;
