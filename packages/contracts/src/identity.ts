import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { tasuCategorySchema } from './widget-appearance.js';

const id = z.uuid();
/** The roles of a product, from the least to the most privileged (`ProductRole`); VIEWER is the read-only one (ADR-0121). */
const productRole = z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
/** ADR-0170 §9: the roles of the academy («Dojo») in a product (`KnowledgeRole`), apart from the ones of Desk. */
const knowledgeRole = z.enum(['AUTHOR', 'EDITOR']);
const instant = z.iso.datetime();
/** The closed catalog of scopes an API key can carry (auth-and-identity); `apps/api/test/identity-contract-limits.spec.ts` ties it to the kernel's `SCOPES`. */
const apiKeyScope = z.enum(['tickets:create', 'tickets:read', 'analytics:read']);

/**
 * ADR-0102 §2.5, §8: an agent's own image, as square WebP, served by the API to the agents of its organization only. The URLs carry the version, so a client may cache
 * them for long; a new image has a new version. `null` where an avatar is answered: the initials.
 */
export const agentAvatarSchema = z
  .object({
    version: z.number().int().positive(),
    /** `GET /v1/agents/{id}/avatar?size=64&v=<version>` */
    url64: z.string(),
    /** `GET /v1/agents/{id}/avatar?size=256&v=<version>` */
    url256: z.string(),
  })
  .meta({ id: 'AgentAvatar' });
export type AgentAvatar = z.infer<typeof agentAvatarSchema>;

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
    /** ADR-0173 §9: the role «Publicador» of Shirase, of the organization. Always answered; optional only for the clients written before it. */
    bulletinPublisher: z.boolean().optional(),
    /** ADR-0191 §2: the permission «Responsable de privacidad», of the organization. Always answered; optional only for the clients written before it. */
    privacyOfficer: z.boolean().optional(),
    memberships: z.array(z.object({ productId: id, role: productRole })),
    /** ADR-0170 §9: the role in Dojo in each product. Always answered; optional in the schema only so that clients written before it keep compiling. */
    knowledgeMemberships: z.array(z.object({ productId: id, role: knowledgeRole })).optional(),
    identities: z.array(z.object({ provider: z.string() })),
    /**
     * ADR-0102 §8: the agent's image (the URLs carry its version), `null` for the initials. Always answered; optional in the schema only so that clients written before
     * it keep compiling.
     */
    avatar: agentAvatarSchema.nullable().optional(),
    /** ADR-0069 §11: when the agent's live invitation expires, `null` when none waits. Never the link value. */
    invitation: z.object({ expiresAt: instant }).nullable(),
  })
  .meta({ id: 'Agent' });
export type Agent = z.infer<typeof agentSchema>;

/**
 * The filter and the page of `GET /v1/agents`: the agents that hold a role in a product, newest first, a page at a time. `application` says in which one the role of that product
 * is held (ADR-0170 §9): `DESK`, the default, or `KNOWLEDGE` (Dojo, where a `PRODUCT_ADMIN` of Desk counts too). `BULLETINS` (Shirase, ADR-0173 §9) is who holds the role Publicador or administers the organization, and takes no `productId`. STRICT: a parameter nobody declared is refused, not ignored.
 */
