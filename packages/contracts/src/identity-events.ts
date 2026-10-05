import { z } from 'zod';

const agentId = z.uuid();
const productRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
/** An identity provider name (a slug). The subject at the provider and the e-mail are never in an event. */
const provider = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const apiKeyScope = z.enum(['tickets:create', 'tickets:read', 'analytics:read']);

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
  'identity.platform-admin-granted': z.strictObject({ agentId }),
  'identity.platform-admin-revoked': z.strictObject({ agentId }),
  'identity.agent-deactivated': z.strictObject({ agentId }),
  'identity.agent-reactivated': z.strictObject({ agentId }),
  /**
   * The token exchange (ADR-0016) let an active agent in. It changed no aggregate, so the use case records it on its own (`EventRecorder`). The token, the subject at the
   * provider and the claims are never in it: the agent and the provider's name are the whole fact.
   */
  'identity.token-exchanged': z.strictObject({ agentId, provider }),
  /**
   * An identity the provider vouched for (its token verified) was refused: no active agent is linked to it. Only a closed reason, never the subject (it is opaque and possibly
   * personal, and nobody is known to hold it). A credential that did not verify is not audited at all: it proves nobody, and a row per attempt would let anyone grow a store
   * that is never purged (ADR-0021); those are logged with a constant reason and rate limited.
   */
  'identity.token-exchange-rejected': z.strictObject({ provider, reason: z.enum(['AGENT_UNAVAILABLE']) }),
  /** The key's lookup prefix is not secret. The secret, its hash and the label (free text) are never in an event. */
  'identity.api-key-created': z.strictObject({ apiKeyId: z.uuid(), productId: z.uuid(), scopes: z.array(apiKeyScope).min(1), prefix: z.string().regex(/^[0-9a-f]{16}$/) }),
  'identity.api-key-revoked': z.strictObject({ apiKeyId: z.uuid(), productId: z.uuid() }),
} as const;
