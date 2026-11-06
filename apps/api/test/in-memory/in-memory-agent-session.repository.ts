import { AgentSession } from '../../src/identity/domain/agent-session.js';
import type { AgentSessionSnapshot, SessionRevocationReason } from '../../src/identity/domain/agent-session.js';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import type { AgentSessionRepository } from '../../src/identity/domain/agent-session.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: a save wins only on the version the session was loaded with. */
export class InMemoryAgentSessionRepository implements AgentSessionRepository {
  private readonly rows = new TenantRows<AgentSessionSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByTokenHash(hash: string): Promise<Option<AgentSession>> {
    const row = [...this.rows.values()].find((r) => r.tokenHash === hash || r.retiredHashes.includes(hash));
    return Promise.resolve(row === undefined ? None : Some(AgentSession.fromSnapshot(row)));
  }

  findById(id: string): Promise<Option<AgentSession>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(AgentSession.fromSnapshot(row)));
  }

  findActiveByAgent(agentId: string): Promise<AgentSession[]> {
    return Promise.resolve([...this.rows.values()].filter((r) => r.agentId === agentId && r.revokedAt === null).map((r) => AgentSession.fromSnapshot(r)));
  }

  revokeOpenByProvider(provider: string, reason: SessionRevocationReason, ctx: DomainContext): Promise<Result<number, ConcurrencyError>> {
    const open = [...this.rows.values()].filter((r) => r.provider === provider && r.revokedAt === null && r.absoluteExpiresAt > ctx.now && r.idleExpiresAt > ctx.now);
    for (const row of open) {
      this.rows.set(row.id, { ...row, revokedAt: ctx.now, revokedReason: reason, version: row.version + 1 });
      this.outbox.push(AgentSession.revocationEvent({ sessionId: row.id, agentId: row.agentId }, reason, ctx));
    }
    return Promise.resolve(Ok(open.length));
  }

  save(session: AgentSession): Promise<Result<void, ConcurrencyError>> {
    const snapshot = session.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('AgentSession', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...session.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the assertions of a test. */
  snapshots(): AgentSessionSnapshot[] {
    return [...this.rows.values()].map((row) => AgentSession.fromSnapshot(row).toSnapshot());
  }
}
