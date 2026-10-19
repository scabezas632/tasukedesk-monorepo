import type { AgentInvitation, AgentInvitationStore } from '../../src/identity/application/ports/agent-invitations.js';
import type { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo store: one invitation per agent of each organization, valid until it expires, burned once. Every step is synchronous, so no race. */
export class InMemoryAgentInvitationStore implements AgentInvitationStore {
  private readonly rows = new TenantRows<AgentInvitation>();

  issue(invitation: AgentInvitation): Promise<Result<Option<AgentInvitation>, ConcurrencyError>> {
    const replaced = this.take((row) => row.agentId === invitation.agentId, invitation.createdAt);
    this.rows.set(invitation.digest, { ...invitation });
    return Promise.resolve(Ok(replaced));
  }

  findValid(digest: string, now: Date): Promise<Option<AgentInvitation>> {
    const row = this.rows.get(digest);
    return Promise.resolve(row !== undefined && row.expiresAt > now ? Some({ ...row }) : None);
  }

  consume(digest: string, now: Date): Promise<Option<AgentInvitation>> {
    const row = this.rows.get(digest);
    if (row === undefined || row.expiresAt <= now) return Promise.resolve(None);
    this.rows.delete(digest);
    return Promise.resolve(Some({ ...row }));
  }

  removeOf(agentId: string, now: Date): Promise<Option<AgentInvitation>> {
    return Promise.resolve(this.take((row) => row.agentId === agentId, now));
  }

  expiriesOf(agentIds: readonly string[], now: Date): Promise<ReadonlyMap<string, Date>> {
    const wanted = new Set(agentIds);
    return Promise.resolve(new Map(this.rows.values().filter((row) => wanted.has(row.agentId) && row.expiresAt > now).map((row) => [row.agentId, row.expiresAt])));
  }

  /** Removes the rows that match and answers the one that was still live at `now`. */
  private take(matches: (row: AgentInvitation) => boolean, now: Date): Option<AgentInvitation> {
    let live: Option<AgentInvitation> = None;
    for (const row of this.rows.values().filter(matches)) {
      this.rows.delete(row.digest);
      if (row.expiresAt > now) live = Some({ ...row });
    }
    return live;
  }
}
