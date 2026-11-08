import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** Among each organization's collections: the token endpoint is reached at the organization's host, so its tenant is known before any lookup. */
export const MCP_GRANTS_COLLECTION = 'mcp_grants';

/** An MCP grant (ADR-0103 §3, §7). Hashes of the refresh tokens only, never a token. The subject is opaque, possibly personal: only here, never in an event or a log. */
export interface McpGrantDoc extends VersionedDoc {
  tenantId: Binary;
  agentId: Binary;
  mcpClient: string;
  clientId: string;
  provider: string;
  subject: string;
  scopes: string[];
  createdAt: Date;
  absoluteExpiresAt: Date;
  idleExpiresAt: Date;
  tokenHash: string;
  retiredHashes: string[];
  rotatedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
}

export const McpGrantSchema = new Schema<McpGrantDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    mcpClient: { type: String, required: true },
    clientId: { type: String, required: true },
    provider: { type: String, required: true },
    subject: { type: String, required: true },
    scopes: { type: [String], required: true },
    createdAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    idleExpiresAt: { type: Date, required: true },
    tokenHash: { type: String, required: true },
    retiredHashes: { type: [String], required: true },
    rotatedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
  },
  { collection: MCP_GRANTS_COLLECTION, versionKey: false, timestamps: false },
);

// A refresh finds its grant by the hash of the token it brings, current or retired (reuse detection, the grace window, RFC 7009 revocation).
McpGrantSchema.index({ tenantId: 1, tokenHash: 1 }, { unique: true });
McpGrantSchema.index({ tenantId: 1, retiredHashes: 1 });
// One grant per agent and client (ADR-0103 §3): unique among the unrevoked ones; a revoked one stays for the trail.
McpGrantSchema.index({ tenantId: 1, agentId: 1, mcpClient: 1 }, { unique: true, partialFilterExpression: { revokedAt: { $type: 'null' } }, name: 'one_unrevoked_grant_per_agent_and_client' });
// The unrevoked grants of a client or of a provider, revoked when it is disabled (ADR-0103 §6, ADR-0046 §12).
McpGrantSchema.index({ tenantId: 1, mcpClient: 1, revokedAt: 1 });
McpGrantSchema.index({ tenantId: 1, provider: 1, revokedAt: 1 });
