import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const productRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);

/**
 * What a platform admin reads of an agent (ADR-0017): who they are, whether they are active, the platform mark, their role in each product and WHICH providers they
 * are linked at. A response schema is an allowlist (golden rule 7): the agent's e-mail (kept only to map Slack users) and the subject at a provider (opaque, possibly
 * personal) are not declared, so they never leave, whatever a use case hands over.
 */
export const agentSchema = z
  .object({
    id,
    displayName: z.string(),
    active: z.boolean(),
    platformAdmin: z.boolean(),
    memberships: z.array(z.object({ productId: id, role: productRole })),
    identities: z.array(z.object({ provider: z.string() })),
  })
  .meta({ id: 'Agent' });
export type Agent = z.infer<typeof agentSchema>;

/**
 * The filter and the page of `GET /v1/agents`: the agents that hold a role in a product, newest first, a page at a time. STRICT: a parameter nobody declared is
 * refused, not ignored.
 */
export const listAgentsQuerySchema = z.strictObject({ productId: id.optional(), limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListAgentsQuery = z.infer<typeof listAgentsQuerySchema>;

/** One page of `GET /v1/agents`: the agents, newest first, and where the next page begins (`null` when this one was the last). */
export const agentListSchema = z.object({ items: z.array(agentSchema), nextCursor: z.string().nullable() }).meta({ id: 'AgentList' });
export type AgentList = z.infer<typeof agentListSchema>;