export const listAgentsQuerySchema = z.strictObject({ productId: id.optional(), application: z.enum(['DESK', 'KNOWLEDGE', 'BULLETINS']).optional(), limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListAgentsQuery = z.infer<typeof listAgentsQuerySchema>;

/**
 * `POST /v1/agents/search`: a READ whose text travels in the body, never in the URL. `q` is the beginning of words of a display name; `application` alone finds who holds a
 * role in it in any product (`BULLETINS`: the people of Shirase, with no `productId`), `productId` alone who holds a role in it in any application, both a role in that product in that application. It writes nothing and answers 200
 * with the page of `GET /v1/agents`. STRICT.
 */
export const searchAgentsRequestSchema = z
  .strictObject({
    q: z.string().trim().min(1).max(100).optional(),
    application: z.enum(['DESK', 'KNOWLEDGE', 'BULLETINS']).optional(),
    productId: id.optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: pageCursorSchema,
  })
  .meta({ id: 'SearchAgentsRequest' });
export type SearchAgentsRequest = z.infer<typeof searchAgentsRequestSchema>;

/** One page of `GET /v1/agents` or of `POST /v1/agents/search`: the agents, newest first, and where the next page begins (`null` when this one was the last). */
export const agentListSchema = z.object({ items: z.array(agentSchema), nextCursor: z.string().nullable() }).meta({ id: 'AgentList' });
export type AgentList = z.infer<typeof agentListSchema>;

/**
 * What a member of a product reads of the agents of that product (ADR-0038): who they are, by id and display name, and whether they are active (a deactivated agent still
 * names the tickets it worked). NOT `agentSchema`: that one carries administration data (roles in every product, the platform mark, the providers it is linked at), which is
 * not for a colleague. A response schema is an allowlist, so nothing else leaves, whatever a use case hands over.
 */
export const productAgentSchema = z
  .object({
    id,
    displayName: z.string(),
    active: z.boolean(),
    /**
     * ADR-0102 §8: the agent's image (the URLs carry its version), `null` for the initials. Always answered; optional in the schema only so that clients written before
     * it keep compiling.
     */
    avatar: agentAvatarSchema.nullable().optional(),
    /**
     * ADR-0121 §4, §5: whether the agent may be offered as an assignee of the product's tickets: active and with at least `AGENT` in THIS product (never a VIEWER).
     * Always answered; optional in the schema only so that clients written before it keep compiling.
     */
    assignable: z.boolean().optional(),
  })
  .meta({ id: 'ProductAgent' });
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

/** `PUT /v1/agents/:id/knowledge-roles/:productId` (ADR-0170 §9): the role the person holds in Dojo in the product of the path. It never changes their role in Desk. STRICT, as above. */
export const grantKnowledgeRoleRequestSchema = z.strictObject({ role: knowledgeRole }).meta({ id: 'GrantKnowledgeRoleRequest' });
export type GrantKnowledgeRoleRequest = z.infer<typeof grantKnowledgeRoleRequestSchema>;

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

/**
 * `POST /v1/me/personal-access-tokens` (ADR-0131 §3, §8): what the token is for (free text, trimmed as the domain keeps it) and how long it lives: 30, 90 or 365 days, or `null`
 * for no expiry; absent is 90 days, decided by the use case. STRICT on purpose: what the token looks like (its prefix and its secret) is the system's, and a token is revoked,
 * never edited.
 */
export const createPersonalAccessTokenRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).optional(),
  })
  .meta({ id: 'CreatePersonalAccessTokenRequest' });
export type CreatePersonalAccessTokenRequest = z.infer<typeof createPersonalAccessTokenRequestSchema>;

/**
 * What creating a token answers: its id, the plaintext token (`tsp_<prefix>_<secret>`), which exists ONLY in this response (only its hash is stored, it is never listed, audited
 * or logged), its non-secret prefix and when it expires (`null`: never). A lost token is revoked and replaced (golden rule 10).
 */
export const personalAccessTokenCreatedSchema = z.object({ id, token: z.string(), prefix: z.string(), expiresAt: instant.nullable() }).meta({ id: 'PersonalAccessTokenCreated' });
export type PersonalAccessTokenCreated = z.infer<typeof personalAccessTokenCreatedSchema>;

/**
 * What an agent reads of one of its own personal access tokens (ADR-0131 §4): the name it gave, the non-secret `prefix`, when it was created, when it expires (`null`: never),
 * when it was last used (a minute's resolution) and when it was revoked (`null` while it is not). A response schema is an allowlist: the secret and its hash are not declared.
 */
export const personalAccessTokenSchema = z
  .object({ id, name: z.string(), prefix: z.string(), createdAt: instant, expiresAt: instant.nullable(), lastUsedAt: instant.nullable(), revokedAt: instant.nullable() })
  .meta({ id: 'PersonalAccessToken' });
export type PersonalAccessToken = z.infer<typeof personalAccessTokenSchema>;

