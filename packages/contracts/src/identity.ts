import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const productRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
const instant = z.iso.datetime();
/** The closed catalog of scopes an API key can carry (auth-and-identity); `apps/api/test/identity-contract-limits.spec.ts` ties it to the kernel's `SCOPES`. */
const apiKeyScope = z.enum(['tickets:create', 'tickets:read', 'analytics:read']);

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
    /** ADR-0069 §11: when the agent's live invitation expires, `null` when none waits. Never the link value. */
    invitation: z.object({ expiresAt: instant }).nullable(),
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

/**
 * What a member of a product reads of the agents of that product (ADR-0038): who they are, by id and display name, and whether they are active (a deactivated agent still
 * names the tickets it worked). NOT `agentSchema`: that one carries administration data (roles in every product, the platform mark, the providers it is linked at), which is
 * not for a colleague. A response schema is an allowlist, so nothing else leaves, whatever a use case hands over.
 */
export const productAgentSchema = z.object({ id, displayName: z.string(), active: z.boolean() }).meta({ id: 'ProductAgent' });
export type ProductAgent = z.infer<typeof productAgentSchema>;

/** The page of `GET /v1/products/:productId/agents`: the product is the path's, so only the page is asked for. STRICT: a parameter nobody declared is refused. */
export const listProductAgentsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListProductAgentsQuery = z.infer<typeof listProductAgentsQuerySchema>;

/** One page of `GET /v1/products/:productId/agents`: the agents, newest first, and where the next page begins (`null` when this one was the last). */
export const productAgentListSchema = z.object({ items: z.array(productAgentSchema), nextCursor: z.string().nullable() }).meta({ id: 'ProductAgentList' });
export type ProductAgentList = z.infer<typeof productAgentListSchema>;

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

/**
 * `POST /v1/agents/:id/invitations` (ADR-0069): the code-flow provider the invitation is bound to, by its name (slug), as a link names it. STRICT: nothing else rides along.
 */
export const issueAgentInvitationRequestSchema = z.strictObject({ provider: z.string().min(1).max(32) }).meta({ id: 'IssueAgentInvitationRequest' });
export type IssueAgentInvitationRequest = z.infer<typeof issueAgentInvitationRequestSchema>;

/**
 * The answer of the issue, the ONLY time the link value leaves Tasuke (ADR-0069 §3): the client builds `<panel origin>/invitation#<invitation>` and shows it once. Only its
 * SHA-256 is kept, so it cannot be read again: a lost link is replaced by issuing another.
 */
export const agentInvitationIssuedSchema = z.object({ invitation: z.string(), expiresAt: instant }).meta({ id: 'AgentInvitationIssued' });
export type AgentInvitationIssued = z.infer<typeof agentInvitationIssuedSchema>;

/**
 * What a platform admin reads of an API key (ADR-0016, golden rule 10): which product it is for, what it is for (the label), its scopes, the non-secret `prefix` that
 * identifies it, who created it and when, when it was last used (a minute's resolution) and when it was revoked, `null` while it is not. A response schema is an
 * allowlist: the secret, its hash and the plaintext key are not declared, so they never leave, whatever a use case hands over.
 */
export const apiKeySchema = z
  .object({
    id,
    productId: id,
    label: z.string(),
    scopes: z.array(apiKeyScope),
    prefix: z.string(),
    createdBy: id,
    createdAt: instant,
    lastUsedAt: instant.nullable(),
    revokedAt: instant.nullable(),
  })
  .meta({ id: 'ApiKey' });
export type ApiKey = z.infer<typeof apiKeySchema>;

