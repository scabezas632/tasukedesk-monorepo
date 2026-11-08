import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { McpSigningKeyRing } from './mcp-signing-key-ring.js';

/** `mcp_signing_key_rings` (ADR-0103 §3, Firma): the MCP key ring of the organization of the context, if it ever signed a token. */
export interface McpSigningKeyRingRepository {
  /** Read from the primary: a ring another replica just created or rotated must be seen at once. */
  find(): Promise<Option<McpSigningKeyRing>>;
  /**
   * Writes the ring conditional on the version it was loaded with (0: a new ring). A stale write, or a second ring of the organization created at the same time
   * (a unique index on the organization), is `Err(ConcurrencyError)`; neither writes anything.
   */
  save(ring: McpSigningKeyRing): Promise<Result<void, ConcurrencyError>>;
}
