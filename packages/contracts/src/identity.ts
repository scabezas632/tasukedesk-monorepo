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

/** The limit of every text the domain keeps of an agent (a name, an address, a subject); `apps/api/test/identity-contract-limits.spec.ts` ties it to the domain's. */
const MAX_TEXT = 255;

/**
 * `POST /v1/agents` (ADR-0017: no auto-provisioning, a platform admin creates the agent and links its identities afterwards). STRICT on purpose: the platform mark, the
 * roles and the identities are not part of registering (only the deployment seed creates a platform admin; a role is granted by a use case that bans self-grants), so a
 * key that is not declared is refused instead of being quietly ignored. The e-mail is PERSONAL DATA that only reaches the aggregate (it maps Slack users): only its
 * length is checked here, on purpose, because what an address is belongs to the domain, which answers `INVALID_AGENT_DATA`. The name is trimmed as the domain keeps it.
 */
export const registerAgentRequestSchema = z
  .strictObject({ displayName: z.string().trim().min(1).max(MAX_TEXT), email: z.string().trim().min(1).max(MAX_TEXT).optional() })
  .meta({ id: 'RegisterAgentRequest' });
export type RegisterAgentRequest = z.infer<typeof registerAgentRequestSchema>;

/** What registering answers: the id of the agent. Not the e-mail it was given. */
export const agentCreatedSchema = z.object({ id }).meta({ id: 'AgentCreated' });
export type AgentCreated = z.infer<typeof agentCreatedSchema>;

/**
 * `PUT /v1/agents/:id/roles/:productId` (ADR-0017): the role the agent holds in the product of the path: granted when it has none there, changed when it has. Only a
 * PRODUCT role: the platform mark is not one and has a route of its own. STRICT: the product is the path's, so nothing else rides along.
 */
export const grantProductRoleRequestSchema = z.strictObject({ role: productRole }).meta({ id: 'GrantProductRoleRequest' });
export type GrantProductRoleRequest = z.infer<typeof grantProductRoleRequestSchema>;

/**
 * `POST /v1/agents/:id/identities`: who the agent is at an identity provider (ADR-0016): the provider's name (the one configured for the deployment) and the subject at it,
 * which is opaque and possibly personal, so it only ever goes in and never comes out. The domain checks what a provider name is and keeps the subject as it was given.
 * STRICT: nothing else rides along (an e-mail to match by, for one).
 */
export const linkIdentityRequestSchema = z.strictObject({ provider: z.string().min(1).max(32), subject: z.string().min(1).max(MAX_TEXT) }).meta({ id: 'LinkIdentityRequest' });
export type LinkIdentityRequest = z.infer<typeof linkIdentityRequestSchema>;
