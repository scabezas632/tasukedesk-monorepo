import { McpGrant } from '../../src/mcp/domain/mcp-grant.js';
import type { McpGrantRevocationReason, McpGrantSnapshot } from '../../src/mcp/domain/mcp-grant.js';
import type { McpGrantRepository } from '../../src/mcp/domain/mcp-grant.repository.js';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** `McpGrantRepository` in memory, with the semantics of the Mongo one (the contract suite runs on both). */
export class InMemoryMcpGrantRepository implements McpGrantRepository {
  private readonly rows = new TenantRows<McpGrantSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(grantId: string): Promise<Option<McpGrant>> {
    const row = this.rows.get(grantId);
    return Promise.resolve(row === undefined ? None : Some(McpGrant.fromSnapshot(row)));
  }

  findByTokenHash(hash: string): Promise<Option<McpGrant>> {
    const row = [...this.rows.values()].find((r) => r.tokenHash === hash || r.retiredHashes.includes(hash));
    return Promise.resolve(row === undefined ? None : Some(McpGrant.fromSnapshot(row)));
  }

  findUnrevoked(agentId: string, mcpClient: 'claude'): Promise<Option<McpGrant>> {
    const row = [...this.rows.values()].find((r) => r.agentId === agentId && r.mcpClient === mcpClient && r.revokedAt === null);
    return Promise.resolve(row === undefined ? None : Some(McpGrant.fromSnapshot(row)));
  }

  listUnrevokedOf(agentId: string): Promise<McpGrant[]> {
    const rows = [...this.rows.values()].filter((r) => r.agentId === agentId && r.revokedAt === null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return Promise.resolve(rows.map((row) => McpGrant.fromSnapshot(row)));
  }

  save(grant: McpGrant): Promise<Result<void, ConcurrencyError>> {
    if (!this.accepts([grant])) return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    this.write(grant);
    return Promise.resolve(Ok(undefined));
  }

  issue(grant: McpGrant, replacing: Option<McpGrant>): Promise<Result<void, ConcurrencyError>> {
    const writes = replacing.isSome() ? [replacing.unwrap(), grant] : [grant];
    if (!this.accepts(writes)) return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    writes.forEach((write) => this.write(write));
    return Promise.resolve(Ok(undefined));
  }

  /** Whether every write, in order, holds the version it was loaded with and breaks no unique index once the earlier ones are applied (one unit of work). */
  private accepts(writes: readonly McpGrant[]): boolean {
    const rows = new Map([...this.rows.values()].map((row) => [row.id, row]));
    for (const grant of writes) {
      const snapshot = grant.toSnapshot();
      if ((rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return false;
      const others = [...rows.values()].filter((r) => r.id !== snapshot.id);
      if (snapshot.revokedAt === null && others.some((r) => r.agentId === snapshot.agentId && r.mcpClient === snapshot.mcpClient && r.revokedAt === null)) return false;
      if (others.some((r) => r.tokenHash === snapshot.tokenHash)) return false;
      rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    }
    return true;
  }

  private write(grant: McpGrant): void {
    const snapshot = grant.toSnapshot();
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...grant.pullEvents());
  }

  revokeUnrevoked(match: { readonly mcpClient: 'claude' } | { readonly provider: string }, reason: McpGrantRevocationReason, ctx: DomainContext): Promise<Result<number, ConcurrencyError>> {
    const matches = (r: McpGrantSnapshot): boolean => ('mcpClient' in match ? r.mcpClient === match.mcpClient : r.provider === match.provider);
    const unrevoked = [...this.rows.values()].filter((r) => r.revokedAt === null && matches(r));
    for (const row of unrevoked) {
      this.rows.set(row.id, { ...row, revokedAt: ctx.now, revokedReason: reason, version: row.version + 1 });
      this.outbox.push(McpGrant.revocationEvent({ grantId: row.id, agentId: row.agentId, mcpClient: row.mcpClient }, reason, ctx));
    }
    return Promise.resolve(Ok(unrevoked.length));
  }

  /** Everything stored, for the assertions of a test. */
  snapshots(): McpGrantSnapshot[] {
    return [...this.rows.values()].map((row) => McpGrant.fromSnapshot(row).toSnapshot());
  }
}