/** The filter and the page of `GET /v1/api-keys`: the keys of a product, newest first, a page at a time. STRICT: a parameter nobody declared is refused, not ignored. */
export const listApiKeysQuerySchema = z.strictObject({ productId: id.optional(), limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;

/** One page of `GET /v1/api-keys`: the keys, newest first, and where the next page begins (`null` when this one was the last). */
export const apiKeyListSchema = z.object({ items: z.array(apiKeySchema), nextCursor: z.string().nullable() }).meta({ id: 'ApiKeyList' });
export type ApiKeyList = z.infer<typeof apiKeyListSchema>;

/**
 * `POST /v1/api-keys` (ADR-0016, ADR-0017): a key of ONE product, with one to three different scopes of the closed catalog. STRICT on purpose: what the key looks like (its prefix and its
 * secret) is the system's, so a client cannot choose it, and a key is revoked, never edited, so nothing else rides along (an expiry, for one). The label is free text a platform
 * admin chooses (what the key is for): trimmed as the domain keeps it, and the length tied to the domain's by a test.
 */
export const createApiKeyRequestSchema = z
  .strictObject({
    productId: id,
    label: z.string().trim().min(1).max(100),
    // A scope listed twice is a wrong request, not one to tidy: the domain refuses it too. (No JSON Schema keyword is emitted for this refinement.)
    scopes: z
      .array(apiKeyScope)
      .min(1)
      .max(apiKeyScope.options.length)
      .refine((scopes) => new Set(scopes).size === scopes.length, { message: 'scopes must not repeat' }),
  })
  .meta({ id: 'CreateApiKeyRequest' });
export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;

/**
 * What creating a key answers: its id and the plaintext key (`tsk_<prefix>_<secret>`), which exists ONLY in this response: it is stored nowhere (only its hash is), it is not
 * listed afterwards, and it is never logged or audited. Whoever creates the key has to keep it; a lost key is revoked and replaced (golden rule 10).
 */
export const apiKeyCreatedSchema = z.object({ id, key: z.string() }).meta({ id: 'ApiKeyCreated' });
export type ApiKeyCreated = z.infer<typeof apiKeyCreatedSchema>;

/** The organization of the agent at `GET /v1/me` (Q7 of ADR-0030): told to agents only, never to customers. */
export const meTenantSchema = z
  .object({
    id,
    /** The subdomain label of the organization's panel (ADR-0030 §7). */
    slug: z.string(),
    name: z.string(),
  })
  .meta({ id: 'MeTenant' });
export type MeTenant = z.infer<typeof meTenantSchema>;

/**
 * What an AGENT reads of themselves at `GET /v1/me`: who they are, whether they are active, the platform mark, their role in each product, the teams they belong to and
 * their organization.
 * All of it is what Tasuke Desk holds (golden rule 9), loaded for this request: never read from the token. No e-mail: the schema is an allowlist (golden rule 7).
 */
export const agentMeSchema = z
  .object({
    kind: z.literal('AGENT'),
    id,
    displayName: z.string(),
    platformAdmin: z.boolean(),
    active: z.boolean(),
    memberships: z.array(z.object({ productId: id, role: productRole })),
    teamIds: z.array(id),
    tenant: meTenantSchema,
  })
  .meta({ id: 'AgentMe' });
export type AgentMe = z.infer<typeof agentMeSchema>;

/**
 * What a CUSTOMER reads of themselves at `GET /v1/me`: who they are (the contact their product's token resolved to) and the product of that token. Nothing else: no e-mail, no
 * company, no tickets (golden rule 7).
 */
export const contactMeSchema = z
  .object({
    kind: z.literal('CONTACT'),
    id,
    displayName: z.string(),
    productId: id,
  })
  .meta({ id: 'ContactMe' });
export type ContactMe = z.infer<typeof contactMeSchema>;

/**
 * `GET /v1/me` (ADR-0016): who is calling, told apart by `kind`: an agent (a Tasuke access token) or a customer (the token their product signed and its `product-key`). A route
 * of its own and not a widening of another one, so nothing that exists changes. An API key is neither: it is a 401.
 */
export const meSchema = z.discriminatedUnion('kind', [agentMeSchema, contactMeSchema]).meta({ id: 'Me' });
export type Me = z.infer<typeof meSchema>;
