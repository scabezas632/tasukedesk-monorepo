import type { AgentSignIns, IdentitySignIn } from '../../src/identity/application/ports/agent-sign-ins.js';
import type { LinkedIdentity } from '../../src/identity/domain/agent.js';
import { TenantRows } from './tenant-rows.js';

interface Row extends IdentitySignIn {
  readonly agentId: string;
}

const keyOf = (agentId: string, { provider, subject }: LinkedIdentity): string => JSON.stringify([agentId, provider, subject]);

/** Same contract as the Mongo store (ADR-0102 §4.2): one row per identity of an agent, in the tenant it was written in. */
export class InMemoryAgentSignIns implements AgentSignIns {
  private readonly rows = new TenantRows<Row>();
  /** Makes `record` fail as a store that does not answer would: the sign-in must go on without the note. */
  failRecords = false;
  /** Makes `of` fail as a store that does not answer would: the profile must still be read, without the instants. */
  failReads = false;

  record(agentId: string, identity: LinkedIdentity, at: Date): Promise<void> {
    if (this.failRecords) return Promise.reject(new Error('database unavailable'));
    const key = keyOf(agentId, identity);
    const existing = this.rows.get(key);
    if (existing === undefined || existing.at < at) this.rows.set(key, { agentId, provider: identity.provider, subject: identity.subject, at });
    return Promise.resolve();
  }

  of(agentId: string): Promise<readonly IdentitySignIn[]> {
    if (this.failReads) return Promise.reject(new Error('database unavailable'));
    return Promise.resolve(this.rows.values().filter((row) => row.agentId === agentId).map(({ provider, subject, at }) => ({ provider, subject, at })));
  }

  forget(agentId: string, identities: readonly LinkedIdentity[]): Promise<void> {
    for (const identity of identities) this.rows.delete(keyOf(agentId, identity));
    return Promise.resolve();
  }
}
