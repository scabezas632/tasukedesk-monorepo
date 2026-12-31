import { z } from 'zod';

const agentId = z.uuid();
const productRole = z.enum(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
/** ADR-0170 §9: the roles of the academy («Dojo») in a product, apart from the ones of Desk. */
const knowledgeRole = z.enum(['AUTHOR', 'EDITOR']);
/** An identity provider name (a slug). The subject at the provider and the e-mail are never in an event. */
const provider = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const providerId = z.uuid();
/** The fields of a provider an update names (never their values: a URL is configuration, and may name an internal host). */
const providerField = z.enum([
  'displayName', 'issuer', 'jwksUri', 'ssoUrl', 'requireJti', 'maxTokenAgeSeconds',
  'clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris', 'allowedDomains', 'jit', 'authorizationEndpoint', 'tokenEndpoint',
  'accountManagementUrl',
]);
const knownProviderField = (name: string): name is z.infer<typeof providerField> => providerField.safeParse(name).success;
/**
 * The changed fields of a provider update, tolerant of names a newer release adds: one that has the shape of a field name (camelCase, never a URL, an address
 * or a value with symbols) is accepted and dropped, so an older instance still dispatching during a rolling deploy or after a rollback reads the event instead of
 * failing it as poison. The outbox stores the parsed payload, so a row only ever holds the names this release knows.
 *
 * The written list is never empty (`min(1)` before the filter: an update that changed nothing is not an event). The parsed one may be: a newer release that
 * changed only fields this release does not know is still an update of that provider, so it parses to `fields: []` rather than being refused. Refusing it would
 * bring the poison row back on exactly the instances the tolerance is for, and the audit of an older instance then records that the provider changed without
 * naming the fields it cannot name. Consumers must read an empty list as "changed, fields unknown here", never as "nothing changed".
 */
const providerFields = z
  .array(z.union([providerField, z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/)]))
  .min(1)
  .transform((fields) => fields.filter(knownProviderField));