/** The page of `GET /v1/me/personal-access-tokens`. STRICT: an agent only ever lists its own tokens. */
export const listMyPersonalAccessTokensQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListMyPersonalAccessTokensQuery = z.infer<typeof listMyPersonalAccessTokensQuerySchema>;

/**
 * One page of `GET /v1/me/personal-access-tokens`: the own tokens, newest first (revoked and expired ones included), where the next page begins and whether the organization
 * lets its agents create tokens now (`enabled`: the list works with the switch off so people can clean up, but creating answers 409).
 */
export const myPersonalAccessTokenListSchema = z
  .object({ enabled: z.boolean(), items: z.array(personalAccessTokenSchema), nextCursor: z.string().nullable() })
  .meta({ id: 'MyPersonalAccessTokenList' });
export type MyPersonalAccessTokenList = z.infer<typeof myPersonalAccessTokenListSchema>;

/** What the organization's administrator reads of the token of any agent (ADR-0131 §4): the same as its owner, plus whose it is. Never a secret. */
export const adminPersonalAccessTokenSchema = personalAccessTokenSchema.extend({ agentId: id }).meta({ id: 'AdminPersonalAccessToken' });
export type AdminPersonalAccessToken = z.infer<typeof adminPersonalAccessTokenSchema>;

