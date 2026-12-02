import { z } from 'zod';
import { mcpOAuthClientIdSchema } from './mcp.js';
import { MCP_OAUTH_SCOPES } from './mcp-oauth.js';

const uuid = z.uuid();
const provider = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const client = mcpOAuthClientIdSchema;

/**
 * Payload contract of the MCP context's events (outbox, ADR-0021, ADR-0103 §7: granting and revoking emit events). Ids, the client, the provider's slug, the
 * scopes and the reason only: never a token, a code or the subject the agent signed in with (ADR-0103 §10).
 */
export const mcpEventSchemas = {
  /** An agent authorized an MCP client: the grant, with the provider it was authorized with and its scopes. */
  'mcp.grant-issued': z.strictObject({ grantId: uuid, agentId: uuid, client, provider, scopes: z.array(z.enum(MCP_OAUTH_SCOPES)).min(1) }),
  /** A grant ended before its time, with why. */
  'mcp.grant-revoked': z.strictObject({
    grantId: uuid,
    agentId: uuid,
    client,
    reason: z.enum(['REUSE_DETECTED', 'CODE_REUSED', 'REVOKED_BY_CLIENT', 'REVOKED_BY_AGENT', 'REPLACED', 'CLIENT_DISABLED', 'PROVIDER_DISABLED', 'AGENT_UNAVAILABLE']),
  }),
  /** A TENANT_ADMIN rotated the organization's MCP key ring (ADR-0103 §3): the new key's public id and when it starts signing. Never key material. */
  'mcp.signing-key-rotated': z.strictObject({ kid: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), signsFrom: z.iso.datetime() }),
} as const;
export type McpEventType = keyof typeof mcpEventSchemas;
