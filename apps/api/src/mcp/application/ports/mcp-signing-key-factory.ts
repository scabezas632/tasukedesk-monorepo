import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { UnpublishedMcpSigningKey } from '../../domain/mcp-signing-key-ring.js';

/** What the private key of an MCP signing key is sealed for: its organization and the key itself, so a value copied to another ring or key never opens. */
export const mcpSigningKeyContextOf = (tenantId: TenantId, kid: string): string => `mcp:${tenantId}:signing-key:${kid}`;

/**
 * Generates a key pair of the MCP key ring of the organization of the context (ADR-0103 §3, Firma): the public half as a JWK, the private half sealed at once (it
 * never leaves the adapter in the clear). Refused without a master key.
 */
export interface McpSigningKeyFactory {
  create(createdAt: Date): Promise<Result<UnpublishedMcpSigningKey, SecretSealingNotConfiguredError>>;
}