/** The filter and the page of `GET /v1/personal-access-tokens`: every token of the organization, or those of one agent, newest first. STRICT. */
export const listPersonalAccessTokensQuerySchema = z.strictObject({ agentId: id.optional(), limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListPersonalAccessTokensQuery = z.infer<typeof listPersonalAccessTokensQuerySchema>;

/** One page of `GET /v1/personal-access-tokens`. */
export const adminPersonalAccessTokenListSchema = z.object({ items: z.array(adminPersonalAccessTokenSchema), nextCursor: z.string().nullable() }).meta({ id: 'AdminPersonalAccessTokenList' });
export type AdminPersonalAccessTokenList = z.infer<typeof adminPersonalAccessTokenListSchema>;

/** The organization of the agent at `GET /v1/me` (Q7 of ADR-0030): told to agents only, never to customers. */
export const meTenantSchema = z
  .object({
    id,
    /** The subdomain label of the organization's panel (ADR-0030 §7). */
    slug: z.string(),
    name: z.string(),
    /** ADR-0185 §3: the Tasu its panel shows. Always answered; optional in the schema only so that clients written before it keep compiling. */
    tasuCategory: tasuCategorySchema.optional(),
  })
  .meta({ id: 'MeTenant' });
export type MeTenant = z.infer<typeof meTenantSchema>;

/** ADR-0102 §5.2: the fixed values of the preferences. */
export const AGENT_THEMES = ['system', 'light', 'dark'] as const;
export const PANEL_LOCALES = ['es', 'en'] as const;
export const INBOX_DENSITIES = ['comfortable', 'compact'] as const;
export const INBOX_LAYOUTS = ['table', 'kanban'] as const;
/** ADR-0139 §1: how the SLA badge writes the due moment. */
export const SLA_TIME_FORMATS = ['relative', 'dateTime', 'auto', 'both'] as const;

/**
 * ADR-0102 §5, §6: the agent's own preferences, kept on the agent so they follow the person. `null` for the language, the time zone and the initial view: not chosen
 * (the panel uses the browser's language and zone, and the default inbox). `notifications`: per kind of notice and channel, `false` where the agent chose not to be
 * ALSO alerted (the bell keeps every notice, §6.3); only the choices that differ from the default are listed.
 */
export const agentPreferencesSchema = z
  .object({
    theme: z.enum(AGENT_THEMES),
    locale: z.enum(PANEL_LOCALES).nullable(),
    timeZone: z.string().nullable(),
    inboxDensity: z.enum(INBOX_DENSITIES),
    inboxLayout: z.enum(INBOX_LAYOUTS),
    initialView: z.string().nullable(),
    /** ADR-0139: how the SLA badge writes the due moment (`relative`: «Vence en 3 d 4 h»; `dateTime`: «Vence el 15-10-2026 14:30»; `auto`: the first under 24 h, else the second; `both`). Display only. */
    slaTimeFormat: z.enum(SLA_TIME_FORMATS),
    notifications: z.record(z.string(), z.record(z.string(), z.boolean())),
  })
  .meta({ id: 'AgentPreferences' });
export type AgentPreferences = z.infer<typeof agentPreferencesSchema>;

/**
 * `PATCH /v1/me/preferences` (ADR-0102 §5.5): a partial merge, only the keys given change. STRICT. Every value is checked again by the API: an unknown one is refused
 * with 422 `INVALID_AGENT_PREFERENCES` naming the field (and, for notifications, a reason: `UNKNOWN_NOTIFICATION_KIND`, `UNAVAILABLE_NOTIFICATION_CHANNEL`,
 * `UNSILENCEABLE_NOTIFICATION`), never dropped in silence. The `PANEL` and `SLACK` channels can be chosen (ADR-0140 §3: `SLACK` starts off for every kind, and
 * `SLA_BREACHED` and `TICKET_ASSIGNED` are unsilenceable only on `PANEL`); `EMAIL` is refused until it has a notifier.
 */
export const updateAgentPreferencesRequestSchema = z
  .strictObject({
    theme: z.enum(AGENT_THEMES).optional(),
    locale: z.enum(PANEL_LOCALES).nullable().optional(),
    /** An IANA zone (`America/Santiago`). */
    timeZone: z.string().min(1).max(64).nullable().optional(),
    inboxDensity: z.enum(INBOX_DENSITIES).optional(),
    inboxLayout: z.enum(INBOX_LAYOUTS).optional(),
    initialView: z.string().min(1).max(128).nullable().optional(),
    slaTimeFormat: z.enum(SLA_TIME_FORMATS).optional(),
    /** A partial merge too: per kind, per channel, `true` (the default) or `false`. */
    notifications: z.record(z.string().min(1).max(64), z.record(z.string().min(1).max(16), z.boolean())).optional(),
  })
  .meta({ id: 'UpdateAgentPreferencesRequest' });
export type UpdateAgentPreferencesRequest = z.infer<typeof updateAgentPreferencesRequestSchema>;

/** A linked identity on the profile (ADR-0102 §4.2): the provider and its kind, never the subject. */
export const agentProfileIdentitySchema = z
  .object({
    /** The provider's slug: what `DELETE /v1/me/identities/{provider}` names. */
    provider: z.string(),
    /** `null` (and `kind` too) for a provider deleted since: that identity can never sign in again. */
    providerDisplayName: z.string().nullable(),
    kind: z.string().nullable().meta({ 'x-extensible-enum': ['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE'] }),
    /** §4.3: where the account is managed at that provider (password, MFA), when it has one. */
    accountManagementUrl: z.string().nullable(),
    /** The identity this session signed in with: it cannot be unlinked. */
    current: z.boolean(),
    /**
     * §4.2: when a panel session was last opened with this identity (a refresh, the token exchange and a link do not count); `null` when none was recorded. Always
     * answered; optional in the schema only so that clients written before it keep compiling, and a panel reading an older API treats it as `null`.
     */
    lastSignInAt: instant.nullable().optional(),
  })
  .meta({ id: 'AgentProfileIdentity' });

/**
 * `GET /v1/me/profile` (ADR-0102 §1, §8): what the profile page needs, for the agent itself. The e-mail is read here only (never in `GET /v1/me`, events or logs).
 * `displayNameProvider`: the provider whose sign-in sets the name (§3.1), `null` when none syncs it (§3.3).
 */
export const agentProfileSchema = z
  .object({
    id,
    displayName: z.string(),
    displayNameProvider: z.string().nullable(),
    email: z.string().nullable(),
    avatar: agentAvatarSchema.nullable(),
    preferences: agentPreferencesSchema,
    identities: z.array(agentProfileIdentitySchema),
  })
  .meta({ id: 'AgentProfile' });
export type AgentProfile = z.infer<typeof agentProfileSchema>;

/**
 * `POST /v1/me/identities/link` (ADR-0102 §4.4): starts linking an identity of another provider of the organization to the agent of the session, through the code flow
 * of ADR-0046 §3 with the account chooser. Answers where to send the browser (`OidcAuthorization`). STRICT.
 */
export const startIdentityLinkRequestSchema = z
  .strictObject({
    provider: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    /** One of the provider's registered redirect URIs, exactly: the panel's page that finishes the link. */
    redirectUri: z.string().min(1).max(2048),
  })
  .meta({ id: 'StartIdentityLinkRequest' });
export type StartIdentityLinkRequest = z.infer<typeof startIdentityLinkRequestSchema>;

/** `POST /v1/me/identities/link/callback`: what the provider sent the browser back with. Single use; only the agent that started the link completes it. STRICT. */
export const completeIdentityLinkRequestSchema = z
  .strictObject({ state: z.string().min(1).max(512), code: z.string().min(1).max(4096) })
  .meta({ id: 'CompleteIdentityLinkRequest' });
export type CompleteIdentityLinkRequest = z.infer<typeof completeIdentityLinkRequestSchema>;

/**
 * Why a TENANT_ADMIN removed another agent's image (ADR-0102 §2.10): a closed set, never text typed by a person (golden rule 7). Clients must tolerate new values.
 * Inlined where it is used (no component of its own), so the SDK keeps the `RemoveAgentAvatarRequestReason` it already exports.
 */
export const avatarRemovalReasonSchema = z.enum(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER']);
export type AvatarRemovalReason = z.infer<typeof avatarRemovalReasonSchema>;

/**
 * `DELETE /v1/agents/{id}/avatar` (ADR-0102 §2.10): a TENANT_ADMIN removes another agent's image, with a reason of a closed set that goes into the audit and reaches
 * the agent as an `AGENT_AVATAR_REMOVED` account notice. STRICT.
 */
export const removeAgentAvatarRequestSchema = z
  .strictObject({ reason: avatarRemovalReasonSchema })
  .meta({ id: 'RemoveAgentAvatarRequest' });
export type RemoveAgentAvatarRequest = z.infer<typeof removeAgentAvatarRequestSchema>;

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
    /** ADR-0173 §9: the role «Publicador» of Shirase, of the organization. Always answered; optional only for the clients written before it. */
    bulletinPublisher: z.boolean().optional(),
    /** ADR-0191 §2: the permission «Responsable de privacidad», of the organization. Always answered; optional only for the clients written before it. */
    privacyOfficer: z.boolean().optional(),
    active: z.boolean(),
    memberships: z.array(z.object({ productId: id, role: productRole })),
    /** ADR-0170 §9: their role in Dojo in each product. Always answered; optional in the schema only so that clients written before it keep compiling. */
    knowledgeMemberships: z.array(z.object({ productId: id, role: knowledgeRole })).optional(),
    teamIds: z.array(id),
    tenant: meTenantSchema,
    /** ADR-0102 §8: always answered; optional in the schema only so that clients written before it keep compiling. */
    avatar: agentAvatarSchema.nullable().optional(),
    preferences: agentPreferencesSchema.optional(),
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
 * ADR-0116 §9: what a customer of a group's widget (`group-key`) reads of themselves at `GET /v1/me`: who they are and the group of their token, never a product
 * of it. The same `kind` as a product's customer; the `groupId` in place of the `productId` tells them apart, so a client written before it never meets it.
 */
export const groupContactMeSchema = z
  .object({
    kind: z.literal('CONTACT'),
    id,
    displayName: z.string(),
    groupId: id,
  })
  .meta({ id: 'GroupContactMe' });
export type GroupContactMe = z.infer<typeof groupContactMeSchema>;

/**
 * `GET /v1/me` (ADR-0016): who is calling, told apart by `kind`: an agent (a Tasuke access token) or a customer (the token their product signed and its `product-key`, or
 * their group's and its `group-key`, ADR-0116 §9: then by `groupId`). A route of its own and not a widening of another one, so nothing that exists changes. An API key is
 * neither: it is a 401. An exclusive union (`oneOf`), not a discriminated one: both customers are `CONTACT`, and exactly one shape matches.
 */
export const meSchema = z.xor([agentMeSchema, contactMeSchema, groupContactMeSchema]).meta({ id: 'Me' });
export type Me = z.infer<typeof meSchema>;