const apiKeyScope = z.enum(['tickets:create', 'tickets:read', 'analytics:read']);
/** ADR-0102: the version of an agent's image (the served URL carries it). */
const avatarVersion = z.int().min(1);
/** ADR-0102 §2.10: why an administrator removed another agent's image. A closed set: the audit never holds text typed by a person. */
const avatarRemovalReason = z.enum(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER']);
/** ADR-0102 §5: the preference keys an update changed (never their values). */
const preferenceKey = z.enum(['theme', 'locale', 'timeZone', 'inboxDensity', 'inboxLayout', 'initialView', 'slaTimeFormat', 'notifications']);

/**
 * Payload contract of the identity events (outbox, ADR-0021). Strict on purpose: a key that is not listed
 * here, such as an e-mail or a display name, makes the outbox mapper refuse the event (golden rule 7).
 */
export const identityEventSchemas = {
  'identity.agent-registered': z.strictObject({ agentId, platformAdmin: z.boolean() }),
  'identity.identity-linked': z.strictObject({ agentId, provider }),
  'identity.identity-unlinked': z.strictObject({ agentId, provider }),
  'identity.product-role-granted': z.strictObject({ agentId, productId: z.uuid(), role: productRole }),
  'identity.product-role-changed': z.strictObject({ agentId, productId: z.uuid(), from: productRole, to: productRole }),
  'identity.product-role-revoked': z.strictObject({ agentId, productId: z.uuid(), role: productRole }),
  /** ADR-0170 §9: the role of a person in the academy («Dojo») of a product. Apart from `product-role-*`, whose consumers change the teams of the product. */
  'identity.knowledge-role-granted': z.strictObject({ agentId, productId: z.uuid(), role: knowledgeRole }),
  'identity.knowledge-role-changed': z.strictObject({ agentId, productId: z.uuid(), from: knowledgeRole, to: knowledgeRole }),
  'identity.knowledge-role-revoked': z.strictObject({ agentId, productId: z.uuid(), role: knowledgeRole }),
  /** ADR-0173 §9: the role «Publicador» of Shirase, of the organization. */
  'identity.bulletin-publisher-granted': z.strictObject({ agentId }),
  'identity.bulletin-publisher-revoked': z.strictObject({ agentId }),
  /** ADR-0191 §2: the permission «Responsable de privacidad», of the organization. */
  'identity.privacy-officer-granted': z.strictObject({ agentId }),
  'identity.privacy-officer-revoked': z.strictObject({ agentId }),
  'identity.platform-admin-granted': z.strictObject({ agentId }),
  'identity.platform-admin-revoked': z.strictObject({ agentId }),
  'identity.agent-deactivated': z.strictObject({ agentId }),
  'identity.agent-reactivated': z.strictObject({ agentId }),
  /**
   * ADR-0046 §13, JIT: a sign-in through the organization's provider with an allowed, verified domain created the agent (with no roles and no teams), recorded by the system
   * next to its registration and the link of its identity. The agent and the provider's name only: never the e-mail, the name or the subject.
   */
  'identity.agent-provisioned': z.strictObject({ agentId, provider }),
  /**
   * The token exchange (ADR-0016) let an active agent in. It changed no aggregate, so the use case records it on its own (`EventRecorder`). The token, the subject at the
   * provider and the claims are never in it: the agent and the provider's name are the whole fact.
   */
  'identity.token-exchanged': z.strictObject({ agentId, provider }),
  /** The session of the panel BFF was opened (ADR-0040). Ids and the provider's name: never a token, a hash or the subject at the provider. */
  'identity.agent-session-started': z.strictObject({ sessionId: z.uuid(), agentId, provider }),
  /**
   * The session ended before its time (ADR-0040): logout, deactivation of the agent, a retired token presented again, the agent no longer holds the identity, the provider it was
   * opened through was disabled or deleted (ADR-0046 §12). Expiry and refreshes are not events.
   */
  'identity.agent-session-revoked': z.strictObject({ sessionId: z.uuid(), agentId, reason: z.enum(['LOGOUT', 'AGENT_DEACTIVATED', 'REUSE_DETECTED', 'AGENT_UNAVAILABLE', 'PROVIDER_DISABLED']) }),
  /** The key's lookup prefix is not secret. The secret, its hash and the label (free text) are never in an event. */
  'identity.api-key-created': z.strictObject({ apiKeyId: z.uuid(), productId: z.uuid(), scopes: z.array(apiKeyScope).min(1), prefix: z.string().regex(/^[0-9a-f]{16}$/) }),
  'identity.api-key-revoked': z.strictObject({ apiKeyId: z.uuid(), productId: z.uuid() }),
  /** ADR-0131 §7: ids and the expiry only (`null`: none); the actor (the agent) rides on the envelope. Never the token, its hash or its name. */
  'identity.personal-access-token-created': z.strictObject({ personalAccessTokenId: z.uuid(), agentId, expiresAt: z.iso.datetime().nullable() }),
  /** ADR-0131 §7: the token and its owner; the actor (the agent, an administrator, or the one who deactivated the agent) rides on the envelope. */
  'identity.personal-access-token-revoked': z.strictObject({ personalAccessTokenId: z.uuid(), agentId }),
  /**
   * The agent identity providers of an organization (ADR-0046 §11): created by its TENANT_ADMIN or, in single mode, from the installation's configuration (`managedBy`).
   * The id, the slug and facts only: never a URL, a secret or anything of a person.
   */
  'identity.identity-provider-created': z.strictObject({ providerId, slug: provider, kind: z.enum(['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE']), managedBy: z.enum(['ENVIRONMENT', 'TENANT']) }),
  /** Which fields changed, never their values. */
  'identity.identity-provider-updated': z.strictObject({ providerId, slug: provider, fields: providerFields }),
  'identity.identity-provider-enabled': z.strictObject({ providerId, slug: provider }),
  /** Its tokens no longer sign anybody in, and the sessions opened through it are revoked (ADR-0046 §12). */
  'identity.identity-provider-disabled': z.strictObject({ providerId, slug: provider }),
  /** Final: the slug stays reserved in the organization, the issuer is free again. */
  'identity.identity-provider-deleted': z.strictObject({ providerId, slug: provider }),
  /** `private_key_jwt` (ADR-0046 §3): Tasuke generated a new signing key for the provider, or stopped publishing an old one. The public `kid` only: never a key. */
  'identity.identity-provider-client-key-added': z.strictObject({ providerId, slug: provider, kid: z.string().min(1).max(64) }),
  'identity.identity-provider-client-key-removed': z.strictObject({ providerId, slug: provider, kid: z.string().min(1).max(64) }),
  /**
   * ADR-0069 §9: an invitation to link an identity to an agent, issued by a TENANT_ADMIN (the actor), revoked (by the admin, replaced by another, burned by a link by hand or
   * by the deactivation of the agent) or redeemed (by the system, naming who issued it). `invitationId` is an id of its own: never the link value or its digest, a subject,
   * an e-mail or a name.
   */
  'identity.agent-invitation-issued': z.strictObject({ agentId, invitationId: z.uuid(), provider, expiresAt: z.iso.datetime() }),
  'identity.agent-invitation-revoked': z.strictObject({ agentId, invitationId: z.uuid(), reason: z.enum(['REVOKED', 'REPLACED', 'IDENTITY_LINKED', 'AGENT_DEACTIVATED']) }),
  'identity.agent-invitation-redeemed': z.strictObject({ agentId, invitationId: z.uuid(), provider, issuedBy: agentId }),
  /**
   * ADR-0102 §2: the agent changed its own image, uploaded or taken once from the picture of a trusted provider (then `provider` names it). The version only: never
   * the image, its URL or the provider's URL.
   */
  'identity.agent-avatar-changed': z
    .strictObject({ agentId, avatarVersion, source: z.enum(['UPLOAD', 'PROVIDER']), provider: provider.optional() })
    .refine((p) => (p.source === 'PROVIDER') === (p.provider !== undefined), { message: 'provider names the source of a PROVIDER picture only' }),
  /** ADR-0102 §2.6, §2.10: back to the initials, by the agent itself or by a TENANT_ADMIN, who must give a reason (`reason` and `removedBy` go together). */
  'identity.agent-avatar-removed': z
    .strictObject({ agentId, avatarVersion, reason: avatarRemovalReason.optional(), removedBy: agentId.optional() })
    .refine((p) => (p.reason === undefined) === (p.removedBy === undefined), { message: 'an administrator removal carries both the reason and the admin' }),
  /** ADR-0102 §3: THAT the display name changed, by a TENANT_ADMIN (`renamedBy`) or by a sign-in through a trusted provider (`provider`). Never the name. */
  'identity.agent-renamed': z
    .strictObject({ agentId, renamedBy: agentId.optional(), provider: provider.optional() })
    .refine((p) => (p.renamedBy === undefined) !== (p.provider === undefined), { message: 'a rename names exactly one origin' }),
  /** ADR-0102 §5, §6: which preferences changed, never their values (a time zone says where a person is). */
  'identity.agent-preferences-updated': z.strictObject({ agentId, keys: z.array(preferenceKey).min(1) }),
} as const;
