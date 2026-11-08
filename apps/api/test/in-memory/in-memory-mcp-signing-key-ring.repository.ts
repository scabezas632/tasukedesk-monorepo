import { McpSigningKeyRing } from '../../src/mcp/domain/mcp-signing-key-ring.js';
import type { McpSigningKeyRingSnapshot } from '../../src/mcp/domain/mcp-signing-key-ring.js';
import type { McpSigningKeyRingRepository } from '../../src/mcp/domain/mcp-signing-key-ring.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: one ring per organization, written conditionally on its version. */
export class InMemoryMcpSigningKeyRingRepository implements McpSigningKeyRingRepository {
  private readonly rows = new TenantRows<McpSigningKeyRingSnapshot>();

  find(): Promise<Option<McpSigningKeyRing>> {
    const row = this.rows.values()[0];
    return Promise.resolve(row === undefined ? None : Some(McpSigningKeyRing.fromSnapshot(row)));
  }

  save(ring: McpSigningKeyRing): Promise<Result<void, ConcurrencyError>> {
    const snapshot = ring.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().length > 0;
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError('McpSigningKeyRing', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    return Promise.resolve(Ok(undefined));
  }

  /** The stored ring of the current organization, as it is (for tests). */
  stored(): McpSigningKeyRingSnapshot | undefined {
    return this.rows.values()[0];
  }
}
